"""Parse reviewed prompt batches.

Markdown batch format (what the `task-session-prompt` skill emits):

    <!-- batch-note -->
    Why these prompts exist, recommended order, conflicts...
    <!-- /batch-note -->

    <!-- session-prompt task="gh:owner/repo#12" checkout="/abs/checkout" title="Fix login" priority="P1" endpoint="pr" -->
    ...prompt body, any Markdown, multiline...
    <!-- /session-prompt -->

Text outside the markers is ignored. JSON is also accepted:

    {"note": "...", "prompts": [{"task": "...", "body": "...", "checkout": "...",
                                  "title": "...", "priority": "P1", "endpoint": "pr"}]}
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass


class ImportFormatError(Exception):
    pass


@dataclass
class PromptEntry:
    task: str
    body: str
    checkout: str | None = None
    title: str | None = None
    priority: str | None = None
    endpoint: str | None = None
    reply_language: str | None = None  # metadata; not part of the prompt text or its dedup hash


@dataclass
class Batch:
    note: str | None
    prompts: list[PromptEntry]


_NOTE = re.compile(r"<!--\s*batch-note\s*-->\n?(?P<body>.*?)<!--\s*/batch-note\s*-->", re.DOTALL)
_PROMPT = re.compile(
    r"<!--\s*session-prompt\b(?P<attrs>[^>]*?)-->\n?(?P<body>.*?)<!--\s*/session-prompt\s*-->", re.DOTALL
)
_ATTR = re.compile(r'(?P<key>[a-z_-]+)\s*=\s*(?:"(?P<dq>[^"]*)"|\'(?P<sq>[^\']*)\')')

ALLOWED_ATTRS = {"task", "checkout", "title", "priority", "endpoint", "reply_language"}


def _attrs(text: str) -> dict[str, str]:
    result = {}
    for match in _ATTR.finditer(text):
        key = match["key"].replace("-", "_")
        value = match["dq"] if match["dq"] is not None else match["sq"]
        if key not in ALLOWED_ATTRS:
            raise ImportFormatError(f"unknown session-prompt attribute: {key}")
        result[key] = value
    return result


def parse_markdown_batch(text: str) -> Batch:
    notes = [m["body"].strip() for m in _NOTE.finditer(text)]
    prompts = []
    for index, match in enumerate(_PROMPT.finditer(text), start=1):
        attrs = _attrs(match["attrs"])
        if "task" not in attrs:
            raise ImportFormatError(f"session-prompt #{index} has no task=\"...\" attribute")
        body = match["body"].strip("\n")
        if not body.strip():
            raise ImportFormatError(f"session-prompt #{index} ({attrs['task']}) has an empty body")
        prompts.append(PromptEntry(body=body, **attrs))
    return Batch(note="\n\n".join(notes) or None, prompts=prompts)


def parse_json_batch(text: str) -> Batch:
    data = json.loads(text)
    if isinstance(data, list):
        data = {"prompts": data}
    prompts = []
    for index, item in enumerate(data.get("prompts", []), start=1):
        if "task" not in item or not str(item.get("body", "")).strip():
            raise ImportFormatError(f"prompt #{index} needs 'task' and a non-empty 'body'")
        prompts.append(PromptEntry(**{k: item.get(k) for k in ("task", "body", "checkout", "title", "priority",
                                                             "endpoint", "reply_language")}))
    return Batch(note=data.get("note"), prompts=prompts)


def parse_batch(text: str, fmt: str = "auto") -> Batch:
    if fmt == "json" or (fmt == "auto" and text.lstrip().startswith(("{", "["))):
        return parse_json_batch(text)
    return parse_markdown_batch(text)


def title_from_body(body: str) -> str | None:
    for line in body.splitlines():
        stripped = line.strip().lstrip("#").strip()
        if stripped:
            return stripped[:80]
    return None
