// JSON shapes returned by the local server (mirrors src/core/operations.ts; the web
// app cannot import the core directly because it runs in the browser).

export interface ApiErrorBody {
  code: string
  message: string
  field?: string
}

export interface PromptRow {
  id: number
  task_key: string
  task_path: string | null
  title: string | null
  body: string
  body_sha256: string
  checkout: string | null
  priority: number | null
  endpoint: string | null
  status: "active" | "archived"
  batch_id: number | null
  created_at: number
  archived_at: number | null
  launched_at: number | null
  reply_language: string | null
}

export type PromptSummary = Omit<PromptRow, "body"> & { in_conflict: boolean }

export interface BatchRow {
  id: number
  created_at: number
  note: string | null
  source_name: string | null
}

export interface LaunchRow {
  id: number
  mode: string
  prompt_id: number | null
  task_keys: string
  harness: string
  model: string | null
  workspace_id: string | null
  workspace_label: string | null
  tab_id: string | null
  pane_id: string | null
  checkout: string | null
  state: string
  detail: string | null
  prompt_text: string | null
  created_at: number
  updated_at: number
}

export interface ReplyLanguage {
  tag: string | null
  source: string
}

export interface PromptDetail {
  prompt: PromptRow
  batch: BatchRow | null
  conflicts: number[]
  launches: LaunchRow[]
  replyLanguage: ReplyLanguage
  versions: number
  projectKey: string
}

export interface VersionRow {
  id: number
  prompt_id: number
  version: number
  title: string | null
  body: string
  body_sha256: string
  reply_language: string | null
  created_at: number
  note: string | null
}

export interface VersionList {
  promptId: number
  current: { title: string | null; body: string; body_sha256: string; reply_language: string | null }
  versions: VersionRow[]
}

export interface AddResult {
  action: "added" | "skipped"
  promptId: number
  taskKey: string
  conflicts: number[]
  note: string
}

export interface ImportResult {
  batchId: number | null
  added: number
  skipped: number
  noteSaved: boolean
  results: AddResult[]
}

export interface EditResult {
  promptId: number
  changed: boolean
  savedVersion: number | null
  prompt: PromptRow
}

export interface StatusChange {
  promptId: number
  taskKey: string
  status: "active" | "archived"
  conflicts: number[]
}

export interface ConflictGroup {
  taskKey: string
  prompts: { id: number; title: string | null; created_at: number; launched_at: number | null; body_sha256: string }[]
}

export interface NextItem {
  taskKey: string
  title: string | null
  status: string
  priority: number | null
  promptIds: number[]
  ageSeconds: number | null
  blockers: string[]
}

export interface NextReport {
  readyWithPrompts: NextItem[]
  readyWithoutPrompts: NextItem[]
  blocked: NextItem[]
  unknown: NextItem[]
  other: NextItem[]
  conflicts: Record<string, number[]>
  oldestAgeSeconds: number | null
  newestAgeSeconds: number | null
}

export interface ProjectDefaultsRow {
  project_key: string
  checkout: string | null
  harness: string | null
  model: string | null
  workspace: string | null
  updated_at: number
}

export interface ProjectSummary {
  projectKey: string
  activePrompts: number
  archivedPrompts: number
  cachedTasks: number
  defaults: ProjectDefaultsRow | null
}

export interface Workspace {
  workspaceId: string
  label: string
  focused: boolean
}

export type ValueSource = "option" | "prompt" | "project_default" | "config" | "task" | "drafts_dir" | "none"

export interface LaunchPlan {
  mode: "launch" | "start" | "generate" | "exec"
  promptId: number | null
  taskKeys: string[]
  projectKey: string | null
  title: string
  checkout: string
  checkoutSource: ValueSource
  harness: { name: string; binary: string; agentName: string }
  harnessSource: ValueSource
  model: string | null
  modelSource: ValueSource
  workspace: { id: string; label: string; focused: boolean } | null
  workspaceSource: ValueSource
  replyLanguage: ReplyLanguage
  endpoint: string | null
  prompt: string
  argv: string[]
}

export type StartupState = "confirmed" | "uncertain" | "failed" | "not_started"

export interface LaunchReport {
  launchId: number
  workspaceId: string
  workspaceLabel: string
  checkout: string
  harness: string
  model: string | null
  tabId: string | null
  paneId: string | null
  tabCreated: boolean
  submitted: boolean
  startup: StartupState
  detail: string
  notes: string[]
  exitCode: number
}

export interface PlanOk {
  ok: true
  plan: LaunchPlan
  planDigest?: string
  fallback?: string[]
}

export interface PlanFail {
  ok: false
  errors: ApiErrorBody[]
  herdrUnavailable: boolean
  fallback: string[]
}

export interface DoctorReport {
  ok: boolean
  version: string
  toolkit: string
  node: { version: string; path: string }
  database: {
    path: string
    exists: boolean
    readable: boolean
    schemaVersion: string | null
    expectedSchemaVersion: string
    counts: Record<string, number> | null
    error: string | null
  }
  config: { path: string; present: boolean; ok: boolean; error: string | null }
  harnesses: { name: string; candidate: string; override: boolean; path: string | null }[]
  herdr: { binary: string; path: string | null; reachable: boolean; workspaces: { id: string; label: string; focused: boolean }[]; error: string | null }
  gh: { path: string | null }
  projectDefaults: {
    projectKey: string
    checkout: string | null
    checkoutOk: boolean | null
    harness: string | null
    harnessOk: boolean | null
    workspace: string | null
    workspaceOk: boolean | null
    problems: string[]
  }[]
  problems: string[]
}

export interface Session {
  token: string
  version: string
  paths: { toolkit: string; entry: string; database: string; dataDir: string; config: string }
}

export interface ReviewInput {
  promptId?: number
  taskRef?: string
  harness?: string
  model?: string
  workspace?: string
  checkout?: string
  endpoint?: string
  replyLanguage?: string
  title?: string
  trackerUpdates?: boolean
}
