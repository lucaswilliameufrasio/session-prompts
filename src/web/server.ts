/**
 * Local web server for the session-prompts web app.
 *
 * Serves the static SvelteKit build (web/build, SPA fallback to index.html) and a
 * small JSON API under /api/ whose routes map one-to-one to NAMED core operations
 * (src/core/operations.ts). There is no generic command runner, GET never mutates
 * or launches, and every launch is re-resolved on the server from the submitted
 * inputs (the browser never sends a plan to execute).
 *
 * Security model (local single-user tool):
 * - binds loopback only (127.0.0.1, ::1 or localhost); any other host is refused;
 * - the Host header must name the bound loopback host:port (DNS-rebinding guard);
 * - every non-GET needs Origin == the app's own origin, the per-process random
 *   token from GET /api/session in `x-session-prompts-token`, and a JSON body
 *   (application/json, at most 1 MB, only the allowed fields, typed);
 * - responses carry CSP (`default-src 'self'`, inline scripts only by hash),
 *   X-Frame-Options DENY, Referrer-Policy no-referrer and nosniff.
 */

import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as ops from "../core/operations.ts";
import type { LaunchPlan, OpContext } from "../core/operations.ts";
import { SpError, ValidationFailed } from "../core/errors.ts";
import type { ValidationError } from "../core/errors.ts";
import { shQuote } from "../core/util.ts";

export const WEB_BUILD = path.resolve(import.meta.dirname, "..", "..", "web", "build");
export const MAX_BODY_BYTES = 1024 * 1024;
export const TOKEN_HEADER = "x-session-prompts-token";
const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

export interface WebServerOptions {
  host?: string;
  /** 0 picks a free port. */
  port?: number;
  db?: string | null;
  /** Open the app in the default browser once listening. */
  open?: boolean;
  /** Directory with the static build (default web/build of this toolkit). */
  buildDir?: string;
}

export interface WebServer {
  url: string;
  close: () => Promise<void>;
}

// --- HTTP helpers ---------------------------------------------------------------------

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field: string | undefined;

  constructor(status: number, code: string, message: string, field?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

function baseHeaders(csp: string): Record<string, string> {
  return {
    "Content-Security-Policy": csp,
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
}

/**
 * Hashes of the static `style="..."` attributes SvelteKit's runtime puts in templates
 * (its visually hidden route announcer), so they can be allowed by hash
 * (`style-src-attr 'unsafe-hashes'`) instead of allowing every inline style.
 */
export function styleAttrHashes(buildDir: string): string[] {
  const out = new Set<string>();
  const walk = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full);
      } else if (e.name.endsWith(".js")) {
        for (const m of fs.readFileSync(full, "utf8").matchAll(/style="([^"<>]*)"/gu)) {
          out.add(`'sha256-${createHash("sha256").update(m[1] ?? "", "utf8").digest("base64")}'`);
        }
      }
    }
  };
  walk(path.join(buildDir, "_app", "immutable"));
  return [...out].sort();
}

/** CSP for the app: scripts only from this origin plus the exact inline scripts of index.html. */
export function cspFor(indexHtml: string | null, styleHashes: string[] = []): string {
  const hashes: string[] = [];
  if (indexHtml !== null) {
    for (const match of indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/giu)) {
      const body = match[1] ?? "";
      hashes.push(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
    }
  }
  return [
    "default-src 'self'",
    `script-src 'self'${hashes.length > 0 ? " " + hashes.join(" ") : ""}`,
    "style-src 'self'",
    ...(styleHashes.length > 0 ? [`style-src-attr 'unsafe-hashes' ${styleHashes.join(" ")}`] : []),
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, csp: string): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    ...baseHeaders(csp),
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

function errorBody(error: unknown): { status: number; body: unknown } {
  if (error instanceof HttpError) {
    const e: ValidationError | { code: string; message: string; field?: string } = { code: error.code, message: error.message };
    if (error.field !== undefined) {
      e.field = error.field;
    }
    return { status: error.status, body: { error: e } };
  }
  if (error instanceof ValidationFailed) {
    return { status: 422, body: { error: error.errors[0], errors: error.errors } };
  }
  if (error instanceof SpError) {
    return { status: statusForCode(error.code), body: { error: error.toJSON() } };
  }
  return { status: 500, body: { error: { code: "internal_error", message: (error as Error)?.message ?? String(error) } } };
}

function statusForCode(code: string): number {
  switch (code) {
    case "not_found":
    case "version_not_found":
      return 404;
    case "duplicate_active_body":
      return 409;
    case "herdr_unavailable":
    case "herdr_error":
      return 503;
    case "db_in_git":
    case "db_error":
    case "config_invalid":
    case "launch_error":
    case "update_error":
      return 500;
    default:
      return 422;
  }
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") {
    throw new HttpError(415, "invalid_input", "request body must be application/json");
  }
  const declared = Number(req.headers["content-length"] ?? "0");
  if (declared > MAX_BODY_BYTES) {
    throw new HttpError(413, "invalid_input", `request body is larger than ${MAX_BODY_BYTES} bytes`);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, "invalid_input", `request body is larger than ${MAX_BODY_BYTES} bytes`);
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") {
    return {};
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "invalid_input", "request body is not valid JSON");
  }
}

// --- body validation ------------------------------------------------------------------

type FieldKind = "string" | "text" | "int" | "bool" | "strings" | "fields";
interface FieldSpec {
  kind: FieldKind;
  required?: boolean;
  /** Max length for strings (characters) or items for arrays. */
  max?: number;
}
type Schema = Record<string, FieldSpec>;

const SHORT = 4096;
const TEXT = MAX_BODY_BYTES;

/** Check that body is an object with only the allowed fields, each of the right type. Nulls mean "not given". */
export function validateBody(body: unknown, schema: Schema): Record<string, unknown> {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "invalid_input", "request body must be a JSON object");
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(body)) {
    if (!Object.hasOwn(schema, key)) {
      throw new HttpError(400, "invalid_input", `unknown field '${key}'`, key);
    }
  }
  for (const [key, spec] of Object.entries(schema)) {
    const value = (body as Record<string, unknown>)[key];
    if (value === undefined || value === null) {
      if (spec.required) {
        throw new HttpError(400, "invalid_input", `field '${key}' is required`, key);
      }
      continue;
    }
    const bad = (what: string): never => {
      throw new HttpError(400, "invalid_input", `field '${key}' must be ${what}`, key);
    };
    switch (spec.kind) {
      case "string":
      case "text": {
        if (typeof value !== "string") {
          bad("a string");
        }
        const max = spec.max ?? (spec.kind === "text" ? TEXT : SHORT);
        if ((value as string).length > max) {
          bad(`at most ${max} characters`);
        }
        if (spec.required && (value as string).trim() === "") {
          throw new HttpError(400, "invalid_input", `field '${key}' is required`, key);
        }
        break;
      }
      case "int":
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
          bad("a non-negative integer");
        }
        break;
      case "bool":
        if (typeof value !== "boolean") {
          bad("a boolean");
        }
        break;
      case "strings":
      case "fields": {
        if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || v.length > SHORT)) {
          bad("a list of strings");
        }
        if ((value as string[]).length > (spec.max ?? 100)) {
          bad(`a list of at most ${spec.max ?? 100} items`);
        }
        if (spec.kind === "fields" && (value as string[]).some((v) => !["checkout", "harness", "workspace", "model"].includes(v))) {
          bad("a list of checkout, harness, model, workspace");
        }
        break;
      }
    }
    out[key] = value;
  }
  return out;
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const int = (v: unknown): number | null => (typeof v === "number" ? v : null);

function idParam(text: string): number {
  if (!/^[0-9]{1,15}$/u.test(text)) {
    throw new HttpError(400, "invalid_input", `invalid id '${text.slice(0, 40)}'`);
  }
  return Number(text);
}

function queryEnum<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  if (value === null || value === "") {
    return fallback;
  }
  if (!(allowed as readonly string[]).includes(value)) {
    throw new HttpError(400, "invalid_input", `invalid value '${value.slice(0, 40)}'; expected one of ${allowed.join(", ")}`);
  }
  return value as T;
}

function queryInt(value: string | null, fallback: number, max: number): number {
  if (value === null || value === "") {
    return fallback;
  }
  if (!/^[0-9]{1,6}$/u.test(value)) {
    throw new HttpError(400, "invalid_input", `invalid number '${value.slice(0, 40)}'`);
  }
  return Math.min(Number(value), max);
}

// --- plan digest and fallback commands -------------------------------------------------

/**
 * Digest of what a launch will run. The review panel sends back the digest of the
 * plan it showed; the server re-resolves the plan and refuses (409) when anything
 * that would run differs, so what was reviewed is exactly what runs.
 */
export function planDigest(plan: LaunchPlan): string {
  const facts = {
    mode: plan.mode,
    promptId: plan.promptId,
    taskKeys: plan.taskKeys,
    title: plan.title,
    checkout: plan.checkout,
    harness: plan.harness.name,
    model: plan.model,
    binary: plan.harness.binary,
    workspace: plan.workspace?.id ?? null,
    endpoint: plan.endpoint,
    prompt: plan.prompt,
    argv: plan.argv,
  };
  return createHash("sha256").update(JSON.stringify(facts)).digest("hex");
}

interface FallbackInput {
  promptId?: number | null;
  taskRef?: string | null;
  harness?: string | null;
  model?: string | null;
  workspace?: string | null;
  checkout?: string | null;
  endpoint?: string | null;
  replyLanguage?: string | null;
  trackerUpdates?: boolean;
}

/** Copyable CLI commands that do the same thing, for when Herdr is not reachable from this server. */
export function fallbackCommands(input: FallbackInput): string[] {
  const h = input.harness ? shQuote(input.harness) : "<claude|opencode|grok|antigravity>";
  const w = input.workspace ? shQuote(input.workspace) : "<workspace-id-or-label>";
  const reply = input.replyLanguage ? ` --reply-language ${shQuote(input.replyLanguage)}` : "";
  const cwd = input.checkout ? ` --cwd ${shQuote(input.checkout)}` : "";
  const model = input.model ? ` --model ${shQuote(input.model)}` : "";
  if (input.promptId !== undefined && input.promptId !== null) {
    return [
      `session-prompts launch ${input.promptId} --harness ${h}${model} --workspace ${w}${cwd}${reply}`,
      `session-prompts exec ${input.promptId} --harness ${h}${model}${reply}`,
    ];
  }
  if (input.taskRef) {
    const endpoint = input.endpoint ? ` --endpoint ${shQuote(input.endpoint)}` : "";
    const tracker = input.trackerUpdates ? " --tracker-updates" : "";
    return [`session-prompts start ${shQuote(input.taskRef)} --harness ${h}${model} --workspace ${w}${cwd || " --cwd <checkout>"}${endpoint}${tracker}${reply}`];
  }
  return [];
}

// --- routes ------------------------------------------------------------------------------

interface Ctx {
  req: http.IncomingMessage;
  url: URL;
  params: string[];
  op: OpContext;
  token: string;
  body: () => Promise<unknown>;
}

interface Route {
  method: "GET" | "POST";
  pattern: RegExp;
  handler: (ctx: Ctx) => Promise<[number, unknown]> | [number, unknown];
}

const LAUNCH_FIELDS: Schema = {
  promptId: { kind: "int" },
  harness: { kind: "string", max: 64 },
  model: { kind: "string", max: 200 },
  workspace: { kind: "string", max: 256 },
  checkout: { kind: "string" },
  replyLanguage: { kind: "string", max: 64 },
};
const START_FIELDS: Schema = {
  taskRef: { kind: "string", required: true },
  harness: { kind: "string", max: 64 },
  model: { kind: "string", max: 200 },
  workspace: { kind: "string", max: 256 },
  checkout: { kind: "string" },
  endpoint: { kind: "string", max: 32 },
  replyLanguage: { kind: "string", max: 64 },
  title: { kind: "string", max: 512 },
  brief: { kind: "text" },
  trackerUpdates: { kind: "bool" },
};
const GENERATE_FIELDS: Schema = {
  taskRefs: { kind: "strings", required: true, max: 50 },
  harness: { kind: "string", max: 64 },
  model: { kind: "string", max: 200 },
  workspace: { kind: "string", max: 256 },
  cwd: { kind: "string" },
  endpoint: { kind: "string", max: 32 },
  replyLanguage: { kind: "string", max: 64 },
};
const CONFIRM_TIMEOUT: Schema = { confirmTimeout: { kind: "int" }, planDigest: { kind: "string", max: 128 } };

type Kind = "launch" | "start";

function planInput(kind: Kind, b: Record<string, unknown>): ops.LaunchPlanInput {
  const input: ops.LaunchPlanInput = {
    harness: str(b["harness"]),
    model: str(b["model"]),
    workspace: str(b["workspace"]),
    checkout: str(b["checkout"]),
    replyLanguage: str(b["replyLanguage"]),
  };
  if (kind === "launch") {
    input.promptId = int(b["promptId"]);
    if (input.promptId === null) {
      throw new HttpError(400, "invalid_input", "field 'promptId' is required", "promptId");
    }
  } else {
    input.taskRef = str(b["taskRef"]);
    input.endpoint = str(b["endpoint"]);
    input.title = str(b["title"]);
    input.brief = str(b["brief"]);
    input.trackerUpdates = b["trackerUpdates"] === true;
  }
  return input;
}

function fallbackFor(input: ops.LaunchPlanInput): string[] {
  return fallbackCommands({
    promptId: input.promptId ?? null,
    taskRef: input.taskRef ?? null,
    harness: input.harness ?? null,
    model: input.model ?? null,
    workspace: input.workspace ?? null,
    checkout: input.checkout ?? null,
    endpoint: input.endpoint ?? null,
    replyLanguage: input.replyLanguage ?? null,
    trackerUpdates: input.trackerUpdates ?? false,
  });
}

function planFailure(errors: ValidationError[], fallback: string[]): [number, unknown] {
  const herdrDown = errors.some((e) => e.code === "herdr_unavailable" || e.code === "herdr_error");
  return [herdrDown ? 503 : 422, { ok: false, errors, error: errors[0], herdrUnavailable: herdrDown, fallback }];
}

async function doLaunch(kind: Kind, ctx: Ctx): Promise<[number, unknown]> {
  const b = validateBody(await ctx.body(), { ...(kind === "launch" ? LAUNCH_FIELDS : START_FIELDS), ...CONFIRM_TIMEOUT });
  const input = planInput(kind, b);
  const resolved = await ops.resolveLaunchPlan(input, ctx.op);
  if (!resolved.ok) {
    return planFailure(resolved.errors, fallbackFor(input));
  }
  const digest = planDigest(resolved.plan);
  const expected = str(b["planDigest"]);
  if (expected !== null && expected !== digest) {
    return [
      409,
      {
        ok: false,
        error: { code: "plan_changed", message: "what would run changed since the review (prompt, checkout, harness or workspace). Nothing was created. Review again." },
        plan: resolved.plan,
        planDigest: digest,
      },
    ];
  }
  const timeout = int(b["confirmTimeout"]);
  const report = await ops.launch(resolved.plan, { confirmTimeout: timeout === null ? 20 : Math.min(Math.max(timeout, 1), 120) }, ctx.op);
  return [200, { ok: true, plan: resolved.plan, report }];
}

function routes(): Route[] {
  const r = (method: Route["method"], pattern: string, handler: Route["handler"]): Route => ({
    method,
    pattern: new RegExp(`^/api${pattern}$`, "u"),
    handler,
  });
  return [
    r("GET", "/session", (c) => [200, { token: c.token, version: ops.version(), paths: ops.paths(c.op) }]),
    r("GET", "/prompts", (c) => {
      const q = c.url.searchParams;
      return [
        200,
        ops.listPrompts(
          {
            query: q.get("q") || null,
            project: q.get("project") || null,
            taskRef: q.get("task") || null,
            status: queryEnum(q.get("status"), ["active", "archived", "all"] as const, "active"),
          },
          c.op,
        ),
      ];
    }),
    r("POST", "/prompts", async (c) => {
      const b = validateBody(await c.body(), {
        taskRef: { kind: "string", required: true },
        body: { kind: "text", required: true },
        checkout: { kind: "string" },
        title: { kind: "string", max: 512 },
        priority: { kind: "string", max: 16 },
        endpoint: { kind: "string", max: 32 },
        replyLanguage: { kind: "string", max: 64 },
        note: { kind: "text", max: 65536 },
      });
      const result = ops.savePrompt(
        {
          taskRef: str(b["taskRef"]) as string,
          body: str(b["body"]) as string,
          checkout: str(b["checkout"]),
          title: str(b["title"]),
          priority: str(b["priority"]),
          endpoint: str(b["endpoint"]),
          replyLanguage: str(b["replyLanguage"]),
          note: str(b["note"]),
          sourceName: "web",
        },
        c.op,
      );
      return [result.added > 0 ? 201 : 200, result];
    }),
    r("POST", "/batches", async (c) => {
      const b = validateBody(await c.body(), {
        text: { kind: "text", required: true },
        format: { kind: "string", max: 16 },
        note: { kind: "text", max: 65536 },
        replyLanguage: { kind: "string", max: 64 },
      });
      const format = queryEnum(str(b["format"]), ["auto", "markdown", "json"] as const, "auto");
      const result = ops.importBatch(
        { text: str(b["text"]) as string, format, note: str(b["note"]), replyLanguage: str(b["replyLanguage"]), sourceName: "web" },
        c.op,
      );
      return [result.added > 0 ? 201 : 200, result];
    }),
    r("GET", "/prompts/([0-9]+)", (c) => [200, ops.getPrompt(idParam(c.params[0] as string), c.op)]),
    r("POST", "/prompts/([0-9]+)/edit", async (c) => {
      const b = validateBody(await c.body(), { body: { kind: "text" }, title: { kind: "string", max: 512 }, note: { kind: "text", max: 65536 } });
      return [200, ops.editPrompt(idParam(c.params[0] as string), { body: str(b["body"]), title: str(b["title"]), note: str(b["note"]) }, c.op)];
    }),
    r("POST", "/prompts/([0-9]+)/archive", async (c) => {
      validateBody(await c.body(), {});
      return [200, ops.archive([idParam(c.params[0] as string)], c.op)[0]];
    }),
    r("POST", "/prompts/([0-9]+)/unarchive", async (c) => {
      validateBody(await c.body(), {});
      return [200, ops.unarchive([idParam(c.params[0] as string)], c.op)[0]];
    }),
    r("POST", "/prompts/([0-9]+)/checkout", async (c) => {
      const b = validateBody(await c.body(), { checkout: { kind: "string", required: true } });
      return [200, ops.setCheckout(idParam(c.params[0] as string), str(b["checkout"]) as string, c.op)];
    }),
    r("GET", "/prompts/([0-9]+)/versions", (c) => [200, ops.listVersions(idParam(c.params[0] as string), c.op)]),
    r("POST", "/prompts/([0-9]+)/restore", async (c) => {
      const b = validateBody(await c.body(), { version: { kind: "int", required: true }, note: { kind: "text", max: 65536 } });
      return [200, ops.restoreVersion(idParam(c.params[0] as string), int(b["version"]) as number, { note: str(b["note"]) }, c.op)];
    }),
    r("GET", "/conflicts", (c) => [200, ops.conflicts(c.op)]),
    r("GET", "/next", (c) => [200, ops.nextWork(c.op)]),
    r("GET", "/projects", (c) => [200, ops.listProjects(c.op)]),
    r("GET", "/workspaces", async () => [200, await ops.listWorkspaces()]),
    r("GET", "/defaults", (c) => {
      const project = c.url.searchParams.get("project");
      return [200, project ? ops.getDefaults(project, c.op) : ops.getDefaults(c.op)];
    }),
    r("POST", "/defaults", async (c) => {
      const b = validateBody(await c.body(), {
        project: { kind: "string", required: true },
        checkout: { kind: "string" },
        harness: { kind: "string", max: 64 },
        model: { kind: "string", max: 200 },
        workspace: { kind: "string", max: 256 },
      });
      return [
        200,
        await ops.setDefaults(str(b["project"]) as string, { checkout: str(b["checkout"]), harness: str(b["harness"]), model: str(b["model"]), workspace: str(b["workspace"]) }, c.op),
      ];
    }),
    r("POST", "/defaults/unset", async (c) => {
      const b = validateBody(await c.body(), { project: { kind: "string", required: true }, fields: { kind: "fields", max: 4 } });
      return [200, { defaults: ops.unsetDefaults(str(b["project"]) as string, (b["fields"] as ops.DefaultsField[] | undefined) ?? null, c.op) }];
    }),
    r("POST", "/plan", async (c) => {
      // Resolve only: never creates a tab.
      const b = validateBody(await c.body(), { ...LAUNCH_FIELDS, ...START_FIELDS, taskRef: { kind: "string" } });
      const kind: Kind = b["promptId"] !== undefined ? "launch" : "start";
      if (kind === "start" && b["taskRef"] === undefined) {
        throw new HttpError(400, "invalid_input", "a promptId or a taskRef is required", "taskRef");
      }
      const input = planInput(kind, b);
      const resolved = await ops.resolveLaunchPlan(input, c.op);
      if (!resolved.ok) {
        return planFailure(resolved.errors, fallbackFor(input));
      }
      return [200, { ok: true, plan: resolved.plan, planDigest: planDigest(resolved.plan), fallback: fallbackFor(input) }];
    }),
    r("POST", "/launch", (c) => doLaunch("launch", c)),
    r("POST", "/start", (c) => doLaunch("start", c)),
    r("POST", "/generate/plan", async (c) => {
      const b = validateBody(await c.body(), GENERATE_FIELDS);
      const resolved = await ops.resolveGeneratePlan(generateInput(b), c.op);
      if (!resolved.ok) {
        return planFailure(resolved.errors, []);
      }
      return [200, { ok: true, plan: resolved.plan }];
    }),
    r("POST", "/generate", async (c) => {
      const b = validateBody(await c.body(), { ...GENERATE_FIELDS, confirmTimeout: { kind: "int" } });
      const timeout = int(b["confirmTimeout"]);
      const result = await ops.startGenerate(generateInput(b), { confirmTimeout: timeout === null ? 20 : Math.min(Math.max(timeout, 1), 120) }, c.op);
      if (!result.ok) {
        return planFailure(result.errors, []);
      }
      return [200, result];
    }),
    r("GET", "/launches", (c) => {
      const q = c.url.searchParams;
      const prompt = q.get("prompt");
      return [200, ops.listLaunches({ promptId: prompt ? idParam(prompt) : null, limit: queryInt(q.get("limit"), 50, 500) }, c.op)];
    }),
    r("GET", "/launches/([0-9]+)", (c) => {
      const id = idParam(c.params[0] as string);
      const row = ops.listLaunches({ limit: 100000 }, c.op).find((l) => l.id === id);
      if (row === undefined) {
        throw new HttpError(404, "not_found", `launch #${id} does not exist in this database`);
      }
      return [200, row];
    }),
    r("GET", "/doctor", async (c) => [200, await ops.doctor(c.op)]),
  ];
}

function generateInput(b: Record<string, unknown>): ops.GeneratePlanInput {
  return {
    taskRefs: (b["taskRefs"] as string[]).map((s) => s.trim()).filter((s) => s !== ""),
    harness: str(b["harness"]),
    model: str(b["model"]),
    workspace: str(b["workspace"]),
    cwd: str(b["cwd"]),
    endpoint: str(b["endpoint"]),
    replyLanguage: str(b["replyLanguage"]),
  };
}

// --- static files ----------------------------------------------------------------------

function serveStatic(res: http.ServerResponse, buildDir: string, pathname: string, indexHtml: string | null, csp: string, head: boolean): void {
  if (indexHtml === null) {
    const text =
      "session-prompts web: the web app is not built.\n\n" +
      "Run `npm run build:web` in the toolkit directory, then start the server again.\n" +
      `(expected ${path.join(buildDir, "index.html")})\n`;
    res.writeHead(503, { ...baseHeaders(csp), "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end(head ? undefined : text);
    return;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    decoded = "/";
  }
  const file = path.resolve(buildDir, "." + path.posix.normalize("/" + decoded));
  const inside = file === buildDir || file.startsWith(buildDir + path.sep);
  let stat: fs.Stats | null = null;
  if (inside && !decoded.includes("\0")) {
    try {
      stat = fs.statSync(file);
    } catch {
      stat = null;
    }
  }
  if (stat !== null && stat.isFile() && path.basename(file) !== "index.html") {
    const immutable = decoded.startsWith("/_app/immutable/");
    res.writeHead(200, {
      ...baseHeaders(csp),
      "Content-Type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": stat.size,
      "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    });
    if (head) {
      res.end();
    } else {
      fs.createReadStream(file).pipe(res);
    }
    return;
  }
  if (decoded.startsWith("/_app/") || /\.[a-z0-9]{1,8}$/iu.test(decoded)) {
    res.writeHead(404, { ...baseHeaders(csp), "Content-Type": "text/plain; charset=utf-8" });
    res.end(head ? undefined : "not found\n");
    return;
  }
  res.writeHead(200, { ...baseHeaders(csp), "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
  res.end(head ? undefined : indexHtml);
}

// --- server --------------------------------------------------------------------------------

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function hostName(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

export async function startWebServer(options: WebServerOptions = {}): Promise<WebServer> {
  const host = options.host ?? "127.0.0.1";
  if (!LOOPBACK.has(host)) {
    throw new SpError("invalid_input", `refusing to listen on ${host}: the web app only binds a loopback address (127.0.0.1, ::1 or localhost)`, "host");
  }
  const port = options.port ?? 4780;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new SpError("invalid_input", `invalid port ${port}`, "port");
  }
  const buildDir = path.resolve(options.buildDir ?? WEB_BUILD);
  const indexPath = path.join(buildDir, "index.html");
  const op: OpContext = { db: options.db ?? null };
  const token = randomBytes(32).toString("base64url");
  const table = routes();
  let allowedHosts = new Set<string>();
  let origins = new Set<string>();

  let cached: { html: string; csp: string } | null = null;
  const loadIndex = (): { html: string | null; csp: string } => {
    let html: string | null;
    try {
      html = fs.readFileSync(indexPath, "utf8");
    } catch {
      return { html: null, csp: cspFor(null) };
    }
    if (cached === null || cached.html !== html) {
      cached = { html, csp: cspFor(html, styleAttrHashes(buildDir)) };
    }
    return cached;
  };

  const server = http.createServer((req, res) => {
    void handle(req, res);
  });

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const { html: indexHtml, csp } = loadIndex();
    try {
      const hostHeader = (req.headers.host ?? "").toLowerCase();
      if (!allowedHosts.has(hostHeader)) {
        throw new HttpError(403, "forbidden_host", "unexpected Host header; open the app at its loopback address");
      }
      const url = new URL(req.url ?? "/", `http://${hostHeader}`);
      const method = (req.method ?? "GET").toUpperCase();
      if (!url.pathname.startsWith("/api/")) {
        if (method !== "GET" && method !== "HEAD") {
          throw new HttpError(405, "method_not_allowed", "only GET is allowed here");
        }
        serveStatic(res, buildDir, url.pathname, indexHtml, csp, method === "HEAD");
        return;
      }
      if (method !== "GET") {
        const origin = req.headers.origin ?? "";
        if (!origins.has(origin)) {
          throw new HttpError(403, "forbidden_origin", "cross-origin request refused");
        }
        const sent = req.headers[TOKEN_HEADER];
        if (typeof sent !== "string" || !safeEqual(sent, token)) {
          throw new HttpError(403, "forbidden_token", "missing or wrong session token; reload the page");
        }
      }
      if (method !== "GET" && method !== "POST") {
        throw new HttpError(405, "method_not_allowed", `${method} is not allowed`);
      }
      let matchedPath = false;
      for (const route of table) {
        const m = route.pattern.exec(url.pathname);
        if (m === null) {
          continue;
        }
        matchedPath = true;
        if (route.method !== method) {
          continue;
        }
        let cached: Promise<unknown> | null = null;
        const ctx: Ctx = {
          req,
          url,
          params: m.slice(1),
          op,
          token,
          body: () => (cached ??= readBody(req)),
        };
        if (method === "POST") {
          await ctx.body(); // reject bad content type/size/JSON before doing anything
        }
        const [status, body] = await route.handler(ctx);
        sendJson(res, status, body, csp);
        return;
      }
      if (matchedPath) {
        throw new HttpError(405, "method_not_allowed", `${method} is not allowed on ${url.pathname}`);
      }
      throw new HttpError(404, "not_found", `no API route ${url.pathname}`);
    } catch (error) {
      const { status, body } = errorBody(error);
      if (!res.headersSent) {
        if (status === 413 || status === 415) {
          res.setHeader("Connection", "close");
        }
        sendJson(res, status === 413 || status === 415 ? 400 : status, body, csp);
      } else {
        res.destroy();
      }
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const actual = (server.address() as AddressInfo).port;
  const names = host === "localhost" ? ["localhost", "127.0.0.1", "[::1]"] : [hostName(host)];
  allowedHosts = new Set(names.map((n) => `${n}:${actual}`));
  origins = new Set([...allowedHosts].map((h) => `http://${h}`));
  const url = `http://${hostName(host)}:${actual}/`;
  if (options.open) {
    openBrowser(url);
  }
  return {
    url,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

function openBrowser(url: string): void {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  try {
    const child = spawn(cmd, [url], { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // the URL is printed anyway
  }
}

// `node src/web/server.ts [--host H] [--port N] [--db PATH] [--open]` (used by the tests;
// the CLI exposes the same through `session-prompts web`).
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name: string): string | undefined => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  try {
    const server = await startWebServer({
      host: opt("--host") ?? "127.0.0.1",
      port: opt("--port") !== undefined ? Number(opt("--port")) : 4780,
      db: opt("--db") ?? null,
      open: args.includes("--open"),
    });
    process.stdout.write(`session-prompts web: ${server.url}\n`);
    const stop = (): void => {
      void server.close().then(() => process.exit(0));
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  } catch (error) {
    process.stderr.write(`session-prompts web: ${(error as Error).message}\n`);
    process.exit(2);
  }
}
