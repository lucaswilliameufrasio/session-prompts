"""Compute what is ready to work on next from cached task data.

Unknown status is never treated as ready, and a dependency whose status is
unknown counts as a blocker.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field

from .store import Store
from .taskref import DONE_STATUSES, READY_STATUSES, format_priority


@dataclass
class Item:
    task_key: str
    title: str | None
    status: str
    priority: int | None
    prompt_ids: list[int]
    age_seconds: float | None
    blockers: list[str] = field(default_factory=list)


@dataclass
class NextReport:
    ready_with_prompts: list[Item]
    ready_without_prompts: list[Item]
    blocked: list[Item]
    unknown: list[Item]
    other: list[Item]
    conflicts: dict[str, list[int]]
    oldest_age: float | None
    newest_age: float | None


def human_age(seconds: float | None) -> str:
    if seconds is None:
        return "never fetched"
    if seconds < 90:
        return f"{int(seconds)}s old"
    if seconds < 5400:
        return f"{int(seconds // 60)}m old"
    if seconds < 172800:
        return f"{seconds / 3600:.1f}h old"
    return f"{seconds / 86400:.1f}d old"


def compute(store: Store, now: float | None = None) -> NextReport:
    now = now or time.time()
    tasks = {row["key"]: row for row in store.all_tasks()}
    prompts: dict[str, list] = {}
    for row in store.list_prompts():
        prompts.setdefault(row["task_key"], []).append(row)

    keys = sorted(set(tasks) | set(prompts))
    report = NextReport([], [], [], [], [], store.conflicts(), None, None)
    ages = []
    for key in keys:
        task = tasks.get(key)
        rows = prompts.get(key, [])
        prompt_priority = min((r["priority"] for r in rows if r["priority"] is not None), default=None)
        if task is None:
            report.unknown.append(Item(key, rows[0]["title"] if rows else None, "unknown", prompt_priority,
                                       [r["id"] for r in rows], None, ["task status never fetched"]))
            continue
        age = now - task["fetched_at"]
        ages.append(age)
        status = task["status"]
        priority = task["priority"] if task["priority"] is not None else prompt_priority
        item = Item(key, task["title"], status, priority, [r["id"] for r in rows], age)
        if status in DONE_STATUSES or status == "cancelled":
            continue
        for dep in json.loads(task["depends_on"]):
            dep_row = tasks.get(dep)
            if dep_row is None:
                item.blockers.append(f"{dep} (status unknown)")
            elif dep_row["status"] not in DONE_STATUSES:
                item.blockers.append(f"{dep} ({dep_row['status']})")
        if status == "unknown":
            item.blockers.insert(0, "status unknown")
            report.unknown.append(item)
        elif status == "blocked" or item.blockers:
            if status == "blocked":
                item.blockers.insert(0, "marked blocked at source")
            report.blocked.append(item)
        elif status in READY_STATUSES:
            (report.ready_with_prompts if rows else report.ready_without_prompts).append(item)
        else:
            report.other.append(item)

    def sort_key(item: Item):
        return (item.priority if item.priority is not None else 99, item.task_key)

    for bucket in (report.ready_with_prompts, report.ready_without_prompts, report.blocked, report.unknown, report.other):
        bucket.sort(key=sort_key)
    if ages:
        report.oldest_age, report.newest_age = max(ages), min(ages)
    return report


def render(report: NextReport) -> str:
    out = []
    if report.oldest_age is None:
        out.append("Task data: no cached task data. Run `session-prompts sync <ref|dir|gh:owner/repo>` first.")
    else:
        out.append(f"Task data: newest {human_age(report.newest_age)}, oldest {human_age(report.oldest_age)} "
                   "(refresh with `session-prompts sync ...`).")

    def line(item: Item, with_blockers: bool = False) -> str:
        prompts = ",".join(f"#{p}" for p in item.prompt_ids) or "-"
        text = f"  {format_priority(item.priority):<3} {item.task_key}  {item.title or ''}  [prompts: {prompts}; {item.status}; {human_age(item.age_seconds)}]"
        if with_blockers and item.blockers:
            text += "\n        blocked by: " + "; ".join(item.blockers)
        return text

    sections = [
        ("READY (with saved prompts)", report.ready_with_prompts, False),
        ("READY (no saved prompt yet)", report.ready_without_prompts, False),
        ("BLOCKED", report.blocked, True),
        ("UNKNOWN STATUS (not treated as ready)", report.unknown, True),
        ("IN PROGRESS / OTHER (not ready)", report.other, False),
    ]
    for title, items, blockers in sections:
        out.append("")
        out.append(f"{title}: {len(items)}")
        out.extend(line(item, blockers) for item in items)
    if report.conflicts:
        out.append("")
        out.append("CONFLICTS (several active prompts for one task; archive the one you do not want):")
        for key, ids in sorted(report.conflicts.items()):
            out.append(f"  {key}: prompts " + ", ".join(f"#{i}" for i in ids))
    return "\n".join(out)
