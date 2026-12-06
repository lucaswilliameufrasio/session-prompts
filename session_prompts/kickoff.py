"""Build self-contained kickoff prompts from bundled templates."""

from __future__ import annotations

import re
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


LANGUAGE_NAMES = {
    "pt-br": "Brazilian Portuguese", "pt-pt": "European Portuguese", "pt": "Portuguese",
    "en": "English", "en-us": "English", "en-gb": "British English", "es": "Spanish", "fr": "French",
    "de": "German", "it": "Italian", "ja": "Japanese", "ko": "Korean", "zh": "Chinese",
    "zh-cn": "Simplified Chinese", "zh-tw": "Traditional Chinese", "nl": "Dutch", "ru": "Russian",
}
_TAG = re.compile(r"^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$")
FALLBACK_REPLY_LINE = "Reply to the user in the language they write in."
_REPLY_LINE = re.compile(r"^Reply to the user in .+\.$")


def normalize_reply_language(value: str | None) -> str | None:
    """Validate a BCP 47-style language tag such as pt-BR. Never derived from the locale."""
    if value is None or not value.strip():
        return None
    tag = value.strip().replace("_", "-")
    if not _TAG.match(tag):
        raise ValueError(f"invalid reply language {value!r}; use a language tag such as pt-BR, en or es")
    parts = tag.split("-")
    return "-".join([parts[0].lower(), *[p.upper() if len(p) == 2 else p for p in parts[1:]]])


def reply_line(tag: str | None) -> str:
    """The one line a kickoff adds about the conversation language (kickoff text stays English)."""
    if not tag:
        return FALLBACK_REPLY_LINE
    name = LANGUAGE_NAMES.get(tag.lower())
    if name:
        return f"Reply to the user in {name} ({tag})."
    return f"Reply to the user in the language with tag {tag}."


def with_reply_line(prompt: str, tag: str | None) -> str:
    """Append the reply-language line to a saved prompt at launch time (not stored in the body).

    A trailing reply-language line already in the text (drafts carry one) is replaced, so the
    resolved language always wins and the line is never duplicated.
    """
    lines = prompt.rstrip("\n").split("\n")
    while lines and _REPLY_LINE.match(lines[-1].strip()):
        lines.pop()
        while lines and not lines[-1].strip():
            lines.pop()
    return "\n".join(lines) + "\n\n" + reply_line(tag) + "\n"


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
                  tracker_updates: bool, brief: str | None, reply_language: str | None = None) -> str:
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
        reply_line=reply_line(reply_language),
    )


def generate_kickoff(*, tasks: list[tuple[TaskRef, str | None, str | None]], endpoint: str, drafts_file: str,
                     reply_language: str | None = None) -> str:
    lines = []
    for ref, checkout, brief in tasks:
        lines.append(f"- `{ref.key}`")
        lines.append(f"  - Checkout: {checkout or 'UNRESOLVED (do not guess; say it is unresolved)'}")
        lines.append("  - Source: " + describe_how_to_read(ref).replace("\n", "\n    "))
        if brief:
            lines.append("  - Supplied brief:\n    " + brief.strip().replace("\n", "\n    "))
    return _template("generate-kickoff.md").substitute(
        task_list="\n".join(lines), endpoint=normalize_endpoint(endpoint), drafts_file=drafts_file,
        reply_line=reply_line(reply_language),
        reply_attr=reply_language or "",
    )


def drafts_filename() -> str:
    return time.strftime("drafts-%Y%m%d-%H%M%S.md")
