/**
 * Compute what is ready to work on next from cached task data.
 *
 * Unknown status is never treated as ready, and a dependency whose status is
 * unknown counts as a blocker.
 */

import type { PromptRow, Store, TaskRow } from "./store.ts";
import { DONE_STATUSES, formatPriority, READY_STATUSES } from "./taskref.ts";
import { nowSeconds } from "./util.ts";

export interface NextItem {
  taskKey: string;
  title: string | null;
  status: string;
  priority: number | null;
  promptIds: number[];
  /** Age of the cached task snapshot in seconds; null when never fetched. */
  ageSeconds: number | null;
  blockers: string[];
}

export interface NextReport {
  readyWithPrompts: NextItem[];
  readyWithoutPrompts: NextItem[];
  blocked: NextItem[];
  unknown: NextItem[];
  other: NextItem[];
  /** task key -> active prompt ids */
  conflicts: Record<string, number[]>;
  oldestAgeSeconds: number | null;
  newestAgeSeconds: number | null;
}

export function humanAge(seconds: number | null): string {
  if (seconds === null) {
    return "never fetched";
  }
  if (seconds < 90) {
    return `${Math.trunc(seconds)}s old`;
  }
  if (seconds < 5400) {
    return `${Math.floor(seconds / 60)}m old`;
  }
  if (seconds < 172800) {
    return `${(seconds / 3600).toFixed(1)}h old`;
  }
  return `${(seconds / 86400).toFixed(1)}d old`;
}

export function computeNext(store: Store, now?: number): NextReport {
  const at = now || nowSeconds();
  const tasks = new Map<string, TaskRow>();
  for (const row of store.allTasks()) {
    tasks.set(row.key, row);
  }
  const prompts = new Map<string, PromptRow[]>();
  for (const row of store.listPrompts()) {
    const list = prompts.get(row.task_key) ?? [];
    list.push(row);
    prompts.set(row.task_key, list);
  }
  const keys = [...new Set([...tasks.keys(), ...prompts.keys()])].sort();
  const report: NextReport = {
    readyWithPrompts: [],
    readyWithoutPrompts: [],
    blocked: [],
    unknown: [],
    other: [],
    conflicts: store.conflicts(),
    oldestAgeSeconds: null,
    newestAgeSeconds: null,
  };
  const ages: number[] = [];
  for (const key of keys) {
    const task = tasks.get(key);
    const rows = prompts.get(key) ?? [];
    const priorities = rows.map((r) => r.priority).filter((p): p is number => p !== null);
    const promptPriority = priorities.length > 0 ? Math.min(...priorities) : null;
    if (task === undefined) {
      report.unknown.push({
        taskKey: key,
        title: rows.length > 0 ? (rows[0] as PromptRow).title : null,
        status: "unknown",
        priority: promptPriority,
        promptIds: rows.map((r) => r.id),
        ageSeconds: null,
        blockers: ["task status never fetched"],
      });
      continue;
    }
    const age = at - task.fetched_at;
    ages.push(age);
    const status = task.status;
    const item: NextItem = {
      taskKey: key,
      title: task.title,
      status,
      priority: task.priority !== null ? task.priority : promptPriority,
      promptIds: rows.map((r) => r.id),
      ageSeconds: age,
      blockers: [],
    };
    if (DONE_STATUSES.has(status) || status === "cancelled") {
      continue;
    }
    for (const dep of JSON.parse(task.depends_on) as string[]) {
      const depRow = tasks.get(dep);
      if (depRow === undefined) {
        item.blockers.push(`${dep} (status unknown)`);
      } else if (!DONE_STATUSES.has(depRow.status)) {
        item.blockers.push(`${dep} (${depRow.status})`);
      }
    }
    if (status === "unknown") {
      item.blockers.unshift("status unknown");
      report.unknown.push(item);
    } else if (status === "blocked" || item.blockers.length > 0) {
      if (status === "blocked") {
        item.blockers.unshift("marked blocked at source");
      }
      report.blocked.push(item);
    } else if (READY_STATUSES.has(status)) {
      (rows.length > 0 ? report.readyWithPrompts : report.readyWithoutPrompts).push(item);
    } else {
      report.other.push(item);
    }
  }
  const sortKey = (a: NextItem, b: NextItem): number => {
    const pa = a.priority ?? 99;
    const pb = b.priority ?? 99;
    if (pa !== pb) {
      return pa - pb;
    }
    return a.taskKey < b.taskKey ? -1 : a.taskKey > b.taskKey ? 1 : 0;
  };
  for (const bucket of [report.readyWithPrompts, report.readyWithoutPrompts, report.blocked, report.unknown, report.other]) {
    bucket.sort(sortKey);
  }
  if (ages.length > 0) {
    report.oldestAgeSeconds = Math.max(...ages);
    report.newestAgeSeconds = Math.min(...ages);
  }
  return report;
}

export function renderNext(report: NextReport): string {
  const out: string[] = [];
  if (report.oldestAgeSeconds === null) {
    out.push("Task data: no cached task data. Run `session-prompts sync <ref|dir|gh:owner/repo>` first.");
  } else {
    out.push(
      `Task data: newest ${humanAge(report.newestAgeSeconds)}, oldest ${humanAge(report.oldestAgeSeconds)} ` +
        "(refresh with `session-prompts sync ...`).",
    );
  }
  const line = (item: NextItem, withBlockers: boolean): string => {
    const prompts = item.promptIds.map((p) => `#${p}`).join(",") || "-";
    let text = `  ${formatPriority(item.priority).padEnd(3)} ${item.taskKey}  ${item.title || ""}  [prompts: ${prompts}; ${item.status}; ${humanAge(item.ageSeconds)}]`;
    if (withBlockers && item.blockers.length > 0) {
      text += "\n        blocked by: " + item.blockers.join("; ");
    }
    return text;
  };
  const sections: [string, NextItem[], boolean][] = [
    ["READY (with saved prompts)", report.readyWithPrompts, false],
    ["READY (no saved prompt yet)", report.readyWithoutPrompts, false],
    ["BLOCKED", report.blocked, true],
    ["UNKNOWN STATUS (not treated as ready)", report.unknown, true],
    ["IN PROGRESS / OTHER (not ready)", report.other, false],
  ];
  for (const [title, items, blockers] of sections) {
    out.push("");
    out.push(`${title}: ${items.length}`);
    for (const item of items) {
      out.push(line(item, blockers));
    }
  }
  const conflictKeys = Object.keys(report.conflicts).sort();
  if (conflictKeys.length > 0) {
    out.push("");
    out.push("CONFLICTS (several active prompts for one task; archive the one you do not want):");
    for (const key of conflictKeys) {
      out.push(`  ${key}: prompts ` + (report.conflicts[key] as number[]).map((i) => `#${i}`).join(", "));
    }
  }
  return out.join("\n");
}
