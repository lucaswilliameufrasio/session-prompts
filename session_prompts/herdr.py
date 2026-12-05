"""Thin wrapper over the documented Herdr CLI (`herdr workspace|tab|pane ...`)."""

from __future__ import annotations

import json
import os
import subprocess
from dataclasses import dataclass


class HerdrError(Exception):
    pass


class WorkspaceResolutionError(HerdrError):
    pass


@dataclass
class Workspace:
    workspace_id: str
    label: str
    focused: bool


@dataclass
class Tab:
    tab_id: str
    pane_id: str


class Herdr:
    def __init__(self, binary: str | None = None):
        self.binary = binary or os.environ.get("SESSION_PROMPTS_HERDR", "herdr")

    def _call(self, *args: str, timeout: float = 30) -> dict:
        try:
            proc = subprocess.run([self.binary, *args], capture_output=True, text=True, timeout=timeout)
        except FileNotFoundError as exc:
            raise HerdrError(f"herdr not found ({self.binary}); is Herdr installed and on PATH?") from exc
        except subprocess.TimeoutExpired as exc:
            raise HerdrError(f"herdr {' '.join(args[:2])} timed out") from exc
        if proc.returncode != 0:
            message = (proc.stderr or proc.stdout).strip()
            raise HerdrError(f"herdr {' '.join(args[:2])} failed: {message}")
        text = proc.stdout.strip()
        if not text:
            return {}
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            return {"raw": text}
        if isinstance(data, dict) and "error" in data and data.get("error"):
            raise HerdrError(f"herdr {' '.join(args[:2])} error: {data['error']}")
        return data.get("result", data) if isinstance(data, dict) else {"value": data}

    def workspaces(self) -> list[Workspace]:
        result = self._call("workspace", "list")
        return [
            Workspace(str(w["workspace_id"]), str(w.get("label", "")), bool(w.get("focused")))
            for w in result.get("workspaces", [])
        ]

    def resolve_workspace(self, selector: str) -> Workspace:
        """Exact workspace id, else unique exact label. Never the active workspace."""
        if not selector:
            raise WorkspaceResolutionError("a --workspace id or label is required")
        spaces = self.workspaces()
        for space in spaces:
            if space.workspace_id == selector:
                return space
        matches = [space for space in spaces if space.label == selector]
        if len(matches) == 1:
            return matches[0]
        known = ", ".join(f"{s.label} ({s.workspace_id})" for s in spaces) or "none"
        if not matches:
            raise WorkspaceResolutionError(f"no Herdr workspace with id or label {selector!r}. Known: {known}")
        ids = ", ".join(s.workspace_id for s in matches)
        raise WorkspaceResolutionError(
            f"workspace label {selector!r} is ambiguous (ids: {ids}); pass the workspace id instead"
        )

    def create_tab(self, workspace_id: str, cwd: str, label: str, focus: bool = False) -> Tab:
        result = self._call(
            "tab", "create", "--workspace", workspace_id, "--cwd", cwd, "--label", label,
            "--focus" if focus else "--no-focus",
        )
        pane = result.get("root_pane") or {}
        tab = result.get("tab") or {}
        tab_id = pane.get("tab_id") or tab.get("tab_id")
        pane_id = pane.get("pane_id")
        if not tab_id or not pane_id:
            raise HerdrError(f"unexpected `herdr tab create` output: {json.dumps(result)[:300]}")
        # Destination (workspace, cwd) is proven separately with `tab get` / `pane get`,
        # after the tab is recorded as created, so a misrouted tab is still reported.
        return Tab(str(tab_id), str(pane_id))

    def run_in_pane(self, pane_id: str, command: str) -> None:
        self._call("pane", "run", pane_id, command)

    def pane(self, pane_id: str) -> dict:
        return self._call("pane", "get", pane_id).get("pane", {})

    def tab(self, tab_id: str) -> dict:
        return self._call("tab", "get", tab_id).get("tab", {})

    def foreground_argvs(self, pane_id: str) -> list[list[str]]:
        # Note: `process-info <pane_id>` without --pane fails ("unknown option").
        info = self._call("pane", "process-info", "--pane", pane_id).get("process_info", {})
        return [list(p.get("argv", [])) for p in info.get("foreground_processes", [])]
