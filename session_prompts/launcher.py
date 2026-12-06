"""Open a fresh interactive session in a Herdr tab, or exec in this terminal.

Flow for Herdr launches:
  1. validate checkout and harness          (nothing created yet)
  2. resolve workspace by exact id / unique label (never the active one)
  3. create a tab with explicit --workspace and --cwd        -> "tab_created"
  4. submit one shell-safe command in the returned root pane -> "submitted"
     The command runs `session-prompts _run-spec <file>`, which execs the
     harness with an exact argv, so spaces, quotes and multiline prompts are
     preserved without going through shell quoting.
  5. confirm startup by observing the harness as the pane's foreground
     process (or Herdr's agent detection)                    -> "confirmed"
     otherwise "uncertain" or "failed". The existing tab is reported and no
     other tab is ever opened automatically.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

from .config import ENTRYPOINT
from .harness import Harness
from .herdr import Herdr, HerdrError
from .store import Store


class LaunchError(Exception):
    pass


_SAFE = re.compile(r"^[A-Za-z0-9_./@%+=:,-]+$")


def shell_word(value: str) -> str:
    """Quote a word so it means the same in sh/bash/zsh/fish."""
    if _SAFE.match(value):
        return value
    if "'" in value or "\\" in value or "\n" in value:
        raise LaunchError(
            f"path {value!r} contains characters that cannot be passed portably to the pane shell; "
            "set SESSION_PROMPTS_DB to a simpler path"
        )
    return f"'{value}'"


def validate_checkout(path: str | None) -> str:
    if not path:
        raise LaunchError("no checkout: pass --cwd <checkout> (it is never guessed)")
    resolved = Path(path).expanduser()
    if not resolved.is_absolute():
        resolved = Path.cwd() / resolved
    resolved = resolved.resolve()
    if not resolved.is_dir():
        raise LaunchError(f"checkout does not exist or is not a directory: {resolved}")
    if not os.access(resolved, os.R_OK | os.X_OK):
        raise LaunchError(f"checkout is not accessible: {resolved}")
    return str(resolved)


def tab_title(text: str, limit: int = 48) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


@dataclass
class LaunchResult:
    launch_id: int
    workspace_id: str
    workspace_label: str
    checkout: str
    harness: str
    tab_id: str | None = None
    pane_id: str | None = None
    tab_created: bool = False
    submitted: bool = False
    startup: str = "not_started"  # confirmed | uncertain | failed | not_started
    detail: str = ""
    notes: list[str] = field(default_factory=list)

    def report(self) -> str:
        lines = [
            f"Launch #{self.launch_id}",
            f"  Workspace:  {self.workspace_label} ({self.workspace_id})",
            f"  Tab:        {self.tab_id or '-'}",
            f"  Pane:       {self.pane_id or '-'}",
            f"  Checkout:   {self.checkout}",
            f"  Harness:    {self.harness}",
            f"  Tab created:       {'yes' if self.tab_created else 'no'}",
            f"  Command submitted: {'yes' if self.submitted else 'no'}",
            f"  Startup:           {self.startup}" + (f" - {self.detail}" if self.detail else ""),
        ]
        if self.tab_created and self.startup != "confirmed":
            lines += [
                f"  The tab {self.tab_id} was left open and no other tab was created.",
                f"  Inspect: herdr pane read {self.pane_id} --lines 40",
                f"  Close if unwanted: herdr tab close {self.tab_id}",
            ]
        lines += [f"  Note: {note}" for note in self.notes]
        return "\n".join(lines)

    @property
    def exit_code(self) -> int:
        return {"confirmed": 0, "uncertain": 4}.get(self.startup, 5)


def write_spec(store: Store, launch_id: int, argv: list[str], cwd: str) -> tuple[Path, Path]:
    spec = store.launch_dir / f"launch-{launch_id}.json"
    status = store.launch_dir / f"launch-{launch_id}.status.json"
    fd = os.open(spec, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump({"argv": argv, "cwd": cwd, "status_file": str(status)}, handle)
    return spec, status


def pane_command(spec: Path) -> str:
    return " ".join(shell_word(part) for part in (sys.executable, str(ENTRYPOINT), "_run-spec", str(spec)))


def _read_status(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def _harness_argv(argvs: list[list[str]], harness: Harness) -> list[str] | None:
    """Return the foreground argv that belongs to the harness, if any."""
    names = {Path(harness.binary).name, harness.name, harness.agent_name}
    for argv in argvs:
        for part in argv[:3]:
            if Path(part).name in names:
                return argv
    return None


def verify_destination(herdr: Herdr, tab_id: str, pane_id: str, workspace_id: str, cwd: str) -> str | None:
    """Prove the tab/pane landed in the resolved workspace and checkout. Return a failure or None."""
    try:
        tab = herdr.tab(tab_id)
        pane = herdr.pane(pane_id)
    except HerdrError as exc:
        return f"destination check failed: {exc}"
    if tab.get("workspace_id") != workspace_id:
        return f"tab {tab_id} is in workspace {tab.get('workspace_id')!r}, expected {workspace_id!r}"
    if pane.get("workspace_id") != workspace_id:
        return f"pane {pane_id} is in workspace {pane.get('workspace_id')!r}, expected {workspace_id!r}"
    pane_cwd = pane.get("cwd")
    if pane_cwd is None or os.path.realpath(str(pane_cwd)) != os.path.realpath(cwd):
        return f"pane {pane_id} cwd is {pane_cwd!r}, expected checkout {cwd!r}"
    return None


def confirm_startup(herdr: Herdr, pane_id: str, status_file: Path, harness: Harness, prompt_arg: str,
                    timeout: float) -> tuple[str, str]:
    """Startup is confirmed only when all of these hold at once:

    * `herdr pane process-info --pane` shows the harness as foreground process
      and its argv contains the prompt as one argument, identical to the source;
    * `herdr pane get` reports agent == harness and agent_status != unknown.
    """
    deadline = time.monotonic() + timeout
    seen_harness = False
    last = "the launch command was not observed running"
    while time.monotonic() < deadline:
        status = _read_status(status_file)
        if status.get("state") == "failed":
            return "failed", status.get("detail", "runner reported failure")
        try:
            argv = _harness_argv(herdr.foreground_argvs(pane_id), harness)
            pane = herdr.pane(pane_id)
        except HerdrError as exc:
            return "uncertain", f"could not inspect pane: {exc}"
        if argv is not None:
            seen_harness = True
            if prompt_arg not in argv:
                return "failed", f"{harness.name} is running but its argv does not contain the exact prompt"
            agent = str(pane.get("agent") or "")
            agent_status = str(pane.get("agent_status") or "unknown")
            if agent == harness.agent_name and agent_status != "unknown":
                return "confirmed", f"{harness.name} foreground with exact prompt argv; agent_status={agent_status}"
            last = f"{harness.name} is foreground with exact prompt argv, but Herdr agent detection is {agent or 'none'}/{agent_status}"
        elif seen_harness and status.get("state") == "exec":
            return "failed", f"{harness.name} exited during startup"
        elif status.get("state") == "exec":
            last = f"{harness.name} was exec'd but not observed as the pane's foreground process"
        time.sleep(0.5)
    return "uncertain", f"{last} (after {timeout:.0f}s)"


def launch_in_herdr(
    *,
    store: Store,
    herdr: Herdr,
    harness: Harness,
    workspace: str,
    checkout: str | None,
    title: str,
    prompt: str,
    mode: str,
    prompt_id: int | None = None,
    task_keys: list[str] | None = None,
    confirm_timeout: float = 20.0,
    focus: bool = False,
) -> LaunchResult:
    cwd = validate_checkout(checkout)
    space = herdr.resolve_workspace(workspace)
    argv = harness.argv(prompt, cwd, title)
    launch_id = store.create_launch(
        mode=mode, prompt_id=prompt_id, task_keys=task_keys or [], harness=harness.name,
        workspace_id=space.workspace_id, workspace_label=space.label, checkout=cwd,
        state="pending", prompt_text=prompt,
    )
    result = LaunchResult(launch_id, space.workspace_id, space.label, cwd, harness.name)
    if space.focused is False:
        result.notes.append("target workspace is not the active one; routed by explicit id")
    spec, status_file = write_spec(store, launch_id, argv, cwd)
    command = pane_command(spec)

    try:
        tab = herdr.create_tab(space.workspace_id, cwd, tab_title(title), focus=focus)
    except HerdrError as exc:
        store.update_launch(launch_id, state="failed", detail=f"tab creation failed: {exc}")
        spec.unlink(missing_ok=True)
        result.startup, result.detail = "failed", f"tab creation failed: {exc}"
        return result
    result.tab_id, result.pane_id, result.tab_created = tab.tab_id, tab.pane_id, True
    store.update_launch(launch_id, state="tab_created", tab_id=tab.tab_id, pane_id=tab.pane_id)

    problem = verify_destination(herdr, tab.tab_id, tab.pane_id, space.workspace_id, cwd)
    if problem:
        store.update_launch(launch_id, state="failed", detail=problem)
        spec.unlink(missing_ok=True)
        result.startup, result.detail = "failed", problem
        return result

    try:
        herdr.run_in_pane(tab.pane_id, command)
    except HerdrError as exc:
        store.update_launch(launch_id, state="failed", detail=f"command submission failed: {exc}")
        result.startup, result.detail = "failed", f"command submission failed: {exc}"
        return result
    result.submitted = True
    store.update_launch(launch_id, state="submitted")

    state, detail = confirm_startup(herdr, tab.pane_id, status_file, harness, argv[-1], confirm_timeout)
    result.startup, result.detail = state, detail
    store.update_launch(launch_id, state=state, detail=detail)
    if state == "confirmed" and prompt_id is not None:
        store.mark_launched(prompt_id)
    return result


def run_spec(spec_path: str) -> int:
    """Runner executed inside the pane: exec the harness with an exact argv."""
    spec_file = Path(spec_path)
    try:
        spec = json.loads(spec_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"session-prompts: cannot read launch spec {spec_path}: {exc}", file=sys.stderr)
        return 2
    status_file = Path(spec["status_file"])

    def status(state: str, detail: str = "") -> None:
        status_file.write_text(json.dumps({"state": state, "detail": detail, "pid": os.getpid(), "at": time.time()}))

    argv, cwd = spec["argv"], spec["cwd"]
    spec_file.unlink(missing_ok=True)  # the prompt is kept in the database, not on disk
    try:
        os.chdir(cwd)
    except OSError as exc:
        status("failed", f"cannot enter checkout {cwd}: {exc}")
        print(f"session-prompts: cannot enter checkout {cwd}: {exc}", file=sys.stderr)
        return 3
    if not os.access(argv[0], os.X_OK):
        status("failed", f"harness binary not executable: {argv[0]}")
        print(f"session-prompts: harness binary not executable: {argv[0]}", file=sys.stderr)
        return 127
    status("exec")
    try:
        os.execv(argv[0], argv)
    except OSError as exc:
        status("failed", f"exec failed: {exc}")
        print(f"session-prompts: exec failed: {exc}", file=sys.stderr)
        return 126
    return 0  # unreachable


def exec_here(*, store: Store, harness: Harness, checkout: str | None, title: str, prompt: str,
              prompt_id: int | None, task_keys: list[str], dry_run: bool = False) -> int:
    """Run the harness in the current terminal (no Herdr)."""
    cwd = validate_checkout(checkout)
    argv = harness.argv(prompt, cwd, title)
    if dry_run:
        print(json.dumps({"cwd": cwd, "argv": argv}, indent=2))
        return 0
    store.create_launch(mode="exec", prompt_id=prompt_id, task_keys=task_keys, harness=harness.name,
                        checkout=cwd, state="exec", prompt_text=prompt)
    sys.stdout.flush()
    os.chdir(cwd)
    os.execv(argv[0], argv)
    return 0  # unreachable
