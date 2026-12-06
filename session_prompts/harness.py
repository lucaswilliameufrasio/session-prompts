"""Interactive harness entry points.

Only documented interactive entry points are used (from each CLI's --help):
  * Claude Code: `claude [--name <title>] <prompt>` - interactive session with an initial prompt.
  * OpenCode:    `opencode <directory> --prompt <prompt>` - TUI in the directory with an initial prompt.
  * Grok:        `grok <prompt>` - "Initial prompt for the interactive session".
  * Antigravity: `agy --prompt-interactive <prompt>` - "Run an initial prompt interactively and
                 continue the session" (works in the current directory).
"""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass
from pathlib import Path

from .config import Config


class HarnessError(Exception):
    pass


# harness name -> default binary
HARNESSES = {"claude": "claude", "opencode": "opencode", "grok": "grok", "antigravity": "agy"}
# harness name -> agent name reported by Herdr's agent detection
AGENT_NAMES = {"claude": "claude", "opencode": "opencode", "grok": "grok", "antigravity": "agy"}
ALIASES = {"claude-code": "claude", "claude_code": "claude", "open-code": "opencode", "agy": "antigravity",
           "grok-cli": "grok"}


@dataclass
class Harness:
    name: str
    binary: str  # absolute path

    @property
    def agent_name(self) -> str:
        return AGENT_NAMES[self.name]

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
        if self.name == "grok":
            return [self.binary, prompt]
        if self.name == "antigravity":
            return [self.binary, "--prompt-interactive", prompt]
        raise HarnessError(f"unsupported harness {self.name}")


def resolve_harness(name: str | None, config: Config) -> Harness:
    if not name:
        name = config.defaults.get("harness")
    if not name:
        raise HarnessError(f"--harness is required ({', '.join(HARNESSES)}), or set [defaults] harness in config")
    canonical = ALIASES.get(name.lower(), name.lower())
    if canonical not in HARNESSES:
        raise HarnessError(f"unsupported harness {name!r}; supported: {', '.join(sorted(HARNESSES))}")
    override = os.environ.get(f"SESSION_PROMPTS_{canonical.upper()}_BIN") or config.harness_bins.get(canonical)
    candidate = override or HARNESSES[canonical]
    found = shutil.which(candidate)
    if not found:
        raise HarnessError(f"harness {canonical!r} not found: {candidate!r} is not an executable on PATH")
    return Harness(canonical, str(Path(found).resolve()) if override else found)
