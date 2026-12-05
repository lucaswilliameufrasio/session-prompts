"""Task sources.

The source task owns scope, acceptance criteria, dependencies, priority and
status. This module only *reads* sources; nothing here writes to a tracker.

Supported:
  * markdown  - versioned Markdown task files with YAML-like front matter.
  * github    - GitHub Issues through the documented `gh` CLI
                (`gh issue view/list --json`).
  * any other - an external adapter command configured in config.toml
                (integration boundary), or the manual path:
                `session-prompts record <ref> --status ... --brief FILE`.
"""

from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

from .config import Config
from .taskref import TaskRef, TaskRefError, normalize_priority, normalize_status, parse_ref


class SourceError(Exception):
    pass


class SourceNotConfigured(SourceError):
    pass


@dataclass
class TaskInfo:
    ref: TaskRef
    title: str | None = None
    status: str = "unknown"
    priority: int | None = None
    depends_on: list[str] = field(default_factory=list)  # canonical keys
    acceptance: list[str] = field(default_factory=list)
    body: str | None = None
    url: str | None = None
    checkout: str | None = None
    origin: str = "source"  # source | adapter | manual


# --- markdown ---------------------------------------------------------------

def _parse_scalar(value: str):
    value = value.strip()
    if value.startswith("[") and value.endswith("]"):
        inner = value[1:-1].strip()
        if not inner:
            return []
        return [item.strip().strip("'\"") for item in inner.split(",") if item.strip()]
    return value.strip("'\"")


def parse_front_matter(text: str) -> tuple[dict, str]:
    """Minimal front matter parser: `key: value`, inline lists and `- item` lists."""
    if not text.startswith("---"):
        return {}, text
    end = text.find("\n---", 3)
    if end == -1:
        return {}, text
    block = text[3:end].strip("\n")
    rest = text[end + 4:].lstrip("\n")
    data: dict = {}
    current_list_key = None
    for line in block.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        stripped = line.strip()
        if stripped.startswith("- ") and current_list_key:
            data[current_list_key].append(stripped[2:].strip().strip("'\""))
            continue
        if ":" in line:
            key, _, value = line.partition(":")
            key = key.strip()
            if value.strip() == "":
                data[key] = []
                current_list_key = key
            else:
                data[key] = _parse_scalar(value)
                current_list_key = None
    return data, rest


_HEADING = re.compile(r"^(#{1,6})\s+(.*)$")
_CHECKBOX = re.compile(r"^\s*[-*]\s+(?:\[[ xX]\]\s+)?(.*\S)\s*$")


def extract_acceptance(body: str) -> list[str]:
    """Return list items under an 'Acceptance criteria' heading."""
    lines = body.splitlines()
    items: list[str] = []
    level = None
    for line in lines:
        heading = _HEADING.match(line)
        if heading:
            if level is not None and len(heading.group(1)) <= level:
                break
            if "acceptance" in heading.group(2).lower():
                level = len(heading.group(1))
            continue
        if level is not None:
            item = _CHECKBOX.match(line)
            if item:
                items.append(item.group(1))
    return items


def _first_heading(body: str) -> str | None:
    for line in body.splitlines():
        heading = _HEADING.match(line)
        if heading:
            return heading.group(2).strip()
    return None


def _as_list(value) -> list[str]:
    if value is None:
        return []
    if isinstance(value, list):
        return [str(v) for v in value]
    return [v.strip() for v in str(value).split(",") if v.strip()]


def _resolve_dep(ref: TaskRef, dep: str) -> str:
    """Dependencies may be full references or ids in the same project."""
    dep = dep.strip()
    if dep.startswith("#") and ref.source == "github":
        return ref.same_project(dep[1:]).key
    try:
        return parse_ref(dep).key
    except TaskRefError:
        return ref.same_project(dep.lstrip("#")).key


def read_markdown(ref: TaskRef, path: Path | None = None) -> TaskInfo:
    file_path = Path(path or ref.path or "")
    if not file_path.is_file():
        raise SourceError(f"markdown task file not available for {ref.key}")
    text = file_path.read_text(encoding="utf-8")
    meta, body = parse_front_matter(text)
    depends = [_resolve_dep(ref, d) for d in _as_list(meta.get("depends_on") or meta.get("depends-on"))]
    checkout = meta.get("checkout")
    if checkout:
        checkout = str((file_path.parent / Path(str(checkout)).expanduser()).resolve())
    else:
        # The repository that versions the task file is its recorded location.
        checkout = ref.project
    return TaskInfo(
        ref=ref,
        title=str(meta.get("title") or _first_heading(body) or ref.task_id),
        status=normalize_status(meta.get("status")),
        priority=normalize_priority(meta.get("priority")),
        depends_on=depends,
        acceptance=extract_acceptance(body),
        body=body,
        url=str(file_path),
        checkout=checkout,
    )


def scan_markdown_dir(directory: Path) -> list[TaskInfo]:
    """Read every *.md task (files with an `id:` front matter key) under directory."""
    from .taskref import _markdown_ref  # local import to keep API small

    tasks = []
    for path in sorted(directory.expanduser().resolve().rglob("*.md")):
        if any(part.startswith(".") for part in path.parts):
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        meta, _ = parse_front_matter(text)
        if "id" not in meta:
            continue
        ref = _markdown_ref(path)
        tasks.append(read_markdown(ref, path))
    return tasks


# --- github -------------------------------------------------------------------

_DEP_LINE = re.compile(
    r"(?:depends on|blocked by|requires)\s*:?\s*((?:[\w.-]+/[\w.-]+)?#\d+(?:\s*,\s*(?:[\w.-]+/[\w.-]+)?#\d+)*)",
    re.IGNORECASE,
)


def _gh_bin() -> str:
    return os.environ.get("SESSION_PROMPTS_GH", "gh")


def _gh_json(args: list[str], host: str) -> object:
    env = dict(os.environ)
    if host != "github.com":
        env["GH_HOST"] = host
    try:
        proc = subprocess.run([_gh_bin(), *args], capture_output=True, text=True, env=env, timeout=60)
    except FileNotFoundError as exc:
        raise SourceNotConfigured("GitHub CLI `gh` not found; install it or use `session-prompts record`") from exc
    if proc.returncode != 0:
        raise SourceError(f"gh {' '.join(args[:3])} failed: {proc.stderr.strip()}")
    return json.loads(proc.stdout)


_GH_FIELDS = "number,title,state,labels,body,url"


def _github_info(ref: TaskRef, data: dict) -> TaskInfo:
    labels = [label.get("name", "") for label in data.get("labels", [])]
    priority = None
    for label in labels:
        value = normalize_priority(label)
        if value is not None and (label.lower().startswith(("p", "prio")) or label[:1].isdigit() is False):
            priority = value if priority is None else min(priority, value)
    state = str(data.get("state", "")).lower()
    status = "done" if state == "closed" else "open"
    if status == "open" and any(label.lower() in ("blocked", "status:blocked") for label in labels):
        status = "blocked"
    body = data.get("body") or ""
    deps: list[str] = []
    for match in _DEP_LINE.finditer(body):
        for item in re.split(r"\s*,\s*", match.group(1)):
            deps.append(_resolve_dep(ref, item) if item.startswith("#") else parse_ref(item).key)
    return TaskInfo(
        ref=ref,
        title=data.get("title"),
        status=status,
        priority=priority,
        depends_on=sorted(set(deps)),
        acceptance=extract_acceptance(body),
        body=body,
        url=data.get("url") or ref.url,
    )


def read_github(ref: TaskRef) -> TaskInfo:
    data = _gh_json(["issue", "view", ref.task_id, "--repo", ref.project, "--json", _GH_FIELDS], ref.instance)
    return _github_info(ref, data)  # type: ignore[arg-type]


def list_github(instance: str, project: str, limit: int = 200) -> list[TaskInfo]:
    data = _gh_json(
        ["issue", "list", "--repo", project, "--state", "open", "--limit", str(limit), "--json", _GH_FIELDS],
        instance,
    )
    return [_github_info(TaskRef("github", instance, project, str(item["number"])), item) for item in data]  # type: ignore[union-attr]


# --- external adapters (integration boundary) --------------------------------

def read_adapter(ref: TaskRef, config: Config) -> TaskInfo:
    """Run a configured adapter command that prints one task as JSON.

    config.toml:
        [adapters.jira]
        command = ["my-jira-export", "{instance}", "{task_id}"]

    Expected JSON: {"title", "status", "priority", "depends_on": [refs],
    "acceptance": [..], "body", "url"}. Unknown fields are ignored.
    """
    adapter = config.adapters.get(ref.source)
    if not adapter or "command" not in adapter:
        raise SourceNotConfigured(
            f"no adapter configured for source '{ref.source}'. Use the manual path: "
            f"session-prompts record '{ref.key}' --status <status> --priority <P> --brief <file>"
        )
    command = adapter["command"]
    if isinstance(command, str):
        command = shlex.split(command)
    values = {"key": ref.key, "source": ref.source, "instance": ref.instance, "project": ref.project, "task_id": ref.task_id}
    argv = [part.format(**values) for part in command]
    proc = subprocess.run(argv, capture_output=True, text=True, timeout=120)
    if proc.returncode != 0:
        raise SourceError(f"adapter for {ref.source} failed: {proc.stderr.strip()}")
    data = json.loads(proc.stdout)
    return TaskInfo(
        ref=ref,
        title=data.get("title"),
        status=normalize_status(data.get("status")),
        priority=normalize_priority(data.get("priority")),
        depends_on=[_resolve_dep(ref, d) for d in data.get("depends_on", [])],
        acceptance=list(data.get("acceptance", [])),
        body=data.get("body"),
        url=data.get("url") or ref.url,
        origin="adapter",
    )


def fetch(ref: TaskRef, config: Config) -> TaskInfo:
    if ref.source == "markdown":
        info = read_markdown(ref)
    elif ref.source == "github":
        info = read_github(ref)
    else:
        info = read_adapter(ref, config)
    mapped = config.checkout_for(ref.instance, ref.project)
    if mapped:
        info.checkout = mapped
    return info


def describe_how_to_read(ref: TaskRef) -> str:
    """Human/agent instructions for reading the source task directly."""
    if ref.source == "github":
        host = "" if ref.instance == "github.com" else f"GH_HOST={ref.instance} "
        return (
            f"GitHub issue {ref.url}\n"
            f"Read it with: {host}gh issue view {ref.task_id} --repo {ref.project} --comments"
        )
    if ref.source == "markdown":
        location = ref.path or f"the Markdown task with id `{ref.task_id}` in {ref.project}"
        return f"Versioned Markdown task: {location}\nRead the file (front matter and body) before acting."
    if ref.source == "jira":
        return f"Jira issue {ref.task_id} at https://{ref.instance}/browse/{ref.task_id} (use whatever Jira access you have; if none, rely on the brief below and say so)."
    return (
        f"Tracker '{ref.source}' at {ref.instance}, project {ref.project}, task {ref.task_id}. "
        "Use the tracker access available to you; if none, rely on the brief below and say so."
    )
