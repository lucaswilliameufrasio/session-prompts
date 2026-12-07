/**
 * Task sources.
 *
 * The source task owns scope, acceptance criteria, dependencies, priority and
 * status. This module only *reads* sources; nothing here writes to a tracker.
 *
 * Supported:
 *   * markdown  - versioned Markdown task files with YAML-like front matter.
 *   * github    - GitHub Issues through the documented `gh` CLI
 *                 (`gh issue view/list --json`).
 *   * any other - an external adapter command configured in config.toml
 *                 (integration boundary), or the manual path:
 *                 `session-prompts record <ref> --status ... --brief FILE`.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import type { Config } from "./config.ts";
import { SpError } from "./errors.ts";
import { markdownRef, normalizePriority, normalizeStatus, parseRef, TaskRef } from "./taskref.ts";
import { expandUser, isFile, pyStrip, resolvePath, shlexSplit } from "./util.ts";

export interface TaskInfo {
  ref: TaskRef;
  title: string | null;
  status: string;
  priority: number | null;
  /** Canonical task keys. */
  dependsOn: string[];
  acceptance: string[];
  body: string | null;
  url: string | null;
  checkout: string | null;
  /** source | adapter | manual */
  origin: string;
}

export function taskInfo(ref: TaskRef, fields: Partial<Omit<TaskInfo, "ref">> = {}): TaskInfo {
  return {
    ref,
    title: fields.title ?? null,
    status: fields.status ?? "unknown",
    priority: fields.priority ?? null,
    dependsOn: fields.dependsOn ?? [],
    acceptance: fields.acceptance ?? [],
    body: fields.body ?? null,
    url: fields.url ?? null,
    checkout: fields.checkout ?? null,
    origin: fields.origin ?? "source",
  };
}

// --- markdown ---------------------------------------------------------------

type FrontValue = string | string[];

function parseScalar(raw: string): FrontValue {
  const value = pyStrip(raw);
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = pyStrip(value.slice(1, -1));
    if (!inner) {
      return [];
    }
    return inner
      .split(",")
      .filter((item) => pyStrip(item))
      .map((item) => pyStrip(pyStrip(item), "'\""));
  }
  return pyStrip(value, "'\"");
}

/** Minimal front matter parser: `key: value`, inline lists and `- item` lists. */
export function parseFrontMatter(text: string): [Record<string, FrontValue>, string] {
  if (!text.startsWith("---")) {
    return [{}, text];
  }
  const end = text.indexOf("\n---", 3);
  if (end === -1) {
    return [{}, text];
  }
  const block = pyStrip(text.slice(3, end), "\n");
  const rest = text.slice(end + 4).replace(/^\n+/, "");
  const data: Record<string, FrontValue> = {};
  let currentListKey: string | null = null;
  for (const line of splitLines(block)) {
    if (!pyStrip(line) || pyStrip(line).startsWith("#")) {
      continue;
    }
    const stripped = pyStrip(line);
    if (stripped.startsWith("- ") && currentListKey) {
      (data[currentListKey] as string[]).push(pyStrip(pyStrip(stripped.slice(2)), "'\""));
      continue;
    }
    const colon = line.indexOf(":");
    if (colon !== -1) {
      const key = pyStrip(line.slice(0, colon));
      const value = line.slice(colon + 1);
      if (pyStrip(value) === "") {
        data[key] = [];
        currentListKey = key;
      } else {
        data[key] = parseScalar(value);
        currentListKey = null;
      }
    }
  }
  return [data, rest];
}

/** Python str.splitlines() for the line breaks that matter here. */
export function splitLines(text: string): string[] {
  if (text === "") {
    return [];
  }
  const lines = text.split(/\r\n|[\n\r\x0b\x0c\x1c\x1d\x1e\x85\u2028\u2029]/u);
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

const HEADING = /^(#{1,6})\s+(.*)$/u;
const CHECKBOX = /^\s*[-*]\s+(?:\[[ xX]\]\s+)?(.*\S)\s*$/u;

/** List items under an "Acceptance criteria" heading. */
export function extractAcceptance(body: string): string[] {
  const items: string[] = [];
  let level: number | null = null;
  for (const line of splitLines(body)) {
    const heading = HEADING.exec(line);
    if (heading) {
      const depth = (heading[1] as string).length;
      if (level !== null && depth <= level) {
        break;
      }
      if ((heading[2] as string).toLowerCase().includes("acceptance")) {
        level = depth;
      }
      continue;
    }
    if (level !== null) {
      const item = CHECKBOX.exec(line);
      if (item) {
        items.push(item[1] as string);
      }
    }
  }
  return items;
}

function firstHeading(body: string): string | null {
  for (const line of splitLines(body)) {
    const heading = HEADING.exec(line);
    if (heading) {
      return pyStrip(heading[2] as string);
    }
  }
  return null;
}

function asList(value: unknown): string[] {
  if (value === null || value === undefined) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.map((v) => String(v));
  }
  return String(value)
    .split(",")
    .map((v) => pyStrip(v))
    .filter((v) => v);
}

/** Dependencies may be full references or ids in the same project. */
export function resolveDep(ref: TaskRef, raw: string): string {
  const dep = pyStrip(raw);
  if (dep.startsWith("#") && ref.source === "github") {
    return ref.sameProject(dep.slice(1)).key;
  }
  try {
    return parseRef(dep).key;
  } catch {
    return ref.sameProject(dep.replace(/^#+/, "")).key;
  }
}

function truthy(value: FrontValue | undefined): value is FrontValue {
  if (value === undefined) {
    return false;
  }
  return Array.isArray(value) ? value.length > 0 : value !== "";
}

export function readMarkdown(ref: TaskRef, filePath?: string | null): TaskInfo {
  const file = filePath || ref.path || "";
  if (!isFile(file)) {
    throw new SpError("source_error", `markdown task file not available for ${ref.key}`);
  }
  const text = fs.readFileSync(file, "utf8");
  const [meta, body] = parseFrontMatter(text);
  const dependsRaw = truthy(meta["depends_on"]) ? meta["depends_on"] : meta["depends-on"];
  const depends = asList(truthy(dependsRaw) ? dependsRaw : null).map((d) => resolveDep(ref, d));
  let checkout: string | null;
  const checkoutMeta = meta["checkout"];
  if (truthy(checkoutMeta)) {
    checkout = resolvePath(path.join(path.dirname(file), expandUser(String(checkoutMeta))));
    if (path.isAbsolute(expandUser(String(checkoutMeta)))) {
      checkout = resolvePath(expandUser(String(checkoutMeta)));
    }
  } else {
    // The repository that versions the task file is its recorded location.
    checkout = ref.project;
  }
  const title = meta["title"];
  return taskInfo(ref, {
    title: String((truthy(title) ? title : null) ?? firstHeading(body) ?? ref.taskId),
    status: normalizeStatus(meta["status"] ?? null),
    priority: normalizePriority(meta["priority"] ?? null),
    dependsOn: depends,
    acceptance: extractAcceptance(body),
    body,
    url: file,
    checkout,
  });
}

function comparePathParts(a: string, b: string): number {
  const pa = a.split(path.sep);
  const pb = b.split(path.sep);
  for (let i = 0; i < Math.min(pa.length, pb.length); i += 1) {
    if (pa[i] !== pb[i]) {
      return (pa[i] as string) < (pb[i] as string) ? -1 : 1;
    }
  }
  return pa.length - pb.length;
}

function walkMarkdown(dir: string, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkMarkdown(full, out);
    } else if (entry.name.endsWith(".md") && (entry.isFile() || entry.isSymbolicLink())) {
      if (isFile(full)) {
        out.push(full);
      }
    }
  }
}

/** Read every *.md task (files with an `id:` front matter key) under directory. */
export function scanMarkdownDir(directory: string): TaskInfo[] {
  const root = resolvePath(expandUser(directory));
  const files: string[] = [];
  walkMarkdown(root, files);
  files.sort(comparePathParts);
  const tasks: TaskInfo[] = [];
  for (const file of files) {
    if (file.split(path.sep).some((part) => part.startsWith("."))) {
      continue;
    }
    const text = fs.readFileSync(file, "utf8");
    const [meta] = parseFrontMatter(text);
    if (!("id" in meta)) {
      continue;
    }
    const ref = markdownRef(file);
    tasks.push(readMarkdown(ref, file));
  }
  return tasks;
}

// --- github -------------------------------------------------------------------

const DEP_LINE =
  /(?:depends on|blocked by|requires)\s*:?\s*((?:[\p{L}\p{N}\p{M}_.-]+\/[\p{L}\p{N}\p{M}_.-]+)?#\d+(?:\s*,\s*(?:[\p{L}\p{N}\p{M}_.-]+\/[\p{L}\p{N}\p{M}_.-]+)?#\d+)*)/giu;

function ghBin(): string {
  return process.env["SESSION_PROMPTS_GH"] || "gh";
}

function ghJson(args: string[], host: string): unknown {
  const env = { ...process.env };
  if (host !== "github.com") {
    env["GH_HOST"] = host;
  }
  const proc = spawnSync(ghBin(), args, { encoding: "utf8", env, timeout: 60_000 });
  if (proc.error) {
    const code = (proc.error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new SpError("source_not_configured", "GitHub CLI `gh` not found; install it or use `session-prompts record`");
    }
    throw new SpError("source_error", `gh ${args.slice(0, 3).join(" ")} failed: ${proc.error.message}`);
  }
  if (proc.status !== 0) {
    throw new SpError("source_error", `gh ${args.slice(0, 3).join(" ")} failed: ${pyStrip(proc.stderr ?? "")}`);
  }
  return JSON.parse(proc.stdout);
}

const GH_FIELDS = "number,title,state,labels,body,url";

interface GhIssue {
  number?: number;
  title?: string | null;
  state?: string;
  labels?: { name?: string }[];
  body?: string | null;
  url?: string | null;
}

function githubInfo(ref: TaskRef, data: GhIssue): TaskInfo {
  const labels = (data.labels ?? []).map((label) => label.name ?? "");
  let priority: number | null = null;
  for (const label of labels) {
    const value = normalizePriority(label);
    const lower = label.toLowerCase();
    const startsDigit = /^\d/u.test(label.slice(0, 1));
    if (value !== null && (lower.startsWith("p") || lower.startsWith("prio") || !startsDigit)) {
      priority = priority === null ? value : Math.min(priority, value);
    }
  }
  const state = String(data.state ?? "").toLowerCase();
  let status = state === "closed" ? "done" : "open";
  if (status === "open" && labels.some((label) => ["blocked", "status:blocked"].includes(label.toLowerCase()))) {
    status = "blocked";
  }
  const body = data.body || "";
  const deps: string[] = [];
  for (const match of body.matchAll(DEP_LINE)) {
    for (const item of (match[1] as string).split(/\s*,\s*/u)) {
      deps.push(item.startsWith("#") ? resolveDep(ref, item) : parseRef(item).key);
    }
  }
  return taskInfo(ref, {
    title: data.title ?? null,
    status,
    priority,
    dependsOn: [...new Set(deps)].sort(),
    acceptance: extractAcceptance(body),
    body,
    url: data.url || ref.url,
  });
}

export function readGithub(ref: TaskRef): TaskInfo {
  const data = ghJson(["issue", "view", ref.taskId, "--repo", ref.project, "--json", GH_FIELDS], ref.instance);
  return githubInfo(ref, data as GhIssue);
}

export function listGithub(instance: string, project: string, limit = 200): TaskInfo[] {
  const data = ghJson(
    ["issue", "list", "--repo", project, "--state", "open", "--limit", String(limit), "--json", GH_FIELDS],
    instance,
  ) as GhIssue[];
  return data.map((item) => githubInfo(new TaskRef("github", instance, project, String(item.number)), item));
}

// --- external adapters (integration boundary) --------------------------------

function pyFormat(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{|\}\}|\{([^{}]*)\}/gu, (match, name: string | undefined) => {
    if (match === "{{") {
      return "{";
    }
    if (match === "}}") {
      return "}";
    }
    const key = name ?? "";
    if (!(key in values)) {
      throw new SpError("config_invalid", `adapter command uses an unknown placeholder {${key}}`);
    }
    return values[key] as string;
  });
}

interface AdapterJson {
  title?: string | null;
  status?: string | null;
  priority?: string | number | null;
  depends_on?: string[];
  acceptance?: string[];
  body?: string | null;
  url?: string | null;
}

/**
 * Run a configured adapter command that prints one task as JSON.
 *
 *   [adapters.jira]
 *   command = ["my-jira-export", "{instance}", "{task_id}"]
 *
 * Expected JSON: {"title", "status", "priority", "depends_on": [refs],
 * "acceptance": [..], "body", "url"}. Unknown fields are ignored.
 */
export function readAdapter(ref: TaskRef, config: Config): TaskInfo {
  const adapter = config.adapters[ref.source];
  if (!adapter || adapter.command === undefined) {
    throw new SpError(
      "source_not_configured",
      `no adapter configured for source '${ref.source}'. Use the manual path: ` +
        `session-prompts record '${ref.key}' --status <status> --priority <P> --brief <file>`,
    );
  }
  const command = typeof adapter.command === "string" ? shlexSplit(adapter.command) : adapter.command.map(String);
  const values = { key: ref.key, source: ref.source, instance: ref.instance, project: ref.project, task_id: ref.taskId };
  const argv = command.map((part) => pyFormat(part, values));
  const proc = spawnSync(argv[0] as string, argv.slice(1), { encoding: "utf8", timeout: 120_000 });
  if (proc.error) {
    throw new SpError("source_error", `adapter for ${ref.source} failed: ${proc.error.message}`);
  }
  if (proc.status !== 0) {
    throw new SpError("source_error", `adapter for ${ref.source} failed: ${pyStrip(proc.stderr ?? "")}`);
  }
  const data = JSON.parse(proc.stdout) as AdapterJson;
  return taskInfo(ref, {
    title: data.title ?? null,
    status: normalizeStatus(data.status ?? null),
    priority: normalizePriority(data.priority ?? null),
    dependsOn: (data.depends_on ?? []).map((d) => resolveDep(ref, d)),
    acceptance: [...(data.acceptance ?? [])],
    body: data.body ?? null,
    url: data.url || ref.url,
    origin: "adapter",
  });
}

export function fetchTask(ref: TaskRef, config: Config): TaskInfo {
  let info: TaskInfo;
  if (ref.source === "markdown") {
    info = readMarkdown(ref);
  } else if (ref.source === "github") {
    info = readGithub(ref);
  } else {
    info = readAdapter(ref, config);
  }
  const mapped = config.checkoutFor(ref.instance, ref.project);
  if (mapped) {
    info.checkout = mapped;
  }
  return info;
}

/** Human/agent instructions for reading the source task directly. */
export function describeHowToRead(ref: TaskRef): string {
  if (ref.source === "github") {
    const host = ref.instance === "github.com" ? "" : `GH_HOST=${ref.instance} `;
    return `GitHub issue ${ref.url}\nRead it with: ${host}gh issue view ${ref.taskId} --repo ${ref.project} --comments`;
  }
  if (ref.source === "markdown") {
    const location = ref.path || `the Markdown task with id \`${ref.taskId}\` in ${ref.project}`;
    return `Versioned Markdown task: ${location}\nRead the file (front matter and body) before acting.`;
  }
  if (ref.source === "jira") {
    return `Jira issue ${ref.taskId} at https://${ref.instance}/browse/${ref.taskId} (use whatever Jira access you have; if none, rely on the brief below and say so).`;
  }
  return (
    `Tracker '${ref.source}' at ${ref.instance}, project ${ref.project}, task ${ref.taskId}. ` +
    "Use the tracker access available to you; if none, rely on the brief below and say so."
  );
}
