import type { LaunchReport, LaunchRow, NextItem, NextReport, ValueSource } from "./types"

export const HARNESSES = ["claude", "opencode", "grok", "antigravity"] as const
export const ENDPOINTS = ["local", "commit", "pr", "merge", "release", "deploy"] as const

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000)
}

/** "4m", "2h", "3d" */
export function shortAge(seconds: number | null): string {
  if (seconds === null) {
    return "never synced"
  }
  if (seconds < 60) {
    return `${Math.max(0, Math.floor(seconds))}s`
  }
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)}m`
  }
  if (seconds < 172800) {
    return `${Math.floor(seconds / 3600)}h`
  }
  return `${Math.floor(seconds / 86400)}d`
}

export function ago(epoch: number | null): string {
  if (epoch === null) {
    return "—"
  }
  return shortAge(nowSeconds() - epoch) + " ago"
}

export function absTime(epoch: number | null): string {
  if (epoch === null) {
    return ""
  }
  const d = new Date(epoch * 1000)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** Middle truncation for paths and refs in rows: "/home/you/…/demo-repo-a". */
export function middle(text: string | null, max = 40): string {
  if (text === null) {
    return "—"
  }
  const chars = Array.from(text)
  if (chars.length <= max) {
    return text
  }
  const keep = max - 1
  const head = Math.ceil(keep * 0.4)
  return chars.slice(0, head).join("") + "…" + chars.slice(chars.length - (keep - head)).join("")
}

export function priority(p: number | null): string {
  return p === null ? "—" : `P${p}`
}

export function lines(text: string): number {
  if (text === "") {
    return 0
  }
  return text.replace(/\n$/u, "").split("\n").length
}

export function chars(text: string): string {
  return Array.from(text).length.toLocaleString("en-US")
}

export function sourceLabel(source: ValueSource | string): string {
  switch (source) {
    case "option":
      return "chosen here"
    case "prompt":
      return "saved prompt"
    case "project_default":
      return "project default"
    case "config":
      return "config.toml"
    case "task":
      return "task checkout"
    case "drafts_dir":
      return "drafts directory"
    default:
      return "not set"
  }
}

/** Shell-quote one argv element for display (POSIX single quotes). */
export function shq(value: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/u.test(value)) {
    return value
  }
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

/** The argv line: exact elements, the prompt (last element) summarized unless shown in full. */
export function argvLine(argv: string[], prompt: string, full = false): string {
  return argv
    .map((part, i) => {
      if (!full && i === argv.length - 1 && part.endsWith(prompt.replace(/^\n/u, "")) && prompt.length > 0) {
        return `'<prompt: ${lines(prompt)} lines, ${chars(prompt)} chars>'`
      }
      return shq(part)
    })
    .join(" ")
}

// --- task status ------------------------------------------------------------------------

export type TaskState = "ready" | "blocked" | "unknown" | "other"

export interface TaskFacts {
  state: TaskState
  status: string
  ageSeconds: number | null
  item: NextItem
}

/** Index the `next` report by task key (the server decides each group). */
export function taskIndex(report: NextReport | null): Map<string, TaskFacts> {
  const map = new Map<string, TaskFacts>()
  if (report === null) {
    return map
  }
  const add = (items: NextItem[], state: TaskState) => {
    for (const item of items) {
      map.set(item.taskKey, { state, status: item.status, ageSeconds: item.ageSeconds, item })
    }
  }
  add(report.readyWithPrompts, "ready")
  add(report.readyWithoutPrompts, "ready")
  add(report.blocked, "blocked")
  add(report.unknown, "unknown")
  add(report.other, "other")
  return map
}

export function staleThresholdHours(): number {
  try {
    const v = Number(localStorage.getItem("sp-stale-hours") ?? "24")
    return Number.isFinite(v) && v > 0 ? v : 24
  } catch {
    return 24
  }
}

export function isStale(ageSeconds: number | null): boolean {
  return ageSeconds !== null && ageSeconds >= staleThresholdHours() * 3600
}

// --- proof ladder ---------------------------------------------------------------------

export type CellState = "done" | "failed" | "uncertain" | "pending" | "none"

export interface Cell {
  key: "tab" | "command" | "startup"
  label: string
  state: CellState
  value: string
}

function cell(key: Cell["key"], label: string, state: CellState, value: string): Cell {
  return { key, label, state, value }
}

export function ladderFromReport(r: LaunchReport): Cell[] {
  const tab = r.tabCreated ? cell("tab", "Tab created", "done", r.tabId ?? "") : cell("tab", "Tab created", "failed", "no")
  let command: Cell
  if (!r.tabCreated) {
    command = cell("command", "Command submitted", "none", "not reached")
  } else if (r.submitted) {
    command = cell("command", "Command submitted", "done", "yes")
  } else {
    command = cell("command", "Command submitted", "failed", "no")
  }
  let startup: Cell
  if (!r.submitted) {
    startup = cell("startup", "Startup", "none", "not reached")
  } else if (r.startup === "confirmed") {
    startup = cell("startup", "Startup confirmed", "done", "confirmed")
  } else if (r.startup === "uncertain") {
    startup = cell("startup", "Startup uncertain", "uncertain", "uncertain")
  } else {
    startup = cell("startup", "Startup failed", "failed", "failed")
  }
  return [tab, command, startup]
}

/**
 * Ladder from a stored launch row. The row keeps the furthest state reached; a failed row
 * with a tab does not say whether the command was submitted, so that cell says "not recorded".
 */
export function ladderFromRow(row: LaunchRow): Cell[] {
  const s = row.state
  const tabDone = row.tab_id !== null
  const tab = tabDone ? cell("tab", "Tab created", "done", row.tab_id ?? "") : s === "pending" ? cell("tab", "Tab created", "pending", "waiting") : cell("tab", "Tab created", s === "exec" ? "none" : "failed", s === "exec" ? "no tab (exec)" : "no")
  let command: Cell
  let startup: Cell
  if (!tabDone) {
    command = cell("command", "Command submitted", "none", "not reached")
    startup = cell("startup", "Startup", "none", "not reached")
  } else if (s === "tab_created") {
    command = cell("command", "Command submitted", "pending", "waiting")
    startup = cell("startup", "Startup", "none", "not reached")
  } else if (s === "submitted") {
    command = cell("command", "Command submitted", "done", "yes")
    startup = cell("startup", "Startup", "pending", "waiting")
  } else if (s === "confirmed" || s === "uncertain") {
    command = cell("command", "Command submitted", "done", "yes")
    startup = s === "confirmed" ? cell("startup", "Startup confirmed", "done", "confirmed") : cell("startup", "Startup uncertain", "uncertain", "uncertain")
  } else {
    const submitFailed = (row.detail ?? "").startsWith("command submission failed")
    const beforeSubmit = submitFailed || /workspace '|cwd is '|tab .* not found|pane .* not found/u.test(row.detail ?? "")
    command = beforeSubmit ? cell("command", "Command submitted", "failed", "no") : cell("command", "Command submitted", "done", "yes")
    startup = beforeSubmit ? cell("startup", "Startup", "none", "not reached") : cell("startup", "Startup failed", "failed", "failed")
  }
  return [tab, command, startup]
}

export type Outcome = "confirmed" | "uncertain" | "failed" | "nothing" | "pending"

export function outcomeOf(cells: Cell[]): Outcome {
  const [tab, , startup] = cells
  if (tab?.state === "pending" || cells.some((c) => c.state === "pending")) {
    return "pending"
  }
  if (tab?.state !== "done") {
    return "nothing"
  }
  if (startup?.state === "done") {
    return "confirmed"
  }
  if (startup?.state === "uncertain") {
    return "uncertain"
  }
  return "failed"
}

export const GLYPH = {
  ready: "●",
  blocked: "◆",
  unknown: "○",
  stale: "◌",
  conflict: "⇄",
  archived: "▫",
  ok: "✓",
  uncertain: "?",
  failed: "✕",
  none: "–",
  progress: "◔",
} as const
