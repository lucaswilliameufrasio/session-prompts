"""Task identity.

A task is identified by (source, instance, project, task id). Two tasks with
the same visible id ("#12", "T-1") in different repositories or tracker
instances therefore never collide.

Canonical string form:  <source>:<instance>/<project>#<id>

  github:github.com/owner/repo#12
  markdown:local/home/me/code/app#T-1        (project is the absolute repo path)
  jira:acme.atlassian.net/ABC#ABC-12
  linear:linear.app/team#ENG-7               (any other tracker)
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from .config import find_git_root


class TaskRefError(Exception):
    pass


@dataclass(frozen=True)
class TaskRef:
    source: str
    instance: str
    project: str
    task_id: str
    # Local file for markdown tasks (not part of identity).
    path: str | None = None

    @property
    def key(self) -> str:
        project = self.project
        if self.source == "markdown":
            project = project.lstrip("/")
        return f"{self.source}:{self.instance}/{project}#{self.task_id}"

    @property
    def short(self) -> str:
        if self.source == "github":
            return f"{self.project}#{self.task_id}"
        if self.source == "markdown":
            return f"{Path(self.project).name}:{self.task_id}"
        return f"{self.project}:{self.task_id}" if not self.task_id.startswith(self.project) else self.task_id

    @property
    def url(self) -> str | None:
        if self.source == "github":
            return f"https://{self.instance}/{self.project}/issues/{self.task_id}"
        if self.source == "jira":
            return f"https://{self.instance}/browse/{self.task_id}"
        return None

    def same_project(self, task_id: str) -> "TaskRef":
        return TaskRef(self.source, self.instance, self.project, task_id)


_GH_URL = re.compile(r"^https?://(?P<host>[^/]+)/(?P<owner>[^/]+)/(?P<repo>[^/]+)/(?:issues|pull)/(?P<num>\d+)/?$")
_GH_SHORT = re.compile(r"^(?:gh|github):(?:(?P<host>[^/#]+\.[^/#]+)/)?(?P<owner>[\w.-]+)/(?P<repo>[\w.-]+)#(?P<num>\d+)$")
_GH_BARE = re.compile(r"^(?P<owner>[\w.-]+)/(?P<repo>[\w.-]+)#(?P<num>\d+)$")
_JIRA = re.compile(r"^jira:(?P<host>[^/]+)/(?P<key>(?P<project>[A-Z][A-Z0-9_]*)-\d+)$")
_TRACKER = re.compile(r"^tracker:(?P<kind>[a-z][a-z0-9-]*):(?P<instance>[^/]+)/(?P<project>[^#]+)#(?P<id>[^#\s]+)$")
_CANONICAL = re.compile(r"^(?P<source>[a-z][a-z0-9-]*):(?P<instance>[^/]+)/(?P<project>[^#]+)#(?P<id>[^#\s]+)$")
_FRONTMATTER_ID = re.compile(r"^id:\s*(?P<id>.+?)\s*$", re.MULTILINE)


def _markdown_ref(path: Path) -> TaskRef:
    path = path.expanduser().resolve()
    if not path.is_file():
        raise TaskRefError(f"markdown task file not found: {path}")
    root = find_git_root(path) or path.parent
    text = path.read_text(encoding="utf-8")
    task_id = path.stem
    if text.startswith("---"):
        end = text.find("\n---", 3)
        if end != -1:
            match = _FRONTMATTER_ID.search(text[3:end])
            if match:
                task_id = match.group("id").strip().strip("'\"")
    return TaskRef("markdown", "local", str(root), task_id, path=str(path))


def parse_ref(raw: str, *, base_dir: Path | None = None) -> TaskRef:
    """Parse a user-supplied task reference into a TaskRef."""
    text = raw.strip()
    if not text:
        raise TaskRefError("empty task reference")

    match = _GH_URL.match(text)
    if match:
        return TaskRef("github", match["host"], f"{match['owner']}/{match['repo']}", match["num"])
    match = _GH_SHORT.match(text)
    if match:
        return TaskRef("github", match["host"] or "github.com", f"{match['owner']}/{match['repo']}", match["num"])
    match = _JIRA.match(text)
    if match:
        return TaskRef("jira", match["host"], match["project"], match["key"])
    match = _TRACKER.match(text)
    if match:
        return TaskRef(match["kind"], match["instance"], match["project"], match["id"])

    if text.startswith("md:"):
        candidate = Path(text[3:])
        if not candidate.is_absolute() and base_dir is not None:
            candidate = base_dir / candidate
        return _markdown_ref(candidate)

    match = _CANONICAL.match(text)
    if match:
        project = match["project"]
        if match["source"] == "markdown":
            project = "/" + project.lstrip("/")
        return TaskRef(match["source"], match["instance"], project, match["id"])

    if text.endswith(".md"):
        candidate = Path(text)
        if not candidate.is_absolute() and base_dir is not None:
            candidate = base_dir / candidate
        return _markdown_ref(candidate)

    match = _GH_BARE.match(text)
    if match:
        return TaskRef("github", "github.com", f"{match['owner']}/{match['repo']}", match["num"])

    raise TaskRefError(
        f"unrecognized task reference: {raw!r}. Use a GitHub issue URL, gh:owner/repo#N, "
        "md:path/to/task.md, jira:host/KEY-N, tracker:<kind>:<instance>/<project>#<id>, "
        "or a canonical key such as github:github.com/owner/repo#N."
    )


# --- normalization helpers -------------------------------------------------

READY_STATUSES = {"open", "ready", "todo"}
DONE_STATUSES = {"done"}

_STATUS_MAP = {
    "open": "open", "opened": "open", "reopened": "open",
    "ready": "ready", "selected": "ready", "selected for development": "ready",
    "todo": "todo", "to do": "todo", "to-do": "todo",
    "backlog": "backlog",
    "in progress": "in_progress", "in-progress": "in_progress", "in_progress": "in_progress", "doing": "in_progress",
    "in review": "in_review", "in-review": "in_review", "review": "in_review",
    "blocked": "blocked", "on hold": "blocked",
    "done": "done", "closed": "done", "resolved": "done", "complete": "done", "completed": "done", "merged": "done",
    "cancelled": "cancelled", "canceled": "cancelled", "wontfix": "cancelled", "not_planned": "cancelled",
}


def normalize_status(value: str | None) -> str:
    if value is None:
        return "unknown"
    return _STATUS_MAP.get(str(value).strip().lower(), "unknown")


_PRIORITY_WORDS = {
    "blocker": 0, "critical": 0, "highest": 0, "urgent": 0,
    "high": 1, "medium": 2, "normal": 2, "low": 3, "lowest": 4, "trivial": 4,
}


def normalize_priority(value) -> int | None:
    """Map P0..P9, numbers and common words to an int (0 = most urgent)."""
    if value is None:
        return None
    if isinstance(value, int):
        return value
    text = str(value).strip().lower()
    for prefix in ("priority:", "priority/", "priority-", "prio:", "prio-"):
        if text.startswith(prefix):
            text = text[len(prefix):].strip()
    if re.fullmatch(r"p\d", text):
        return int(text[1])
    if text.isdigit():
        return int(text)
    return _PRIORITY_WORDS.get(text)


def format_priority(value: int | None) -> str:
    return "P?" if value is None else f"P{value}"
