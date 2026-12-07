/**
 * Task identity.
 *
 * A task is identified by (source, instance, project, task id). Two tasks with
 * the same visible id ("#12", "T-1") in different repositories or tracker
 * instances therefore never collide.
 *
 * Canonical string form:  <source>:<instance>/<project>#<id>
 *
 *   github:github.com/owner/repo#12
 *   markdown:local/home/me/code/app#T-1        (project is the absolute repo path)
 *   jira:acme.atlassian.net/ABC#ABC-12
 *   linear:linear.app/team#ENG-7               (any other tracker)
 *
 * The project key is the same without "#<id>"; per-project defaults use it.
 */

import fs from "node:fs";
import path from "node:path";

import { findGitRoot } from "./config.ts";
import { SpError } from "./errors.ts";
import { expandUser, isFile, pyRepr, pyStrip, resolvePath } from "./util.ts";

export class TaskRef {
  readonly source: string;
  readonly instance: string;
  readonly project: string;
  readonly taskId: string;
  /** Local file for markdown tasks (not part of identity). */
  readonly path: string | null;

  constructor(source: string, instance: string, project: string, taskId: string, filePath: string | null = null) {
    this.source = source;
    this.instance = instance;
    this.project = project;
    this.taskId = taskId;
    this.path = filePath;
  }

  get projectKey(): string {
    let project = this.project;
    if (this.source === "markdown") {
      project = project.replace(/^\/+/, "");
    }
    return `${this.source}:${this.instance}/${project}`;
  }

  get key(): string {
    return `${this.projectKey}#${this.taskId}`;
  }

  get short(): string {
    if (this.source === "github") {
      return `${this.project}#${this.taskId}`;
    }
    if (this.source === "markdown") {
      return `${path.basename(this.project)}:${this.taskId}`;
    }
    return this.taskId.startsWith(this.project) ? this.taskId : `${this.project}:${this.taskId}`;
  }

  get url(): string | null {
    if (this.source === "github") {
      return `https://${this.instance}/${this.project}/issues/${this.taskId}`;
    }
    if (this.source === "jira") {
      return `https://${this.instance}/browse/${this.taskId}`;
    }
    return null;
  }

  sameProject(taskId: string): TaskRef {
    return new TaskRef(this.source, this.instance, this.project, taskId);
  }
}

const W = "[\\p{L}\\p{N}\\p{M}_]";
const GH_URL = /^https?:\/\/(?<host>[^/]+)\/(?<owner>[^/]+)\/(?<repo>[^/]+)\/(?:issues|pull)\/(?<num>\d+)\/?$/u;
const GH_SHORT = new RegExp(
  `^(?:gh|github):(?:(?<host>[^/#]+\\.[^/#]+)/)?(?<owner>(?:${W}|[.-])+)/(?<repo>(?:${W}|[.-])+)#(?<num>\\d+)$`,
  "u",
);
const GH_BARE = new RegExp(`^(?<owner>(?:${W}|[.-])+)/(?<repo>(?:${W}|[.-])+)#(?<num>\\d+)$`, "u");
const JIRA = /^jira:(?<host>[^/]+)\/(?<key>(?<project>[A-Z][A-Z0-9_]*)-\d+)$/u;
const TRACKER = /^tracker:(?<kind>[a-z][a-z0-9-]*):(?<instance>[^/]+)\/(?<project>[^#]+)#(?<id>[^#\s]+)$/u;
const CANONICAL = /^(?<source>[a-z][a-z0-9-]*):(?<instance>[^/]+)\/(?<project>[^#]+)#(?<id>[^#\s]+)$/u;
const FRONTMATTER_ID = /^id:\s*(?<id>.+?)\s*$/mu;

function group(match: RegExpExecArray, name: string): string {
  return (match.groups?.[name] ?? "") as string;
}

export function markdownRef(file: string): TaskRef {
  const resolved = resolvePath(expandUser(file));
  if (!isFile(resolved)) {
    throw new SpError("invalid_task_ref", `markdown task file not found: ${resolved}`);
  }
  const root = findGitRoot(resolved) ?? path.dirname(resolved);
  const text = fs.readFileSync(resolved, "utf8");
  let taskId = path.basename(resolved).replace(/\.[^.]*$/, "");
  if (path.basename(resolved).startsWith(".") && !path.basename(resolved).slice(1).includes(".")) {
    taskId = path.basename(resolved);
  }
  if (text.startsWith("---")) {
    const end = text.indexOf("\n---", 3);
    if (end !== -1) {
      const match = FRONTMATTER_ID.exec(text.slice(3, end));
      if (match) {
        taskId = pyStrip(pyStrip(group(match, "id")), "'\"");
      }
    }
  }
  return new TaskRef("markdown", "local", root, taskId, resolved);
}

/** Parse a user-supplied task reference into a TaskRef. */
export function parseRef(raw: string, baseDir?: string): TaskRef {
  const text = pyStrip(raw);
  if (!text) {
    throw new SpError("invalid_task_ref", "empty task reference");
  }
  let match = GH_URL.exec(text);
  if (match) {
    return new TaskRef("github", group(match, "host"), `${group(match, "owner")}/${group(match, "repo")}`, group(match, "num"));
  }
  match = GH_SHORT.exec(text);
  if (match) {
    return new TaskRef(
      "github",
      match.groups?.["host"] || "github.com",
      `${group(match, "owner")}/${group(match, "repo")}`,
      group(match, "num"),
    );
  }
  match = JIRA.exec(text);
  if (match) {
    return new TaskRef("jira", group(match, "host"), group(match, "project"), group(match, "key"));
  }
  match = TRACKER.exec(text);
  if (match) {
    return new TaskRef(group(match, "kind"), group(match, "instance"), group(match, "project"), group(match, "id"));
  }
  if (text.startsWith("md:")) {
    let candidate = text.slice(3);
    if (!path.isAbsolute(candidate) && !candidate.startsWith("~") && baseDir !== undefined) {
      candidate = path.join(baseDir, candidate);
    }
    return markdownRef(candidate);
  }
  match = CANONICAL.exec(text);
  if (match) {
    let project = group(match, "project");
    if (group(match, "source") === "markdown") {
      project = "/" + project.replace(/^\/+/, "");
    }
    return new TaskRef(group(match, "source"), group(match, "instance"), project, group(match, "id"));
  }
  if (text.endsWith(".md")) {
    let candidate = text;
    if (!path.isAbsolute(candidate) && !candidate.startsWith("~") && baseDir !== undefined) {
      candidate = path.join(baseDir, candidate);
    }
    return markdownRef(candidate);
  }
  match = GH_BARE.exec(text);
  if (match) {
    return new TaskRef("github", "github.com", `${group(match, "owner")}/${group(match, "repo")}`, group(match, "num"));
  }
  throw new SpError(
    "invalid_task_ref",
    `unrecognized task reference: ${pyRepr(raw)}. Use a GitHub issue URL, gh:owner/repo#N, ` +
      "md:path/to/task.md, jira:host/KEY-N, tracker:<kind>:<instance>/<project>#<id>, " +
      "or a canonical key such as github:github.com/owner/repo#N.",
  );
}

/** The project key ("<source>:<instance>/<project>") of a task key. */
export function projectKeyOf(taskKey: string): string {
  const index = taskKey.lastIndexOf("#");
  return index === -1 ? taskKey : taskKey.slice(0, index);
}

const GH_PROJECT = new RegExp(
  `^(?:gh|github):(?:(?<host>[^/#]+\\.[^/#]+)/)?(?<owner>(?:${W}|[.-])+)/(?<repo>(?:${W}|[.-])+)$`,
  "u",
);
const PROJECT_KEY = /^(?<source>[a-z][a-z0-9-]*):(?<instance>[^/#]+)\/(?<project>[^#]+)$/u;

/**
 * Resolve a project key from a task reference, a canonical project key
 * ("github:github.com/owner/repo", "markdown:local/<path>"), "gh:owner/repo"
 * or "md:<directory>".
 */
export function parseProjectKey(raw: string, baseDir?: string): string {
  const text = pyStrip(raw);
  if (text.startsWith("md:") && !text.endsWith(".md")) {
    let dir = expandUser(text.slice(3));
    if (!path.isAbsolute(dir)) {
      dir = path.join(baseDir ?? process.cwd(), dir);
    }
    const resolved = resolvePath(dir);
    const root = findGitRoot(resolved) ?? resolved;
    return new TaskRef("markdown", "local", root, "x").projectKey;
  }
  const gh = GH_PROJECT.exec(text);
  if (gh) {
    return `github:${gh.groups?.["host"] || "github.com"}/${gh.groups?.["owner"]}/${gh.groups?.["repo"]}`;
  }
  const match = PROJECT_KEY.exec(text);
  if (match && !text.includes("#")) {
    let project = group(match, "project");
    if (group(match, "source") === "markdown") {
      project = project.replace(/^\/+/, "");
    }
    return `${group(match, "source")}:${group(match, "instance")}/${project}`;
  }
  try {
    return parseRef(text, baseDir).projectKey;
  } catch {
    throw new SpError(
      "invalid_input",
      `not a task reference or project key: ${pyRepr(raw)}. Use a task reference, ` +
        "a project key such as github:github.com/owner/repo or markdown:local/<path>, gh:owner/repo or md:<dir>.",
    );
  }
}

// --- normalization helpers -------------------------------------------------

export const READY_STATUSES = new Set(["open", "ready", "todo"]);
export const DONE_STATUSES = new Set(["done"]);

const STATUS_MAP: Record<string, string> = {
  open: "open", opened: "open", reopened: "open",
  ready: "ready", selected: "ready", "selected for development": "ready",
  todo: "todo", "to do": "todo", "to-do": "todo",
  backlog: "backlog",
  "in progress": "in_progress", "in-progress": "in_progress", in_progress: "in_progress", doing: "in_progress",
  "in review": "in_review", "in-review": "in_review", review: "in_review",
  blocked: "blocked", "on hold": "blocked",
  done: "done", closed: "done", resolved: "done", complete: "done", completed: "done", merged: "done",
  cancelled: "cancelled", canceled: "cancelled", wontfix: "cancelled", not_planned: "cancelled",
};

export function normalizeStatus(value: unknown): string {
  if (value === null || value === undefined) {
    return "unknown";
  }
  return STATUS_MAP[pyStrip(String(value)).toLowerCase()] ?? "unknown";
}

const PRIORITY_WORDS: Record<string, number> = {
  blocker: 0, critical: 0, highest: 0, urgent: 0,
  high: 1, medium: 2, normal: 2, low: 3, lowest: 4, trivial: 4,
};

/** Map P0..P9, numbers and common words to an int (0 = most urgent). */
export function normalizePriority(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number" && Number.isInteger(value)) {
    return value;
  }
  let text = pyStrip(String(value)).toLowerCase();
  for (const prefix of ["priority:", "priority/", "priority-", "prio:", "prio-"]) {
    if (text.startsWith(prefix)) {
      text = pyStrip(text.slice(prefix.length));
    }
  }
  if (/^p\d$/u.test(text)) {
    return Number(text[1]);
  }
  if (/^\d+$/u.test(text)) {
    return Number(text);
  }
  return PRIORITY_WORDS[text] ?? null;
}

export function formatPriority(value: number | null | undefined): string {
  return value === null || value === undefined ? "P?" : `P${value}`;
}
