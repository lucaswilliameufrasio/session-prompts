"""Build self-contained kickoff prompts from bundled templates."""

from __future__ import annotations

import time
from string import Template

from .config import TEMPLATES_DIR
from .sources import describe_how_to_read
from .taskref import TaskRef

ENDPOINTS = {
    "local": "local validation only: implement and verify locally; do not commit, push or publish.",
    "commit": "commit locally on an appropriate branch after local validation; do not push.",
    "pr": "push a branch and open (or update) a pull request after local validation; do not merge.",
    "merge": "merge through the repository's normal process after review and validation.",
    "release": "cut a release following the repository's release process.",
    "deploy": "deploy following the repository's deploy process and verify the deployed result.",
}
ENDPOINT_ALIASES = {"local-validation": "local", "validate": "local", "validation": "local", "pull-request": "pr"}


def normalize_endpoint(value: str | None) -> str:
    if not value:
        return "local"
    key = ENDPOINT_ALIASES.get(value.lower(), value.lower())
    if key not in ENDPOINTS:
        raise ValueError(f"unknown endpoint {value!r}; use one of: {', '.join(ENDPOINTS)}")
    return key


def _template(name: str) -> Template:
    return Template((TEMPLATES_DIR / name).read_text(encoding="utf-8"))


def start_kickoff(*, ref: TaskRef, title: str | None, checkout: str, endpoint: str,
                  tracker_updates: bool, brief: str | None) -> str:
    endpoint = normalize_endpoint(endpoint)
    brief_section = ""
    if brief and brief.strip():
        brief_section = (
            "\n## Brief supplied with the reference (may be stale; the source wins)\n\n"
            + brief.strip() + "\n"
        )
    return _template("start-kickoff.md").substitute(
        task_label=f"{ref.short}" + (f" - {title}" if title else ""),
        task_key=ref.key,
        read_hint=describe_how_to_read(ref).replace("\n", "\n  "),
        checkout=checkout,
        endpoint=endpoint,
        endpoint_meaning=ENDPOINTS[endpoint],
        tracker_policy=(
            "authorized, but only for milestones actually reached" if tracker_updates
            else "NOT authorized; report the status you would set instead"
        ),
        brief_section=brief_section,
    )


def generate_kickoff(*, tasks: list[tuple[TaskRef, str | None, str | None]], endpoint: str, drafts_file: str) -> str:
    lines = []
    for ref, checkout, brief in tasks:
        lines.append(f"- `{ref.key}`")
        lines.append(f"  - Checkout: {checkout or 'UNRESOLVED (do not guess; say it is unresolved)'}")
        lines.append("  - Source: " + describe_how_to_read(ref).replace("\n", "\n    "))
        if brief:
            lines.append("  - Supplied brief:\n    " + brief.strip().replace("\n", "\n    "))
    return _template("generate-kickoff.md").substitute(
        task_list="\n".join(lines), endpoint=normalize_endpoint(endpoint), drafts_file=drafts_file,
    )


def drafts_filename() -> str:
    return time.strftime("drafts-%Y%m%d-%H%M%S.md")
