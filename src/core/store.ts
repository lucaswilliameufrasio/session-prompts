/**
 * SQLite prompt store.
 *
 * The store owns saved prompts (with their edit history), batches, launch
 * history and per-project defaults. It also keeps a *cache* of task metadata
 * read from sources (with the time it was read) so `next` can rank work; that
 * cache never overrides the source and the store never writes to a tracker.
 *
 * The tables and columns of v0.1/v0.2 are kept unchanged so existing databases
 * keep working; newer tables are added in place.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";

import { findGitRoot } from "./config.ts";
import { SpError } from "./errors.ts";
import type { TaskInfo } from "./sources.ts";
import type { TaskRef } from "./taskref.ts";
import { exists, expandUser, nowSeconds, pyRstrip, pyStrip, resolvePath } from "./util.ts";

export const SCHEMA_VERSION = "3";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS tasks (
    key         TEXT PRIMARY KEY,
    source      TEXT NOT NULL,
    instance    TEXT NOT NULL,
    project     TEXT NOT NULL,
    task_id     TEXT NOT NULL,
    path        TEXT,
    title       TEXT,
    status      TEXT NOT NULL DEFAULT 'unknown',
    priority    INTEGER,
    depends_on  TEXT NOT NULL DEFAULT '[]',
    acceptance  TEXT NOT NULL DEFAULT '[]',
    brief       TEXT,
    url         TEXT,
    checkout    TEXT,
    origin      TEXT NOT NULL DEFAULT 'source',
    fetched_at  REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS batches (
    id          INTEGER PRIMARY KEY,
    created_at  REAL NOT NULL,
    note        TEXT,
    source_name TEXT
);

CREATE TABLE IF NOT EXISTS prompts (
    id          INTEGER PRIMARY KEY,
    task_key    TEXT NOT NULL,
    task_path   TEXT,
    title       TEXT,
    body        TEXT NOT NULL,
    body_sha256 TEXT NOT NULL,
    checkout    TEXT,
    priority    INTEGER,
    endpoint    TEXT,
    status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    batch_id    INTEGER REFERENCES batches(id),
    created_at  REAL NOT NULL,
    archived_at REAL,
    launched_at REAL,                    -- last confirmed interactive launch
    reply_language TEXT                  -- language tag for talking to the user; metadata, not hashed
);
CREATE INDEX IF NOT EXISTS prompts_task ON prompts(task_key, status);

CREATE TABLE IF NOT EXISTS launches (
    id              INTEGER PRIMARY KEY,
    mode            TEXT NOT NULL,       -- launch | start | generate | exec
    prompt_id       INTEGER REFERENCES prompts(id),
    task_keys       TEXT NOT NULL DEFAULT '[]',
    harness         TEXT NOT NULL,
    model           TEXT,                -- v0.4: model picked for the session; launch metadata only
    workspace_id    TEXT,
    workspace_label TEXT,
    tab_id          TEXT,
    pane_id         TEXT,
    checkout        TEXT,
    state           TEXT NOT NULL,       -- pending | tab_created | submitted | confirmed | uncertain | failed | exec
    detail          TEXT,
    prompt_text     TEXT,
    created_at      REAL NOT NULL,
    updated_at      REAL NOT NULL
);

-- v0.3: earlier states of a prompt, saved before each edit or restore.
CREATE TABLE IF NOT EXISTS prompt_versions (
    id             INTEGER PRIMARY KEY,
    prompt_id      INTEGER NOT NULL REFERENCES prompts(id),
    version        INTEGER NOT NULL,
    title          TEXT,
    body           TEXT NOT NULL,
    body_sha256    TEXT NOT NULL,
    reply_language TEXT,
    created_at     REAL NOT NULL,
    note           TEXT,
    UNIQUE (prompt_id, version)
);

-- v0.3: per-project defaults (kept here, outside any tracked file).
CREATE TABLE IF NOT EXISTS project_defaults (
    project_key TEXT PRIMARY KEY,
    checkout    TEXT,
    harness     TEXT,
    workspace   TEXT,
    model       TEXT,                    -- v0.4: only applies together with the saved harness
    updated_at  REAL NOT NULL
);
`;

/** Same normalization and digest as v0.1/v0.2, so existing rows deduplicate identically. */
export function bodyHash(body: string): string {
  const normalized = pyStrip(body.replaceAll("\r\n", "\n"))
    .split("\n")
    .map((line) => pyRstrip(line))
    .join("\n");
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

/** How a prompt body is stored. */
export function storedBody(body: string): string {
  return pyStrip(body) + "\n";
}

export interface TaskRow {
  key: string;
  source: string;
  instance: string;
  project: string;
  task_id: string;
  path: string | null;
  title: string | null;
  status: string;
  priority: number | null;
  depends_on: string;
  acceptance: string;
  brief: string | null;
  url: string | null;
  checkout: string | null;
  origin: string;
  fetched_at: number;
}

export interface BatchRow {
  id: number;
  created_at: number;
  note: string | null;
  source_name: string | null;
}

export interface PromptRow {
  id: number;
  task_key: string;
  task_path: string | null;
  title: string | null;
  body: string;
  body_sha256: string;
  checkout: string | null;
  priority: number | null;
  endpoint: string | null;
  status: "active" | "archived";
  batch_id: number | null;
  created_at: number;
  archived_at: number | null;
  launched_at: number | null;
  reply_language: string | null;
}

export interface LaunchRow {
  id: number;
  mode: string;
  prompt_id: number | null;
  task_keys: string;
  harness: string;
  model: string | null;
  workspace_id: string | null;
  workspace_label: string | null;
  tab_id: string | null;
  pane_id: string | null;
  checkout: string | null;
  state: string;
  detail: string | null;
  prompt_text: string | null;
  created_at: number;
  updated_at: number;
}

export interface VersionRow {
  id: number;
  prompt_id: number;
  version: number;
  title: string | null;
  body: string;
  body_sha256: string;
  reply_language: string | null;
  created_at: number;
  note: string | null;
}

export interface ProjectDefaultsRow {
  project_key: string;
  checkout: string | null;
  harness: string | null;
  workspace: string | null;
  model: string | null;
  updated_at: number;
}

export interface AddResult {
  action: "added" | "skipped";
  promptId: number;
  taskKey: string;
  /** Other active prompt ids for the same task with a different body. */
  conflicts: number[];
  note: string;
}

export interface LaunchFields {
  mode?: string;
  prompt_id?: number | null;
  task_keys?: string[];
  harness?: string;
  model?: string | null;
  workspace_id?: string | null;
  workspace_label?: string | null;
  tab_id?: string | null;
  pane_id?: string | null;
  checkout?: string | null;
  state?: string;
  detail?: string | null;
  prompt_text?: string | null;
}

function plain<T>(row: unknown): T {
  return { ...(row as object) } as T;
}

export class Store {
  readonly path: string;
  readonly db: DatabaseSync;

  constructor(dbPath: string) {
    const resolved = resolvePath(expandUser(dbPath));
    let ancestor = path.dirname(resolved);
    while (!exists(ancestor)) {
      ancestor = path.dirname(ancestor);
    }
    if (findGitRoot(ancestor) !== null) {
      throw new SpError(
        "db_in_git",
        `refusing to keep the prompt database inside a Git work tree: ${resolved}. ` +
          "Set SESSION_PROMPTS_DB or --db to a path outside Git.",
      );
    }
    fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
    this.path = resolved;
    try {
      // Same 5 s busy timeout as the v0.2 (Python sqlite3) default, for concurrent CLI/TUI/web use.
      this.db = new DatabaseSync(resolved, { timeout: 5000 });
    } catch (error) {
      throw new SpError("db_error", `cannot open database ${resolved}: ${(error as Error).message}`);
    }
    this.db.exec("PRAGMA foreign_keys = ON");
    this.migrate();
    try {
      fs.chmodSync(resolved, 0o600);
    } catch {
      // best effort, as before
    }
  }

  /** Create missing tables/columns in place (v0.1 and v0.2 databases keep working). */
  private migrate(): void {
    if (this.isCurrent()) {
      return;
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(SCHEMA);
      const columns = new Set(
        (this.db.prepare("PRAGMA table_info(prompts)").all() as { name: string }[]).map((c) => c.name),
      );
      if (!columns.has("reply_language")) {
        // databases created by v0.1.0
        this.db.exec("ALTER TABLE prompts ADD COLUMN reply_language TEXT");
      }
      for (const [table, column] of [["launches", "model"], ["project_defaults", "model"]] as const) {
        const have = new Set((this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
        if (!have.has(column)) {
          // databases created before v0.4
          this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
        }
      }
      this.db.exec("CREATE INDEX IF NOT EXISTS prompt_versions_prompt ON prompt_versions(prompt_id, version)");
      this.db.prepare("INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', ?)").run(SCHEMA_VERSION);
      const current = this.db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
        | { value: string }
        | undefined;
      if (current === undefined || Number(current.value) < Number(SCHEMA_VERSION)) {
        this.db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(SCHEMA_VERSION);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** True when the schema is already current (no write needed on open). */
  private isCurrent(): boolean {
    const tables = new Set(
      (this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name),
    );
    for (const table of ["meta", "tasks", "batches", "prompts", "launches", "prompt_versions", "project_defaults"]) {
      if (!tables.has(table)) {
        return false;
      }
    }
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined;
    return row !== undefined && Number(row.value) >= Number(SCHEMA_VERSION);
  }

  close(): void {
    if (this.db.isOpen) {
      this.db.close();
    }
  }

  get schemaVersion(): string {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined;
    return row?.value ?? "?";
  }

  get launchDir(): string {
    const dir = path.join(path.dirname(this.path), "launches");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  /** Run fn in one transaction. */
  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  counts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const table of ["prompts", "tasks", "batches", "launches", "prompt_versions", "project_defaults"]) {
      const row = this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number };
      out[table] = Number(row.n);
    }
    const active = this.db.prepare("SELECT count(*) AS n FROM prompts WHERE status = 'active'").get() as { n: number };
    out["active_prompts"] = Number(active.n);
    return out;
  }

  // --- tasks cache -----------------------------------------------------------

  upsertTask(info: TaskInfo, brief?: string | null): void {
    const ref = info.ref;
    const existing = this.getTask(ref.key);
    let finalBrief = brief ?? null;
    if ((brief === undefined || brief === null) && existing !== null) {
      finalBrief = existing.brief;
    }
    this.db
      .prepare(
        `INSERT INTO tasks(key, source, instance, project, task_id, path, title, status, priority,
                          depends_on, acceptance, brief, url, checkout, origin, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
            path=excluded.path, title=excluded.title, status=excluded.status,
            priority=excluded.priority, depends_on=excluded.depends_on,
            acceptance=excluded.acceptance, brief=excluded.brief, url=excluded.url,
            checkout=COALESCE(excluded.checkout, tasks.checkout), origin=excluded.origin,
            fetched_at=excluded.fetched_at`,
      )
      .run(
        ref.key, ref.source, ref.instance, ref.project, ref.taskId, ref.path, info.title,
        info.status, info.priority, pyListJson(info.dependsOn), pyListJson(info.acceptance),
        finalBrief, info.url, info.checkout, info.origin, nowSeconds(),
      );
  }

  getTask(key: string): TaskRow | null {
    const row = this.db.prepare("SELECT * FROM tasks WHERE key = ?").get(key);
    return row === undefined ? null : plain<TaskRow>(row);
  }

  allTasks(): TaskRow[] {
    return this.db.prepare("SELECT * FROM tasks ORDER BY key").all().map((r) => plain<TaskRow>(r));
  }

  // --- prompts -------------------------------------------------------------

  createBatch(note: string | null, sourceName: string | null): number {
    const result = this.db
      .prepare("INSERT INTO batches(created_at, note, source_name) VALUES (?, ?, ?)")
      .run(nowSeconds(), note, sourceName);
    return Number(result.lastInsertRowid);
  }

  getBatch(batchId: number): BatchRow | null {
    const row = this.db.prepare("SELECT * FROM batches WHERE id = ?").get(batchId);
    return row === undefined ? null : plain<BatchRow>(row);
  }

  activePromptsFor(taskKey: string): PromptRow[] {
    return this.db
      .prepare("SELECT * FROM prompts WHERE task_key = ? AND status = 'active' ORDER BY id")
      .all(taskKey)
      .map((r) => plain<PromptRow>(r));
  }

  hasIdentical(taskKey: string, body: string): boolean {
    return (
      this.db.prepare("SELECT 1 FROM prompts WHERE task_key = ? AND body_sha256 = ?").get(taskKey, bodyHash(body)) !==
      undefined
    );
  }

  addPrompt(options: {
    ref: TaskRef;
    body: string;
    title: string | null;
    checkout: string | null;
    priority: number | null;
    endpoint: string | null;
    batchId: number | null;
    replyLanguage?: string | null;
  }): AddResult {
    const { ref, body } = options;
    const digest = bodyHash(body);
    const same = this.db
      .prepare(
        "SELECT id, status, reply_language FROM prompts WHERE task_key = ? AND body_sha256 = ? ORDER BY id LIMIT 1",
      )
      .get(ref.key, digest) as { id: number; status: string; reply_language: string | null } | undefined;
    if (same !== undefined) {
      let note = "identical prompt already stored" + (same.status === "archived" ? " (archived)" : "");
      if (options.replyLanguage && options.replyLanguage !== same.reply_language) {
        this.setReplyLanguage(Number(same.id), options.replyLanguage);
        note += `; reply language set to ${options.replyLanguage}`;
      }
      const conflicts = this.activePromptsFor(ref.key)
        .map((r) => r.id)
        .filter((id) => id !== same.id);
      return {
        action: "skipped",
        promptId: Number(same.id),
        taskKey: ref.key,
        conflicts: same.status === "active" ? conflicts : [],
        note,
      };
    }
    const result = this.db
      .prepare(
        `INSERT INTO prompts(task_key, task_path, title, body, body_sha256, checkout, priority, endpoint,
                             status, batch_id, created_at, reply_language)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      )
      .run(
        ref.key, ref.path, options.title, storedBody(body), digest, options.checkout, options.priority,
        options.endpoint, options.batchId, nowSeconds(), options.replyLanguage ?? null,
      );
    const newId = Number(result.lastInsertRowid);
    const conflicts = this.activePromptsFor(ref.key)
      .map((r) => r.id)
      .filter((id) => id !== newId);
    return { action: "added", promptId: newId, taskKey: ref.key, conflicts, note: "" };
  }

  getPrompt(promptId: number): PromptRow {
    const row = this.db.prepare("SELECT * FROM prompts WHERE id = ?").get(promptId);
    if (row === undefined) {
      throw new SpError("not_found", `prompt ${promptId} not found`);
    }
    return plain<PromptRow>(row);
  }

  listPrompts(options: {
    includeArchived?: boolean;
    onlyArchived?: boolean;
    taskKey?: string | null;
    projectKey?: string | null;
    query?: string | null;
  } = {}): PromptRow[] {
    let sql = "SELECT * FROM prompts";
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (options.onlyArchived) {
      clauses.push("status = 'archived'");
    } else if (!options.includeArchived) {
      clauses.push("status = 'active'");
    }
    if (options.taskKey) {
      clauses.push("task_key = ?");
      params.push(options.taskKey);
    }
    if (options.projectKey) {
      clauses.push("substr(task_key, 1, ?) = ?");
      params.push(options.projectKey.length + 1, options.projectKey + "#");
    }
    if (options.query) {
      clauses.push("(instr(lower(coalesce(title, '')), lower(?)) > 0 OR instr(lower(body), lower(?)) > 0 OR instr(lower(task_key), lower(?)) > 0)");
      params.push(options.query, options.query, options.query);
    }
    if (clauses.length > 0) {
      sql += " WHERE " + clauses.join(" AND ");
    }
    sql += " ORDER BY id";
    return this.db.prepare(sql).all(...params).map((r) => plain<PromptRow>(r));
  }

  /** Set a prompt's status; returns the other active prompts of the same task when reactivated. */
  setStatus(promptId: number, status: "active" | "archived"): number[] {
    const row = this.getPrompt(promptId);
    const archivedAt = status === "archived" ? nowSeconds() : null;
    this.db.prepare("UPDATE prompts SET status = ?, archived_at = ? WHERE id = ?").run(status, archivedAt, promptId);
    if (status === "active") {
      return this.activePromptsFor(row.task_key)
        .map((r) => r.id)
        .filter((id) => id !== promptId);
    }
    return [];
  }

  setReplyLanguage(promptId: number, tag: string | null): void {
    this.getPrompt(promptId);
    this.db.prepare("UPDATE prompts SET reply_language = ? WHERE id = ?").run(tag, promptId);
  }

  markLaunched(promptId: number): void {
    this.db.prepare("UPDATE prompts SET launched_at = ? WHERE id = ?").run(nowSeconds(), promptId);
  }

  setCheckout(promptId: number, checkout: string): void {
    this.getPrompt(promptId);
    this.db.prepare("UPDATE prompts SET checkout = ? WHERE id = ?").run(checkout, promptId);
  }

  /** task key -> active prompt ids, for tasks with more than one active prompt. */
  conflicts(): Record<string, number[]> {
    const rows = this.db
      .prepare(
        "SELECT task_key, group_concat(id) AS ids, count(*) AS n FROM prompts " +
          "WHERE status = 'active' GROUP BY task_key HAVING n > 1",
      )
      .all() as { task_key: string; ids: string }[];
    const out: Record<string, number[]> = {};
    for (const row of rows) {
      out[row.task_key] = String(row.ids)
        .split(",")
        .map((i) => Number(i));
    }
    return out;
  }

  // --- versions ------------------------------------------------------------

  listVersions(promptId: number): VersionRow[] {
    return this.db
      .prepare("SELECT * FROM prompt_versions WHERE prompt_id = ? ORDER BY version")
      .all(promptId)
      .map((r) => plain<VersionRow>(r));
  }

  getVersion(promptId: number, version: number): VersionRow {
    const row = this.db.prepare("SELECT * FROM prompt_versions WHERE prompt_id = ? AND version = ?").get(promptId, version);
    if (row === undefined) {
      throw new SpError("version_not_found", `prompt ${promptId} has no version ${version}`);
    }
    return plain<VersionRow>(row);
  }

  /** Save the prompt's current state as the next version; returns the version number. */
  saveVersion(prompt: PromptRow, note: string | null): number {
    const last = this.db.prepare("SELECT max(version) AS v FROM prompt_versions WHERE prompt_id = ?").get(prompt.id) as {
      v: number | null;
    };
    const version = Number(last.v ?? 0) + 1;
    this.db
      .prepare(
        `INSERT INTO prompt_versions(prompt_id, version, title, body, body_sha256, reply_language, created_at, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(prompt.id, version, prompt.title, prompt.body, prompt.body_sha256, prompt.reply_language, nowSeconds(), note);
    return version;
  }

  updatePromptContent(promptId: number, fields: { title: string | null; body: string; replyLanguage: string | null }): void {
    this.db
      .prepare("UPDATE prompts SET title = ?, body = ?, body_sha256 = ?, reply_language = ? WHERE id = ?")
      .run(fields.title, storedBody(fields.body), bodyHash(fields.body), fields.replyLanguage, promptId);
  }

  // --- project defaults ----------------------------------------------------

  listProjectDefaults(): ProjectDefaultsRow[] {
    return this.db
      .prepare("SELECT * FROM project_defaults ORDER BY project_key")
      .all()
      .map((r) => plain<ProjectDefaultsRow>(r));
  }

  getProjectDefaults(projectKey: string): ProjectDefaultsRow | null {
    const row = this.db.prepare("SELECT * FROM project_defaults WHERE project_key = ?").get(projectKey);
    return row === undefined ? null : plain<ProjectDefaultsRow>(row);
  }

  putProjectDefaults(row: Omit<ProjectDefaultsRow, "updated_at">): void {
    if (row.checkout === null && row.harness === null && row.workspace === null && row.model === null) {
      this.db.prepare("DELETE FROM project_defaults WHERE project_key = ?").run(row.project_key);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO project_defaults(project_key, checkout, harness, workspace, model, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_key) DO UPDATE SET checkout = excluded.checkout, harness = excluded.harness,
           workspace = excluded.workspace, model = excluded.model, updated_at = excluded.updated_at`,
      )
      .run(row.project_key, row.checkout, row.harness, row.workspace, row.model, nowSeconds());
  }

  // --- launches --------------------------------------------------------------

  createLaunch(fields: LaunchFields): number {
    const now = nowSeconds();
    const values: Record<string, SQLInputValue> = {};
    for (const [k, v] of Object.entries(fields)) {
      if (k === "task_keys") {
        continue;
      }
      values[k] = (v ?? null) as SQLInputValue;
    }
    if (values["state"] === undefined || values["state"] === null) {
      values["state"] = "pending";
    }
    values["task_keys"] = pyListJson(fields.task_keys ?? []);
    values["created_at"] = now;
    values["updated_at"] = now;
    const columns = Object.keys(values);
    const result = this.db
      .prepare(`INSERT INTO launches(${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
      .run(...Object.values(values));
    return Number(result.lastInsertRowid);
  }

  updateLaunch(launchId: number, fields: LaunchFields): void {
    const values: Record<string, SQLInputValue> = {};
    for (const [k, v] of Object.entries(fields)) {
      values[k] = (k === "task_keys" ? pyListJson(v as string[]) : (v ?? null)) as SQLInputValue;
    }
    values["updated_at"] = nowSeconds();
    const assignments = Object.keys(values)
      .map((k) => `${k} = ?`)
      .join(", ");
    this.db.prepare(`UPDATE launches SET ${assignments} WHERE id = ?`).run(...Object.values(values), launchId);
  }

  launches(promptId: number | null = null, limit = 50): LaunchRow[] {
    if (promptId === null) {
      return this.db
        .prepare("SELECT * FROM launches ORDER BY id DESC LIMIT ?")
        .all(limit)
        .map((r) => plain<LaunchRow>(r));
    }
    return this.db
      .prepare("SELECT * FROM launches WHERE prompt_id = ? ORDER BY id DESC LIMIT ?")
      .all(promptId, limit)
      .map((r) => plain<LaunchRow>(r));
  }
}

/** Python json.dumps(list) (", " separators, ASCII escapes) as stored by v0.1/v0.2. */
export function pyListJson(items: string[]): string {
  return (
    "[" +
    items
      .map((item) =>
        JSON.stringify(item).replace(/[\u0080-￿]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0")),
      )
      .join(", ") +
    "]"
  );
}
