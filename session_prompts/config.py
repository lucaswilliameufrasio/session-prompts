"""Locations and user configuration.

Everything here is resolved at runtime; nothing depends on the caller's
current directory or on the toolkit's own location except TOOLKIT_ROOT, which
is used only to find bundled templates.
"""

from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

TOOLKIT_ROOT = Path(__file__).resolve().parent.parent
TEMPLATES_DIR = TOOLKIT_ROOT / "templates"
ENTRYPOINT = TOOLKIT_ROOT / "bin" / "session-prompts"


class ConfigError(Exception):
    pass


def _xdg(var: str, fallback: str) -> Path:
    value = os.environ.get(var)
    if value:
        return Path(value)
    return Path.home() / fallback


def data_dir() -> Path:
    explicit = os.environ.get("SESSION_PROMPTS_HOME")
    if explicit:
        return Path(explicit).expanduser()
    return _xdg("XDG_DATA_HOME", ".local/share") / "session-prompts"


def default_db_path() -> Path:
    explicit = os.environ.get("SESSION_PROMPTS_DB")
    if explicit:
        return Path(explicit).expanduser()
    return data_dir() / "prompts.db"


def config_path() -> Path:
    explicit = os.environ.get("SESSION_PROMPTS_CONFIG")
    if explicit:
        return Path(explicit).expanduser()
    return _xdg("XDG_CONFIG_HOME", ".config") / "session-prompts" / "config.toml"


def find_git_root(path: Path) -> Path | None:
    current = path if path.is_dir() else path.parent
    current = current.resolve()
    while True:
        if (current / ".git").exists():
            return current
        if current.parent == current:
            return None
        current = current.parent


@dataclass
class Config:
    path: Path
    checkouts: dict[str, str] = field(default_factory=dict)
    defaults: dict[str, str] = field(default_factory=dict)
    adapters: dict[str, dict] = field(default_factory=dict)
    harness_bins: dict[str, str] = field(default_factory=dict)

    def checkout_for(self, instance: str, project: str) -> str | None:
        """Return a mapped checkout for a source project, if configured.

        Keys are "<instance>/<project>", e.g. "github.com/owner/repo".
        """
        value = self.checkouts.get(f"{instance}/{project}")
        if value is None:
            return None
        return str(Path(value).expanduser())


def load_config() -> Config:
    path = config_path()
    if not path.exists():
        return Config(path=path)
    try:
        raw = tomllib.loads(path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as exc:
        raise ConfigError(f"invalid config {path}: {exc}") from exc
    return Config(
        path=path,
        checkouts={str(k): str(v) for k, v in raw.get("checkouts", {}).items()},
        defaults={str(k): str(v) for k, v in raw.get("defaults", {}).items()},
        adapters=dict(raw.get("adapters", {})),
        harness_bins={str(k): str(v) for k, v in raw.get("harness", {}).items()},
    )
