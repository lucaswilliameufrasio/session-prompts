/**
 * The single typed API that the CLI, the TUI and the web app call.
 *
 * Every function returns plain JSON-serialisable data and never prints.
 * Failures are thrown as SpError ({code, message, field}); resolveLaunchPlan and
 * resolveGeneratePlan instead return {ok: false, errors} so a UI can show every
 * validation problem at once. Every function takes an optional OpContext last,
 * whose `db` overrides the database path (else $SESSION_PROMPTS_DB, else
 * $XDG_DATA_HOME/session-prompts/prompts.db).
 */

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { evaluateLedger, renderLedger } from "./acceptance.ts";
import type { CriterionResult, LedgerSummary } from "./acceptance.ts";
import { Config, configPath, dataDir, defaultDbPath, ENTRYPOINT, findGitRoot, loadConfig, TOOLKIT_ROOT, toolkitVersion } from "./config.ts";
import { SpError, ValidationFailed } from "./errors.ts";
import type { ValidationError } from "./errors.ts";
import { canonicalHarness, HARNESSES, harnessArgv, harnessCandidate, resolveHarness, validateModel } from "./harness.ts";
import type { Harness, HarnessName } from "./harness.ts";
import { Herdr, herdrBinary, resolveWorkspaceIn } from "./herdr.ts";
import type { Workspace } from "./herdr.ts";
import { parseBatch, titleFromBody } from "./importer.ts";
import type { Batch, PromptEntry } from "./importer.ts";
import { draftsFilename, generateKickoff, normalizeEndpoint, normalizeReplyLanguage, startKickoff, withReplyLine } from "./kickoff.ts";
import type { GenerateTask } from "./kickoff.ts";
import { execHere, launchInHerdr, validateCheckout } from "./launcher.ts";
import type { LaunchReport } from "./launcher.ts";
import { computeNext } from "./readiness.ts";
import type { NextReport } from "./readiness.ts";
import { fetchTask, listGithub, scanMarkdownDir, taskInfo } from "./sources.ts";
import type { TaskInfo } from "./sources.ts";
import { bodyHash, SCHEMA_VERSION, Store, storedBody } from "./store.ts";
import type { AddResult, BatchRow, LaunchRow, ProjectDefaultsRow, PromptRow, TaskRow, VersionRow } from "./store.ts";
import { normalizePriority, normalizeStatus, parseProjectKey, parseRef, projectKeyOf, TaskRef } from "./taskref.ts";
import { applyUpdate, checkUpdate } from "./update.ts";
import type { UpdateCheck, UpdateOptions, UpdateResult } from "./update.ts";
import { expandUser, isDir, pyStrip, resolvePath, which } from "./util.ts";

export type { AddResult, BatchRow, LaunchRow, ProjectDefaultsRow, PromptRow, TaskRow, VersionRow } from "./store.ts";
export type { LaunchReport } from "./launcher.ts";
export type { NextItem, NextReport } from "./readiness.ts";
export type { UpdateCheck, UpdateOptions, UpdateResult } from "./update.ts";
export type { ErrorCode, ValidationError } from "./errors.ts";
export { SpError, ValidationFailed } from "./errors.ts";

export interface OpContext {
  /** Database path override (the CLI's --db). */
  db?: string | null;
}

export function dbPathFor(ctx: OpContext = {}): string {
  return ctx.db ? resolvePath(expandUser(ctx.db)) : defaultDbPath();
}

function withStore<T>(ctx: OpContext | undefined, fn: (store: Store) => T): T {
  const store = new Store(dbPathFor(ctx));
  try {
    return fn(store);
  } finally {
    store.close();
  }
}

async function withStoreAsync<T>(ctx: OpContext | undefined, fn: (store: Store) => Promise<T>): Promise<T> {
  const store = new Store(dbPathFor(ctx));
  try {
    return await fn(store);
  } finally {
    store.close();
  }
}

// --- version and paths -------------------------------------------------------

export function version(): string {
  return toolkitVersion();
}

export interface Paths {
  toolkit: string;
  entry: string;
  database: string;
  dataDir: string;
  config: string;
  skills: string;
  bootstrap: string;
}

export function paths(ctx: OpContext = {}): Paths {
  return {
    toolkit: TOOLKIT_ROOT,
    entry: ENTRYPOINT,
    database: dbPathFor(ctx),
    dataDir: dataDir(),
    config: configPath(),
    skills: path.join(TOOLKIT_ROOT, "skills"),
    bootstrap: path.join(TOOLKIT_ROOT, "bootstrap", "manual-bootstrap-prompt.md"),
  };
}

// --- reply language ------------------------------------------------------------

export interface ReplyLanguage {
  tag: string | null;
  /** "--reply-language" | "saved prompt" | "config default" | "not set" */
  source: string;
}

/**
 * Order: explicit option; the saved prompt's metadata; [defaults] reply_language in
 * the local config; otherwise null (the kickoff says to reply in the language the
 * person writes in). The system language settings are never consulted.
 */
export function resolveReplyLanguage(explicit: string | null | undefined, prompt: PromptRow | null = null, config?: Config): ReplyLanguage {
  const tag = normalizeReplyLanguage(explicit);
  if (tag) {
    return { tag, source: "--reply-language" };
  }
  if (prompt !== null && prompt.reply_language) {
    return { tag: prompt.reply_language, source: "saved prompt" };
  }
  const cfg = config ?? loadConfig();
  const fromConfig = normalizeReplyLanguage(cfg.defaults["reply_language"]);
  if (fromConfig) {
    return { tag: fromConfig, source: "config default" };
  }
  return { tag: null, source: "not set" };
}

// --- prompts -------------------------------------------------------------------

export type PromptSummary = Omit<PromptRow, "body"> & { in_conflict: boolean };

export interface ListPromptsOptions {
  /** Case-insensitive text matched against title, body and task key. */
  query?: string | null;
  /** Project key, task reference, gh:owner/repo or md:<dir>; only that project's prompts. */
  project?: string | null;
  /** Only prompts of this task reference. */
  taskRef?: string | null;
  /** Default "active". */
  status?: "active" | "archived" | "all";
}

export function listPrompts(options: ListPromptsOptions = {}, ctx?: OpContext): PromptSummary[] {
  const taskKey = options.taskRef ? parseRef(options.taskRef).key : null;
  const projectKey = options.project ? parseProjectKey(options.project) : null;
  return withStore(ctx, (store) => {
    const status = options.status ?? "active";
    const rows = store.listPrompts({
      includeArchived: status === "all",
      onlyArchived: status === "archived",
      taskKey,
      projectKey,
      query: options.query ?? null,
    });
    const conflicting = new Set(Object.values(store.conflicts()).flat());
    return rows.map((row) => {
      const { body: _body, ...rest } = row;
      void _body;
      return { ...rest, in_conflict: conflicting.has(row.id) };
    });
  });
}

export interface PromptDetail {
  prompt: PromptRow;
  batch: BatchRow | null;
  /** Other active prompts of the same task (only when this one is active). */
  conflicts: number[];
  launches: LaunchRow[];
  replyLanguage: ReplyLanguage;
  versions: number;
  projectKey: string;
}

export function getPrompt(id: number, ctx?: OpContext): PromptDetail {
  return withStore(ctx, (store) => {
    const prompt = store.getPrompt(id);
    const batch = prompt.batch_id ? store.getBatch(prompt.batch_id) : null;
    const others = store
      .activePromptsFor(prompt.task_key)
      .map((r) => r.id)
      .filter((i) => i !== prompt.id);
    return {
      prompt,
      batch,
      conflicts: prompt.status === "active" ? others : [],
      launches: store.launches(prompt.id, 5),
      replyLanguage: resolveReplyLanguage(null, prompt),
      versions: store.listVersions(prompt.id).length,
      projectKey: projectKeyOf(prompt.task_key),
    };
  });
}

export interface ImportResult {
  /** Null when nothing new was saved (no batch recorded). */
  batchId: number | null;
  added: number;
  skipped: number;
  noteSaved: boolean;
  results: AddResult[];
}

function resolvePromptCheckout(value: string | null | undefined, ref: TaskRef, base: string, config: Config): string | null {
  if (value && pyStrip(value).toUpperCase() !== "UNRESOLVED") {
    let candidate = expandUser(value);
    if (!path.isAbsolute(candidate)) {
      candidate = path.join(base, candidate);
    }
    return resolvePath(candidate);
  }
  const mapped = config.checkoutFor(ref.instance, ref.project);
  if (mapped) {
    return mapped;
  }
  if (ref.source === "markdown") {
    return ref.project; // the repository that versions the task file
  }
  return null;
}

function saveBatch(batch: Batch, options: { sourceName: string; baseDir: string; replyLanguage?: string | null }, ctx?: OpContext): ImportResult {
  if (batch.prompts.length === 0) {
    throw new SpError("invalid_format", 'no prompts found (expected <!-- session-prompt task="..." --> blocks or JSON)');
  }
  const entries: [TaskRef, PromptEntry][] = batch.prompts.map((e) => [parseRef(e.task, options.baseDir), e]); // validate all refs first
  for (const [, e] of entries) {
    normalizeReplyLanguage(e.reply_language);
  }
  const fallbackReply = normalizeReplyLanguage(options.replyLanguage);
  const config = loadConfig();
  return withStore(ctx, (store) => {
    let batchId: number | null = null;
    if (entries.some(([ref, entry]) => !store.hasIdentical(ref.key, entry.body))) {
      batchId = store.createBatch(batch.note, options.sourceName);
    }
    const results: AddResult[] = [];
    let added = 0;
    let skipped = 0;
    for (const [ref, entry] of entries) {
      const endpoint = entry.endpoint ? normalizeEndpoint(entry.endpoint) : null;
      const reply = normalizeReplyLanguage(entry.reply_language) || fallbackReply;
      const result = store.addPrompt({
        ref,
        body: entry.body,
        title: entry.title || titleFromBody(entry.body),
        checkout: resolvePromptCheckout(entry.checkout, ref, options.baseDir, config),
        priority: normalizePriority(entry.priority ?? null),
        endpoint,
        batchId,
        replyLanguage: reply,
      });
      if (result.action === "added") {
        added += 1;
      } else {
        skipped += 1;
      }
      results.push(result);
    }
    return { batchId, added, skipped, noteSaved: Boolean(batch.note), results };
  });
}

export interface ImportBatchInput {
  /** Markdown batch (session-prompt blocks) or JSON. */
  text: string;
  format?: "auto" | "markdown" | "json";
  /** Extra note appended to the batch note. */
  note?: string | null;
  /** Reply language recorded for prompts that do not set one (metadata only). */
  replyLanguage?: string | null;
  /** Shown as the batch origin (file path or "stdin"). */
  sourceName?: string;
  /** Directory relative task files and checkouts are resolved against. */
  baseDir?: string;
}

export function importBatch(input: ImportBatchInput, ctx?: OpContext): ImportResult {
  const batch = parseBatch(input.text, input.format ?? "auto");
  if (input.note) {
    batch.note = (batch.note ? batch.note + "\n\n" : "") + input.note;
  }
  return saveBatch(batch, { sourceName: input.sourceName ?? "api", baseDir: input.baseDir ?? process.cwd(), replyLanguage: input.replyLanguage ?? null }, ctx);
}

export interface SavePromptInput {
  taskRef: string;
  body: string;
  checkout?: string | null;
  title?: string | null;
  priority?: string | number | null;
  endpoint?: string | null;
  replyLanguage?: string | null;
  note?: string | null;
  sourceName?: string;
  baseDir?: string;
}

/** Save ONE prompt body for a task (deduplicated like an import). */
export function savePrompt(input: SavePromptInput, ctx?: OpContext): ImportResult {
  if (!pyStrip(input.body)) {
    throw new SpError("invalid_input", "empty prompt body", "body");
  }
  const batch: Batch = {
    note: input.note ?? null,
    prompts: [
      {
        task: input.taskRef,
        body: input.body,
        checkout: input.checkout ?? null,
        title: input.title ?? null,
        priority: input.priority ?? null,
        endpoint: input.endpoint ?? null,
      },
    ],
  };
  return saveBatch(batch, { sourceName: input.sourceName ?? "api", baseDir: input.baseDir ?? process.cwd(), replyLanguage: input.replyLanguage ?? null }, ctx);
}

// --- edit, versions, restore ------------------------------------------------------

export interface EditInput {
  body?: string | null;
  title?: string | null;
  /** Why the prompt changed; stored with the saved earlier version. */
  note?: string | null;
}

export interface EditResult {
  promptId: number;
  changed: boolean;
  /** The version number under which the previous state was saved (null when nothing changed). */
  savedVersion: number | null;
  prompt: PromptRow;
}

function applyEdit(store: Store, id: number, next: { body: string; title: string | null; replyLanguage: string | null }, note: string | null): EditResult {
  return store.transaction(() => {
    const current = store.getPrompt(id);
    const digest = bodyHash(next.body);
    const sameBody = digest === current.body_sha256 && storedBody(next.body) === current.body;
    if (sameBody && next.title === current.title && next.replyLanguage === current.reply_language) {
      return { promptId: id, changed: false, savedVersion: null, prompt: current };
    }
    if (digest !== current.body_sha256) {
      const twin = store
        .activePromptsFor(current.task_key)
        .find((row) => row.id !== id && row.body_sha256 === digest);
      if (twin !== undefined) {
        throw new SpError(
          "duplicate_active_body",
          `prompt #${twin.id} is active for ${current.task_key} with this exact text; nothing was changed. ` +
            `Keep one of them and archive the other with \`session-prompts archive <id>\`.`,
          "body",
        );
      }
    }
    const savedVersion = store.saveVersion(current, note);
    store.updatePromptContent(id, { title: next.title, body: next.body, replyLanguage: next.replyLanguage });
    return { promptId: id, changed: true, savedVersion, prompt: store.getPrompt(id) };
  });
}

/**
 * Change a prompt's body and/or title. The previous state is saved as a new
 * version first. Editing to the exact text of another ACTIVE prompt of the same
 * task is refused with code "duplicate_active_body" (never merged silently).
 */
export function editPrompt(id: number, input: EditInput, ctx?: OpContext): EditResult {
  if (input.body !== undefined && input.body !== null && !pyStrip(input.body)) {
    throw new SpError("invalid_input", "empty prompt body", "body");
  }
  return withStore(ctx, (store) => {
    const current = store.getPrompt(id);
    const body = input.body ?? current.body;
    const title = input.title === undefined || input.title === null ? current.title : pyStrip(input.title) || null;
    return applyEdit(store, id, { body, title, replyLanguage: current.reply_language }, input.note ?? null);
  });
}

export interface VersionList {
  promptId: number;
  current: { title: string | null; body: string; body_sha256: string; reply_language: string | null };
  versions: VersionRow[];
}

export function listVersions(id: number, ctx?: OpContext): VersionList {
  return withStore(ctx, (store) => {
    const prompt = store.getPrompt(id);
    return {
      promptId: id,
      current: { title: prompt.title, body: prompt.body, body_sha256: prompt.body_sha256, reply_language: prompt.reply_language },
      versions: store.listVersions(id),
    };
  });
}

/** Make an earlier version current again; the state it replaces is itself saved as a new version. */
export function restoreVersion(id: number, versionNumber: number, options: { note?: string | null } = {}, ctx?: OpContext): EditResult {
  return withStore(ctx, (store) => {
    const old = store.getVersion(id, versionNumber);
    return applyEdit(
      store,
      id,
      { body: old.body, title: old.title, replyLanguage: old.reply_language },
      options.note ?? `before restoring version ${versionNumber}`,
    );
  });
}

// --- archive, conflicts, metadata --------------------------------------------------

export interface StatusChange {
  promptId: number;
  taskKey: string;
  status: "active" | "archived";
  /** Other active prompts of the same task after reactivation. */
  conflicts: number[];
}

function setStatuses(ids: number[], status: "active" | "archived", ctx?: OpContext): StatusChange[] {
  return withStore(ctx, (store) =>
    ids.map((id) => {
      const others = store.setStatus(id, status);
      return { promptId: id, taskKey: store.getPrompt(id).task_key, status, conflicts: others };
    }),
  );
}

/** Archive prompts (never touches the tracker). */
export function archive(ids: number[], ctx?: OpContext): StatusChange[] {
  return setStatuses(ids, "archived", ctx);
}

export function unarchive(ids: number[], ctx?: OpContext): StatusChange[] {
  return setStatuses(ids, "active", ctx);
}

export interface ConflictGroup {
  taskKey: string;
  prompts: { id: number; title: string | null; created_at: number; launched_at: number | null; body_sha256: string }[];
}

/** Tasks with more than one active prompt. Resolved only by archiving the prompt not kept. */
export function conflicts(ctx?: OpContext): ConflictGroup[] {
  return withStore(ctx, (store) =>
    Object.entries(store.conflicts())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([taskKey, ids]) => ({
        taskKey,
        prompts: ids.map((id) => {
          const p = store.getPrompt(id);
          return { id, title: p.title, created_at: p.created_at, launched_at: p.launched_at, body_sha256: p.body_sha256 };
        }),
      })),
  );
}

export function setCheckout(id: number, checkout: string, ctx?: OpContext): { promptId: number; checkout: string } {
  const resolved = validateCheckout(checkout);
  withStore(ctx, (store) => store.setCheckout(id, resolved));
  return { promptId: id, checkout: resolved };
}

export function setReplyLanguage(id: number, tag: string | null, ctx?: OpContext): { promptId: number; replyLanguage: string | null } {
  const value = tag === null || ["none", "unset", "-"].includes(tag.toLowerCase()) ? null : normalizeReplyLanguage(tag);
  withStore(ctx, (store) => store.setReplyLanguage(id, value));
  return { promptId: id, replyLanguage: value };
}

// --- tasks: next, sync, record, projects -------------------------------------------

export function nextWork(ctx?: OpContext): NextReport {
  return withStore(ctx, (store) => computeNext(store));
}

export interface CachedTask {
  key: string;
  status: string;
  priority: number | null;
  title: string | null;
}

/** Read task status from sources into the local cache (read-only on the sources). */
export function syncTasks(targets: string[], ctx?: OpContext): CachedTask[] {
  const config = loadConfig();
  return withStore(ctx, (store) => {
    const cached: CachedTask[] = [];
    for (const target of targets) {
      let infos: TaskInfo[];
      const dir = expandUser(target.startsWith("md:") ? target.slice(3) : target);
      if (isDir(dir)) {
        infos = scanMarkdownDir(dir);
      } else if ((target.startsWith("gh:") || target.startsWith("github:")) && !target.includes("#")) {
        const spec = target.slice(target.indexOf(":") + 1);
        const parts = spec.split("/");
        const [instance, project] = parts.length === 2 ? ["github.com", spec] : [parts[0] as string, parts.slice(1).join("/")];
        infos = listGithub(instance, project);
      } else {
        infos = [fetchTask(parseRef(target), config)];
      }
      for (const info of infos) {
        const mapped = config.checkoutFor(info.ref.instance, info.ref.project);
        if (mapped) {
          info.checkout = mapped;
        }
        store.upsertTask(info);
        cached.push({ key: info.ref.key, status: info.status, priority: info.priority, title: info.title });
      }
    }
    return cached;
  });
}

export interface RecordInput {
  title?: string | null;
  status?: string | null;
  priority?: string | null;
  dependsOn?: string[];
  /** Brief text (scope, acceptance criteria) as supplied. */
  brief?: string | null;
  url?: string | null;
  checkout?: string | null;
}

/** Manual path for trackers without an integration (not verified against a tracker). */
export function recordTask(refText: string, input: RecordInput, ctx?: OpContext): CachedTask {
  const ref = parseRef(refText);
  const checkout = input.checkout ? validateCheckout(input.checkout) : null;
  return withStore(ctx, (store) => {
    const existing = store.getTask(ref.key);
    const depends = (input.dependsOn ?? []).map((d) => (d.includes(":") || d.includes("/") ? parseRef(d).key : ref.sameProject(d).key));
    const info = taskInfo(ref, {
      title: input.title || (existing ? existing.title : null),
      status: input.status ? normalizeStatus(input.status) : existing ? existing.status : "unknown",
      priority: input.priority ? normalizePriority(input.priority) : existing ? existing.priority : null,
      dependsOn: depends.length > 0 ? depends : existing ? (JSON.parse(existing.depends_on) as string[]) : [],
      url: input.url || (existing ? existing.url : ref.url),
      checkout,
      origin: "manual",
    });
    store.upsertTask(info, input.brief ?? null);
    return { key: ref.key, status: info.status, priority: info.priority, title: info.title };
  });
}

export interface ProjectSummary {
  projectKey: string;
  activePrompts: number;
  archivedPrompts: number;
  cachedTasks: number;
  defaults: ProjectDefaultsRow | null;
}

export function listProjects(ctx?: OpContext): ProjectSummary[] {
  return withStore(ctx, (store) => {
    const map = new Map<string, ProjectSummary>();
    const entry = (key: string): ProjectSummary => {
      let item = map.get(key);
      if (item === undefined) {
        item = { projectKey: key, activePrompts: 0, archivedPrompts: 0, cachedTasks: 0, defaults: null };
        map.set(key, item);
      }
      return item;
    };
    for (const p of store.listPrompts({ includeArchived: true })) {
      const item = entry(projectKeyOf(p.task_key));
      if (p.status === "active") {
        item.activePrompts += 1;
      } else {
        item.archivedPrompts += 1;
      }
    }
    for (const t of store.allTasks()) {
      entry(projectKeyOf(t.key)).cachedTasks += 1;
    }
    for (const d of store.listProjectDefaults()) {
      entry(d.project_key).defaults = d;
    }
    return [...map.values()].sort((a, b) => (a.projectKey < b.projectKey ? -1 : a.projectKey > b.projectKey ? 1 : 0));
  });
}

export function listTasks(ctx?: OpContext): TaskRow[] {
  return withStore(ctx, (store) => store.allTasks());
}

// --- project defaults -------------------------------------------------------------

export type DefaultsField = "checkout" | "harness" | "workspace" | "model";

export function resolveProjectKey(keyOrRef: string): string {
  return parseProjectKey(keyOrRef);
}

/** All saved project defaults, or the one for a project key / task reference (null when none). */
export function getDefaults(ctx?: OpContext): ProjectDefaultsRow[];
export function getDefaults(keyOrRef: string, ctx?: OpContext): ProjectDefaultsRow | null;
export function getDefaults(a?: string | OpContext, b?: OpContext): ProjectDefaultsRow[] | ProjectDefaultsRow | null {
  if (typeof a === "string") {
    const key = parseProjectKey(a);
    return withStore(b, (store) => store.getProjectDefaults(key));
  }
  return withStore(a, (store) => store.listProjectDefaults());
}

export interface SetDefaultsInput {
  checkout?: string | null;
  harness?: string | null;
  workspace?: string | null;
  /** Saved together with the project's harness; it only applies when that harness is the one launched. */
  model?: string | null;
}

export interface SetDefaultsResult {
  defaults: ProjectDefaultsRow | null;
  warnings: string[];
}

/**
 * Save per-project defaults (in the database, never in tracked files). The
 * checkout must exist, the harness must be supported, and the workspace must
 * resolve to exactly one Herdr workspace when Herdr is reachable.
 */
export async function setDefaults(keyOrRef: string, input: SetDefaultsInput, ctx?: OpContext): Promise<SetDefaultsResult> {
  const key = parseProjectKey(keyOrRef);
  const warnings: string[] = [];
  const checkout = input.checkout ? validateCheckout(input.checkout) : undefined;
  let harness: string | undefined;
  if (input.harness) {
    const canonical = canonicalHarness(input.harness);
    if (canonical === null) {
      throw new SpError(
        "harness_unsupported",
        `unsupported harness '${input.harness}'; supported: ${Object.keys(HARNESSES).sort().join(", ")}`,
        "harness",
      );
    }
    harness = canonical;
  }
  let workspace: string | undefined;
  if (input.workspace) {
    workspace = input.workspace;
    try {
      const spaces = await new Herdr().workspaces();
      resolveWorkspaceIn(spaces, workspace);
    } catch (error) {
      if (error instanceof SpError && (error.code === "workspace_not_found" || error.code === "workspace_ambiguous")) {
        throw error;
      }
      warnings.push(`workspace ${workspace} was saved without checking it: ${(error as Error).message}`);
    }
  }
  return withStore(ctx, (store) => {
    const existing = store.getProjectDefaults(key);
    const nextHarness = harness ?? existing?.harness ?? null;
    let model: string | null = existing?.model ?? null;
    if (input.model) {
      if (nextHarness === null) {
        throw new SpError("model_invalid", "a default model needs a default harness: pass --harness too (a model id belongs to one harness)", "model");
      }
      model = validateModel(nextHarness as HarnessName, input.model);
    } else if (model !== null && harness !== undefined && harness !== existing?.harness) {
      // The saved model belonged to the previous harness; do not carry it over silently.
      model = null;
      warnings.push(`the saved default model was cleared because the default harness changed to ${harness}`);
    }
    store.putProjectDefaults({
      project_key: key,
      checkout: checkout ?? existing?.checkout ?? null,
      harness: nextHarness,
      workspace: workspace ?? existing?.workspace ?? null,
      model,
    });
    return { defaults: store.getProjectDefaults(key), warnings };
  });
}

/** Remove some fields (or, without fields, all) of a project's defaults. */
export function unsetDefaults(keyOrRef: string, fields?: DefaultsField[] | null, ctx?: OpContext): ProjectDefaultsRow | null {
  const key = parseProjectKey(keyOrRef);
  return withStore(ctx, (store) => {
    const existing = store.getProjectDefaults(key);
    if (existing === null) {
      throw new SpError("not_found", `no defaults saved for ${key}`);
    }
    const drop = new Set<DefaultsField>(fields && fields.length > 0 ? fields : ["checkout", "harness", "workspace", "model"]);
    store.putProjectDefaults({
      project_key: key,
      checkout: drop.has("checkout") ? null : existing.checkout,
      harness: drop.has("harness") ? null : existing.harness,
      workspace: drop.has("workspace") ? null : existing.workspace,
      // A model without its harness means nothing, so dropping the harness drops the model.
      model: drop.has("model") || drop.has("harness") ? null : existing.model,
    });
    return store.getProjectDefaults(key);
  });
}

// --- launch plans --------------------------------------------------------------------

/** Where a resolved value came from. */
export type ValueSource = "option" | "prompt" | "project_default" | "config" | "task" | "drafts_dir" | "none";

export interface LaunchPlan {
  mode: "launch" | "start" | "generate" | "exec";
  promptId: number | null;
  taskKeys: string[];
  projectKey: string | null;
  /** Tab label, e.g. "repo#12 · Fix login". */
  title: string;
  checkout: string;
  checkoutSource: ValueSource;
  harness: Harness;
  harnessSource: ValueSource;
  /** The model passed to the harness, or null for the harness's own default. */
  model: string | null;
  modelSource: ValueSource;
  /** Null for exec plans (no Herdr). */
  workspace: { id: string; label: string; focused: boolean } | null;
  workspaceSource: ValueSource;
  replyLanguage: ReplyLanguage;
  endpoint: string | null;
  /** The exact text the session receives. */
  prompt: string;
  /** The exact argv the harness is started with. */
  argv: string[];
}

export type PlanResult = { ok: true; plan: LaunchPlan } | { ok: false; errors: ValidationError[] };

export interface LaunchPlanInput {
  /** A saved prompt (launch / exec) ... */
  promptId?: number | null;
  /** ... or a task reference (start, no saved prompt). */
  taskRef?: string | null;
  harness?: string | null;
  /** Model id for the harness (`--model`); default: the project's saved model for that harness. */
  model?: string | null;
  workspace?: string | null;
  checkout?: string | null;
  endpoint?: string | null;
  replyLanguage?: string | null;
  /** start: tab title (default: the cached task title). */
  title?: string | null;
  /** start: supplied brief text (default: the cached brief). */
  brief?: string | null;
  /** start: authorize tracker status updates for reached milestones. */
  trackerUpdates?: boolean;
  /** Plan for running in the current terminal (no workspace needed). */
  forExec?: boolean;
}

function errorOf(error: unknown): ValidationError {
  if (error instanceof SpError) {
    return error.toJSON();
  }
  return { code: "invalid_input", message: (error as Error).message };
}

function label(taskKey: string, title: string | null): string {
  let short: string;
  try {
    short = parseRef(taskKey).short;
  } catch {
    short = taskKey;
  }
  return title ? `${short} · ${title}` : short;
}

interface Picked<T> {
  value: T | null;
  source: ValueSource;
}

function pick<T>(...candidates: [T | null | undefined, ValueSource][]): Picked<T> {
  for (const [value, source] of candidates) {
    if (value !== undefined && value !== null && value !== "") {
      return { value, source };
    }
  }
  return { value: null, source: "none" };
}

function harnessFrom(picked: Picked<string>, config: Config, projectKey: string | null, errors: ValidationError[]): Harness | null {
  try {
    return resolveHarness(picked.value, config);
  } catch (error) {
    const err = errorOf(error);
    if (picked.source === "project_default" && projectKey) {
      err.message = `project default harness for ${projectKey}: ${err.message}`;
    }
    errors.push(err);
    return null;
  }
}

/**
 * The model for a resolved harness: an explicit one is validated against the harness
 * (refused when it has no model flag); the project's saved model only applies when it was
 * saved for this very harness, so overriding --harness never sends one harness's id to another.
 */
function modelFrom(
  explicit: string | null | undefined,
  saved: ProjectDefaultsRow | null,
  harness: Harness | null,
  errors: ValidationError[],
): Picked<string> {
  if (harness === null) {
    return { value: null, source: "none" };
  }
  try {
    if (explicit) {
      return { value: validateModel(harness.name, explicit), source: "option" };
    }
    if (saved?.model && saved.harness === harness.name) {
      return { value: validateModel(harness.name, saved.model), source: "project_default" };
    }
  } catch (error) {
    errors.push(errorOf(error));
  }
  return { value: null, source: "none" };
}

async function workspaceFrom(picked: Picked<string>, projectKey: string | null, errors: ValidationError[]): Promise<Workspace | null> {
  try {
    const spaces = await new Herdr().workspaces();
    return resolveWorkspaceIn(spaces, picked.value ?? "");
  } catch (error) {
    const err = errorOf(error);
    if (picked.source === "project_default" && projectKey && (err.code === "workspace_not_found" || err.code === "workspace_ambiguous")) {
      err.message =
        `the saved default workspace ${JSON.stringify(picked.value)} for ${projectKey} no longer resolves to one Herdr workspace: ${err.message}. ` +
        `Update it with \`session-prompts defaults set ${projectKey} --workspace <id>\` or pass --workspace.`;
    }
    errors.push(err);
    return null;
  }
}

function configCheckoutFor(taskKey: string, config: Config): string | null {
  try {
    const ref = parseRef(taskKey);
    return config.checkoutFor(ref.instance, ref.project);
  } catch {
    return null;
  }
}

/**
 * Resolve everything a launch needs without creating anything: task, checkout,
 * harness binary, workspace (id + label), reply language and the exact prompt
 * text and argv. Resolution order for each setting: explicit option > the saved
 * prompt's own value > the project's saved defaults > config ([checkouts] /
 * [defaults]). Herdr is only asked about workspaces once the other inputs are valid.
 */
export async function resolveLaunchPlan(input: LaunchPlanInput, ctx?: OpContext): Promise<PlanResult> {
  const errors: ValidationError[] = [];
  let config: Config;
  try {
    config = loadConfig();
  } catch (error) {
    return { ok: false, errors: [errorOf(error)] };
  }
  let store: Store;
  try {
    store = new Store(dbPathFor(ctx));
  } catch (error) {
    return { ok: false, errors: [errorOf(error)] };
  }
  try {
    let prompt: PromptRow | null = null;
    let ref: TaskRef | null = null;
    let taskKey: string;
    if (input.promptId !== undefined && input.promptId !== null) {
      try {
        prompt = store.getPrompt(input.promptId);
      } catch (error) {
        return { ok: false, errors: [errorOf(error)] };
      }
      taskKey = prompt.task_key;
    } else if (input.taskRef) {
      try {
        ref = parseRef(input.taskRef);
      } catch (error) {
        return { ok: false, errors: [errorOf(error)] };
      }
      taskKey = ref.key;
    } else {
      return { ok: false, errors: [{ code: "invalid_input", message: "a promptId or a taskRef is required" }] };
    }
    const projectKey = projectKeyOf(taskKey);
    const saved = store.getProjectDefaults(projectKey);

    const harnessPick = pick<string>([input.harness, "option"], [saved?.harness, "project_default"], [config.defaults["harness"], "config"]);
    const harness = harnessFrom(harnessPick, config, projectKey, errors);
    const modelPick = modelFrom(input.model, saved, harness, errors);

    const workspacePick = pick<string>([input.workspace, "option"], [saved?.workspace, "project_default"], [config.defaults["workspace"], "config"]);
    if (!input.forExec && workspacePick.value === null) {
      errors.push({ code: "workspace_required", message: "--workspace <id-or-label> is required", field: "workspace" });
    }

    if (prompt !== null && prompt.status !== "active" && !input.forExec) {
      errors.push({ code: "prompt_archived", message: `prompt #${prompt.id} is archived; unarchive it first` });
    }

    const checkoutPick = pick<string>(
      [input.checkout, "option"],
      [prompt?.checkout, "prompt"],
      [saved?.checkout, "project_default"],
      [configCheckoutFor(taskKey, config), "config"],
    );
    let checkout: string | null = null;
    if (checkoutPick.value === null) {
      if (prompt !== null) {
        errors.push({
          code: "checkout_missing",
          message: input.forExec
            ? `prompt #${prompt.id} has no recorded checkout; set one with set-checkout`
            : `prompt #${prompt.id} has no recorded checkout; set one with \`session-prompts set-checkout ${prompt.id} <path>\``,
          field: "checkout",
        });
      } else {
        errors.push({ code: "checkout_missing", message: "no checkout: pass --cwd <checkout> (it is never guessed)", field: "checkout" });
      }
    } else {
      try {
        checkout = validateCheckout(checkoutPick.value);
      } catch (error) {
        const err = errorOf(error);
        if (checkoutPick.source === "project_default") {
          err.message = `project default checkout for ${projectKey}: ${err.message}`;
        }
        errors.push(err);
      }
    }

    let reply: ReplyLanguage = { tag: null, source: "not set" };
    try {
      reply = resolveReplyLanguage(input.replyLanguage, prompt, config);
    } catch (error) {
      errors.push(errorOf(error));
    }

    let endpoint: string | null = null;
    let text = "";
    let title = "";
    try {
      if (prompt !== null) {
        endpoint = prompt.endpoint;
        title = label(prompt.task_key, prompt.title);
        text = withReplyLine(prompt.body, reply.tag);
      } else if (ref !== null) {
        endpoint = normalizeEndpoint(input.endpoint ?? "local");
        const cached = store.getTask(ref.key);
        const taskTitle = input.title || (cached ? cached.title : null);
        const brief = input.brief ?? (cached ? cached.brief : null);
        title = label(ref.key, taskTitle);
        if (checkout !== null) {
          text = startKickoff({ ref, title: taskTitle, checkout, endpoint, trackerUpdates: Boolean(input.trackerUpdates), brief, replyLanguage: reply.tag });
        }
      }
    } catch (error) {
      errors.push(errorOf(error));
    }

    if (errors.length > 0 || harness === null || checkout === null) {
      return { ok: false, errors };
    }
    let workspace: Workspace | null = null;
    if (!input.forExec) {
      workspace = await workspaceFrom(workspacePick, projectKey, errors);
      if (workspace === null) {
        return { ok: false, errors };
      }
    }
    return {
      ok: true,
      plan: {
        mode: input.forExec ? "exec" : prompt !== null ? "launch" : "start",
        promptId: prompt?.id ?? null,
        taskKeys: [taskKey],
        projectKey,
        title,
        checkout,
        checkoutSource: checkoutPick.source,
        harness,
        harnessSource: harnessPick.source,
        model: modelPick.value,
        modelSource: modelPick.source,
        workspace: workspace ? { id: workspace.workspaceId, label: workspace.label, focused: workspace.focused } : null,
        workspaceSource: input.forExec ? "none" : workspacePick.source,
        replyLanguage: reply,
        endpoint,
        prompt: text,
        argv: harnessArgv(harness, text, checkout, title, modelPick.value),
      },
    };
  } finally {
    store.close();
  }
}

export interface GeneratePlanInput {
  taskRefs: string[];
  harness?: string | null;
  model?: string | null;
  workspace?: string | null;
  /** Directory for the drafting session (default: the one shared checkout, else the drafts dir). */
  cwd?: string | null;
  endpoint?: string | null;
  replyLanguage?: string | null;
}

/** Plan a session that drafts prompts for review (it never saves or delivers). */
export async function resolveGeneratePlan(input: GeneratePlanInput, ctx?: OpContext): Promise<PlanResult> {
  const errors: ValidationError[] = [];
  let config: Config;
  let store: Store;
  try {
    config = loadConfig();
    store = new Store(dbPathFor(ctx));
  } catch (error) {
    return { ok: false, errors: [errorOf(error)] };
  }
  try {
    let refs: TaskRef[];
    try {
      refs = input.taskRefs.map((r) => parseRef(r));
    } catch (error) {
      return { ok: false, errors: [errorOf(error)] };
    }
    if (refs.length === 0) {
      return { ok: false, errors: [{ code: "invalid_input", message: "at least one task reference is required" }] };
    }
    const projects = [...new Set(refs.map((r) => r.projectKey))];
    const projectKey = projects.length === 1 ? (projects[0] as string) : null;
    const saved = projectKey ? store.getProjectDefaults(projectKey) : null;
    const harnessPick = pick<string>([input.harness, "option"], [saved?.harness, "project_default"], [config.defaults["harness"], "config"]);
    const harness = harnessFrom(harnessPick, config, projectKey, errors);
    const modelPick = modelFrom(input.model, saved, harness, errors);
    const workspacePick = pick<string>([input.workspace, "option"], [saved?.workspace, "project_default"], [config.defaults["workspace"], "config"]);
    if (workspacePick.value === null) {
      errors.push({ code: "workspace_required", message: "--workspace <id-or-label> is required", field: "workspace" });
    }
    const tasks: GenerateTask[] = refs.map((ref) => {
      const cached = store.getTask(ref.key);
      let checkout =
        store.getProjectDefaults(ref.projectKey)?.checkout ||
        config.checkoutFor(ref.instance, ref.project) ||
        (cached ? cached.checkout : null);
      if (!checkout && ref.source === "markdown") {
        checkout = ref.project;
      }
      return { ref, checkout: checkout || null, brief: cached ? cached.brief : null };
    });
    const draftsDir = path.join(path.dirname(store.path), "drafts");
    fs.mkdirSync(draftsDir, { recursive: true, mode: 0o700 });
    let cwd: string | null = null;
    let cwdSource: ValueSource = "option";
    if (input.cwd) {
      try {
        cwd = validateCheckout(input.cwd);
      } catch (error) {
        errors.push(errorOf(error));
      }
    } else {
      const resolved = new Set(tasks.filter((t) => t.checkout).map((t) => t.checkout as string));
      if (resolved.size === 1 && tasks.every((t) => t.checkout)) {
        cwd = [...resolved][0] as string;
        cwdSource = "task";
      } else {
        cwd = draftsDir;
        cwdSource = "drafts_dir";
      }
    }
    let reply: ReplyLanguage = { tag: null, source: "not set" };
    let text = "";
    let endpoint: string | null = null;
    try {
      reply = resolveReplyLanguage(input.replyLanguage, null, config);
      endpoint = normalizeEndpoint(input.endpoint ?? "local");
      text = generateKickoff({ tasks, endpoint, draftsFile: path.join(draftsDir, draftsFilename()), replyLanguage: reply.tag });
    } catch (error) {
      errors.push(errorOf(error));
    }
    if (errors.length > 0 || harness === null || cwd === null) {
      return { ok: false, errors };
    }
    const workspace = await workspaceFrom(workspacePick, projectKey, errors);
    if (workspace === null) {
      return { ok: false, errors };
    }
    const title = "draft · " + refs.map((r) => r.short).join(", ");
    return {
      ok: true,
      plan: {
        mode: "generate",
        promptId: null,
        taskKeys: refs.map((r) => r.key),
        projectKey,
        title,
        checkout: cwd,
        checkoutSource: cwdSource,
        harness,
        harnessSource: harnessPick.source,
        model: modelPick.value,
        modelSource: modelPick.source,
        workspace: { id: workspace.workspaceId, label: workspace.label, focused: workspace.focused },
        workspaceSource: workspacePick.source,
        replyLanguage: reply,
        endpoint,
        prompt: text,
        argv: harnessArgv(harness, text, cwd, title, modelPick.value),
      },
    };
  } finally {
    store.close();
  }
}

export interface LaunchOptions {
  /** Seconds to wait for confirmed startup (default 20). */
  confirmTimeout?: number;
  /** Focus the new tab (default: do not steal focus). */
  focus?: boolean;
}

/**
 * Open the planned session in a fresh Herdr tab and report the three states
 * (tab created, command submitted, startup confirmed/uncertain/failed). After a
 * failure the existing tab is reported; a second tab is never created.
 */
export async function launch(plan: LaunchPlan, options: LaunchOptions = {}, ctx?: OpContext): Promise<LaunchReport> {
  if (plan.workspace === null) {
    throw new SpError("workspace_required", "this plan has no Herdr workspace (exec plans run in the terminal)", "workspace");
  }
  const harness = resolveHarness(plan.harness.name, loadConfig());
  const workspace: Workspace = { workspaceId: plan.workspace.id, label: plan.workspace.label, focused: plan.workspace.focused };
  return withStoreAsync(ctx, (store) =>
    launchInHerdr({
      store,
      herdr: new Herdr(),
      harness,
      model: plan.model,
      workspace,
      checkout: plan.checkout,
      title: plan.title,
      prompt: plan.prompt,
      mode: plan.mode,
      promptId: plan.promptId,
      taskKeys: plan.taskKeys,
      confirmTimeout: options.confirmTimeout ?? 20,
      focus: options.focus ?? false,
    }),
  );
}

/** Resolve and launch a drafting session; returns the plan errors or the launch report. */
export async function startGenerate(
  input: GeneratePlanInput,
  options: LaunchOptions = {},
  ctx?: OpContext,
): Promise<{ ok: true; plan: LaunchPlan; report: LaunchReport } | { ok: false; errors: ValidationError[] }> {
  const result = await resolveGeneratePlan(input, ctx);
  if (!result.ok) {
    return result;
  }
  return { ok: true, plan: result.plan, report: await launch(result.plan, options, ctx) };
}

/** Run an exec plan in the current terminal (stdio inherited); returns the harness exit code. */
export function execInTerminal(plan: LaunchPlan, ctx?: OpContext): number {
  const harness = resolveHarness(plan.harness.name, loadConfig());
  return withStore(ctx, (store) =>
    execHere({ store, harness, model: plan.model, checkout: plan.checkout, title: plan.title, prompt: plan.prompt, promptId: plan.promptId, taskKeys: plan.taskKeys }),
  );
}

export function listLaunches(options: { promptId?: number | null; limit?: number } = {}, ctx?: OpContext): LaunchRow[] {
  return withStore(ctx, (store) => store.launches(options.promptId ?? null, options.limit ?? 20));
}

// --- evidence ---------------------------------------------------------------------------

export function verifyReport(ledger: Record<string, unknown>): { results: CriterionResult[]; summary: LedgerSummary; text: string } {
  const { results, summary } = evaluateLedger(ledger);
  return { results, summary, text: renderLedger(ledger) };
}

// --- doctor ------------------------------------------------------------------------------

export interface DoctorReport {
  ok: boolean;
  version: string;
  toolkit: string;
  node: { version: string; path: string };
  database: {
    path: string;
    exists: boolean;
    readable: boolean;
    schemaVersion: string | null;
    expectedSchemaVersion: string;
    counts: Record<string, number> | null;
    error: string | null;
  };
  config: { path: string; present: boolean; ok: boolean; error: string | null };
  harnesses: { name: string; candidate: string; override: boolean; path: string | null }[];
  herdr: { binary: string; path: string | null; reachable: boolean; workspaces: { id: string; label: string; focused: boolean }[]; error: string | null };
  gh: { path: string | null };
  projectDefaults: {
    projectKey: string;
    checkout: string | null;
    checkoutOk: boolean | null;
    harness: string | null;
    harnessOk: boolean | null;
    workspace: string | null;
    workspaceOk: boolean | null;
    problems: string[];
  }[];
  problems: string[];
}

function inspectDatabase(dbPath: string): { report: DoctorReport["database"]; defaults: ProjectDefaultsRow[] } {
  const report: DoctorReport["database"] = {
    path: dbPath,
    exists: fs.existsSync(dbPath),
    readable: false,
    schemaVersion: null,
    expectedSchemaVersion: SCHEMA_VERSION,
    counts: null,
    error: null,
  };
  let ancestor = path.dirname(dbPath);
  while (!fs.existsSync(ancestor)) {
    ancestor = path.dirname(ancestor);
  }
  if (findGitRoot(ancestor) !== null) {
    report.error = `refusing to keep the prompt database inside a Git work tree: ${dbPath}`;
    return { report, defaults: [] };
  }
  if (!report.exists) {
    return { report, defaults: [] };
  }
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name));
    const counts: Record<string, number> = {};
    for (const table of ["prompts", "tasks", "batches", "launches", "prompt_versions", "project_defaults"]) {
      if (tables.has(table)) {
        counts[table] = Number((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n);
      }
    }
    if (tables.has("prompts")) {
      counts["active_prompts"] = Number((db.prepare("SELECT count(*) AS n FROM prompts WHERE status = 'active'").get() as { n: number }).n);
    }
    report.counts = counts;
    if (tables.has("meta")) {
      const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined;
      report.schemaVersion = row?.value ?? null;
    }
    report.readable = true;
    const defaults = tables.has("project_defaults")
      ? (db.prepare("SELECT * FROM project_defaults ORDER BY project_key").all() as unknown as ProjectDefaultsRow[]).map((r) => ({ ...r }))
      : [];
    return { report, defaults };
  } catch (error) {
    report.error = (error as Error).message;
    return { report, defaults: [] };
  } finally {
    db?.close();
  }
}

/**
 * Check local prerequisites. Read-only: never creates or migrates the database,
 * never changes settings, never opens a session and never prints secrets.
 */
export async function doctor(ctx?: OpContext): Promise<DoctorReport> {
  const problems: string[] = [];
  const { report: database, defaults } = inspectDatabase(dbPathFor(ctx));
  if (database.error) {
    problems.push(`database: ${database.error}`);
  }
  let config: Config | null = null;
  const configReport: DoctorReport["config"] = { path: configPath(), present: fs.existsSync(configPath()), ok: true, error: null };
  try {
    config = loadConfig();
  } catch (error) {
    configReport.ok = false;
    configReport.error = (error as Error).message;
    problems.push(`config: ${configReport.error}`);
  }
  const cfg = config ?? new Config(configPath());
  const harnesses = (Object.keys(HARNESSES) as HarnessName[]).map((name) => {
    const candidate = harnessCandidate(name, cfg);
    return { name, candidate, override: candidate !== HARNESSES[name], path: which(candidate) };
  });
  const herdrBin = herdrBinary();
  const herdr: DoctorReport["herdr"] = { binary: herdrBin, path: which(herdrBin), reachable: false, workspaces: [], error: null };
  let spaces: Workspace[] | null = null;
  if (herdr.path === null) {
    herdr.error = `herdr not found (${herdrBin})`;
  } else {
    try {
      spaces = await new Herdr(herdrBin).workspaces();
      herdr.reachable = true;
      herdr.workspaces = spaces.map((s) => ({ id: s.workspaceId, label: s.label, focused: s.focused }));
    } catch (error) {
      herdr.error = (error as Error).message;
    }
  }
  const projectDefaults: DoctorReport["projectDefaults"] = defaults.map((d) => {
    const own: string[] = [];
    let checkoutOk: boolean | null = null;
    if (d.checkout) {
      checkoutOk = isDir(d.checkout);
      if (!checkoutOk) {
        own.push(`checkout ${d.checkout} is missing`);
      }
    }
    let harnessOk: boolean | null = null;
    if (d.harness) {
      const canonical = canonicalHarness(d.harness);
      harnessOk = canonical !== null && which(harnessCandidate(canonical, cfg)) !== null;
      if (!harnessOk) {
        own.push(`harness ${d.harness} is not available`);
      }
    }
    let workspaceOk: boolean | null = null;
    if (d.workspace && spaces !== null) {
      try {
        resolveWorkspaceIn(spaces, d.workspace);
        workspaceOk = true;
      } catch (error) {
        workspaceOk = false;
        own.push(`workspace no longer resolves: ${(error as Error).message}`);
      }
    }
    for (const p of own) {
      problems.push(`defaults ${d.project_key}: ${p}`);
    }
    return { projectKey: d.project_key, checkout: d.checkout, checkoutOk, harness: d.harness, harnessOk, workspace: d.workspace, workspaceOk, problems: own };
  });
  return {
    ok: problems.length === 0,
    version: toolkitVersion(),
    toolkit: TOOLKIT_ROOT,
    node: { version: process.version, path: process.execPath },
    database,
    config: configReport,
    harnesses,
    herdr,
    gh: { path: which(process.env["SESSION_PROMPTS_GH"] || "gh") },
    projectDefaults,
    problems,
  };
}

// --- update --------------------------------------------------------------------------------

/** Report the newest (or requested) release against the running version; changes nothing. */
export function checkForUpdate(options: UpdateOptions = {}): Promise<UpdateCheck> {
  return checkUpdate(options);
}

/** Download and run the release installer when it is newer. Refused from a Git checkout. */
export function update(options: UpdateOptions & { stdio?: "inherit" | "pipe" } = {}): Promise<UpdateResult> {
  return applyUpdate(options);
}

export function assertValid(result: PlanResult): LaunchPlan {
  if (!result.ok) {
    throw new ValidationFailed(result.errors);
  }
  return result.plan;
}

/** Herdr workspaces for pickers. `error` is set (and the list empty) when Herdr is unavailable. */
export async function listWorkspaces(): Promise<{ workspaces: Workspace[]; error: string | null }> {
  try {
    return { workspaces: await new Herdr().workspaces(), error: null };
  } catch (error) {
    return { workspaces: [], error: error instanceof Error ? error.message : String(error) };
  }
}
