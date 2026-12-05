"""Interactive harness entry points.

Only documented interactive entry points are used:
  * Claude Code: `claude [--name <title>] <prompt>` starts an interactive
    session with an initial prompt.
  * OpenCode:    `opencode <directory> --prompt <prompt>` starts the TUI in
    the directory with an initial prompt.
"""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass
from pathlib import Path

from .config import Config


class HarnessError(Exception):
    pass


HARNESSES = {"claude": "claude", "opencode": "opencode"}
ALIASES = {"claude-code": "claude", "claude_code": "claude", "open-code": "opencode"}


@dataclass
class Harness:
    name: str
    binary: str  # absolute path

    def argv(self, prompt: str, cwd: str, title: str | None) -> list[str]:
        if prompt.startswith("-"):
            # Never let a prompt be parsed as an option.
            prompt = "\n" + prompt
        if self.name == "claude":
            argv = [self.binary]
            if title:
                argv += ["--name", title]
            return argv + [prompt]
        if self.name == "opencode":
            return [self.binary, cwd, "--prompt", prompt]
        raise HarnessError(f"unsupported harness {self.name}")


def resolve_harness(name: str | None, config: Config) -> Harness:
    if not name:
        name = config.defaults.get("harness")
    if not name:
        raise HarnessError("--harness is required (claude or opencode), or set [defaults] harness in config")
    canonical = ALIASES.get(name.lower(), name.lower())
    if canonical not in HARNESSES:
        raise HarnessError(f"unsupported harness {name!r}; supported: {', '.join(sorted(HARNESSES))}")
    override = os.environ.get(f"SESSION_PROMPTS_{canonical.upper()}_BIN") or config.harness_bins.get(canonical)
    candidate = override or HARNESSES[canonical]
    found = shutil.which(candidate)
    if not found:
        raise HarnessError(f"harness {canonical!r} not found: {candidate!r} is not an executable on PATH")
    return Harness(canonical, str(Path(found).resolve()) if override else found)
