/**
 * Web server API tests: the real server (src/web/server.ts) runs as a subprocess
 * from a temp directory outside the toolkit, on a random loopback port, with a
 * temp database and the FAKE Herdr / harnesses of tests/fakes (simulated
 * launcher tests, not real Herdr verification).
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Fixture, LAUNCHED, TOOLKIT, TRICKY } from "./helpers.ts";

const SERVER = path.join(TOOLKIT, "src", "web", "server.ts");

interface Running {
  url: URL;
  origin: string;
  token: string;
  proc: ChildProcess;
  stop: () => Promise<void>;
}

async function startServer(f: Fixture, env: Record<string, string> = {}): Promise<Running> {
  const proc = spawn(process.execPath, [SERVER, "--port", "0"], {
    cwd: f.outside,
    // Only the fake harnesses: a real claude/grok on the developer's PATH must never be found.
    env: { ...f.env, PATH: [f.bin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(":"), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const url = await new Promise<URL>((resolve, reject) => {
    let out = "";
    let err = "";
    const timer = setTimeout(() => reject(new Error(`server did not start: ${out}${err}`)), 15_000);
    proc.stderr?.on("data", (d: Buffer) => {
      err += d.toString();
    });
    proc.stdout?.on("data", (d: Buffer) => {
      out += d.toString();
      const m = /session-prompts web: (http:\/\/\S+)/u.exec(out);
      if (m) {
        clearTimeout(timer);
        resolve(new URL(m[1] as string));
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited ${code}: ${out}${err}`));
    });
  });
  const origin = url.origin;
  const session = await call({ url, origin, token: "", proc, stop: async () => {} }, "GET", "/api/session");
  assert.equal(session.status, 200);
  const token = (session.json as { token: string }).token;
  assert.ok(token.length >= 32);
  return {
    url,
    origin,
    token,
    proc,
    stop: () =>
      new Promise<void>((resolve) => {
        proc.removeAllListeners("exit");
        proc.once("exit", () => resolve());
        proc.kill("SIGTERM");
      }),
  };
}

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
  json: unknown;
}

function call(
  s: Running,
  method: string,
  pathname: string,
  body?: unknown,
  opts: { headers?: Record<string, string>; raw?: string | Buffer; noToken?: boolean; noOrigin?: boolean } = {},
): Promise<Reply> {
  const headers: Record<string, string> = { host: s.url.host };
  let payload: string | Buffer | undefined;
  if (method !== "GET") {
    if (!opts.noOrigin) {
      headers["origin"] = s.origin;
    }
    if (!opts.noToken) {
      headers["x-session-prompts-token"] = s.token;
    }
    headers["content-type"] = "application/json";
    payload = opts.raw ?? JSON.stringify(body ?? {});
  }
  Object.assign(headers, opts.headers ?? {});
  return new Promise((resolve, reject) => {
    const req = http.request({ host: s.url.hostname, port: s.url.port, method, path: pathname, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json: unknown = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
      });
    });
    req.on("error", (e) => {
      // the server may close an oversized upload early
      if ((e as NodeJS.ErrnoException).code === "EPIPE" || (e as NodeJS.ErrnoException).code === "ECONNRESET") {
        resolve({ status: 400, headers: {}, text: "", json: null });
      } else {
        reject(e);
      }
    });
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

async function withServer(fn: (f: Fixture, s: Running) => Promise<void>, env: Record<string, string> = {}): Promise<void> {
  const f = new Fixture();
  let s: Running | null = null;
  try {
    s = await startServer(f, env);
    await fn(f, s);
  } finally {
    await s?.stop();
    f.cleanup();
  }
}

type Obj = Record<string, unknown>;

async function savePrompt(f: Fixture, s: Running, body = TRICKY.replace(/\n+$/u, "")): Promise<number> {
  const [a] = f.twoT1Tasks();
  const saved = await call(s, "POST", "/api/prompts", { taskRef: `md:${a}`, body, checkout: f.repoA, title: "Fix the login flow", priority: "P1" });
  assert.equal(saved.status, 201, saved.text);
  return ((saved.json as Obj)["results"] as { promptId: number }[])[0]?.promptId as number;
}

test("web API: security guards", () =>
  withServer(async (f, s) => {
    const id = await savePrompt(f, s);
    const launch = { promptId: id, harness: "claude", workspace: "w2", confirmTimeout: 5 };

    // security headers on API and on the app shell
    const session = await call(s, "GET", "/api/session");
    assert.match(String(session.headers["content-security-policy"]), /default-src 'self'/u);
    assert.equal(session.headers["x-frame-options"], "DENY");
    assert.equal(session.headers["referrer-policy"], "no-referrer");
    assert.equal(session.headers["x-content-type-options"], "nosniff");

    // DNS-rebinding guard: any Host but the bound loopback host:port is refused
    const badHost = await call(s, "GET", "/api/prompts", undefined, { headers: { host: `evil.example:${s.url.port}` } });
    assert.equal(badHost.status, 403);
    assert.equal(((badHost.json as Obj)["error"] as Obj)["code"], "forbidden_host");
    assert.equal((await call(s, "GET", "/", undefined, { headers: { host: "127.0.0.1:1" } })).status, 403);

    // non-GET needs the app's own Origin and the session token
    const wrongOrigin = await call(s, "POST", "/api/launch", launch, { headers: { origin: "http://evil.example" } });
    assert.equal(wrongOrigin.status, 403);
    assert.equal((await call(s, "POST", "/api/launch", launch, { noOrigin: true })).status, 403);
    const noToken = await call(s, "POST", "/api/launch", launch, { noToken: true });
    assert.equal(noToken.status, 403);
    assert.equal(((noToken.json as Obj)["error"] as Obj)["code"], "forbidden_token");
    assert.equal((await call(s, "POST", "/api/launch", launch, { headers: { "x-session-prompts-token": "x".repeat(43) } })).status, 403);

    // GET can never launch (no such GET route) and resolving a plan creates nothing
    assert.equal((await call(s, "GET", `/api/launch?promptId=${id}&harness=claude&workspace=w2`)).status, 405);
    assert.equal((await call(s, "GET", "/api/start")).status, 405);
    const plan = await call(s, "POST", "/api/plan", { promptId: id, harness: "claude", workspace: "w2" });
    assert.equal(plan.status, 200, plan.text);
    assert.equal(f.tabCreates().length, 0);

    // bodies: JSON only, at most 1 MB, only the allowed fields, typed
    assert.equal((await call(s, "POST", "/api/launch", undefined, { raw: "{not json" })).status, 400);
    assert.equal((await call(s, "POST", "/api/launch", undefined, { raw: "[1,2]" })).status, 400);
    assert.equal((await call(s, "POST", "/api/launch", { ...launch, command: "rm -rf /" })).status, 400);
    assert.equal((await call(s, "POST", "/api/launch", { ...launch, promptId: "1" })).status, 400);
    assert.equal((await call(s, "POST", "/api/launch", launch, { headers: { "content-type": "text/plain" } })).status, 400);
    const huge = await call(s, "POST", "/api/prompts", undefined, {
      raw: JSON.stringify({ taskRef: "gh:acme/app#1", body: "x".repeat(1024 * 1024 + 10) }),
    });
    assert.equal(huge.status, 400);
    assert.equal(f.tabCreates().length, 0);
    assert.equal(f.harnessRuns().length, 0);

    // unknown API routes are 404, never a command runner
    assert.equal((await call(s, "POST", "/api/run", { argv: ["ls"] })).status, 404);
  }));

test("web API: saved launch routes to the selected (non-focused) workspace with the exact prompt", () =>
  withServer(async (f, s) => {
    const id = await savePrompt(f, s);
    // w1 "alpha" is the focused workspace in the fake Herdr; w2 "beta" is chosen
    const plan = await call(s, "POST", "/api/plan", { promptId: id, harness: "claude", workspace: "beta" });
    assert.equal(plan.status, 200, plan.text);
    const p = plan.json as { plan: { workspace: Obj; checkout: string; harness: Obj; prompt: string; argv: string[] }; planDigest: string };
    assert.deepEqual(p.plan.workspace, { id: "w2", label: "beta", focused: false });
    assert.equal(p.plan.checkout, f.repoA);
    assert.equal(p.plan.harness["name"], "claude");
    assert.equal(p.plan.prompt, LAUNCHED);
    assert.equal(p.plan.argv.at(-1), LAUNCHED);

    // a digest that does not match the re-resolved plan is refused and creates nothing
    const stale = await call(s, "POST", "/api/launch", { promptId: id, harness: "claude", workspace: "beta", planDigest: "0".repeat(64) });
    assert.equal(stale.status, 409, stale.text);
    assert.equal(f.tabCreates().length, 0);

    const launched = await call(s, "POST", "/api/launch", { promptId: id, harness: "claude", workspace: "beta", planDigest: p.planDigest, confirmTimeout: 15 });
    assert.equal(launched.status, 200, launched.text);
    const report = (launched.json as { report: Obj }).report;
    assert.equal(report["tabCreated"], true);
    assert.equal(report["submitted"], true);
    assert.equal(report["startup"], "confirmed", JSON.stringify(report));
    assert.equal(report["workspaceId"], "w2");
    assert.equal(report["checkout"], f.repoA);
    assert.equal(report["harness"], "claude");
    const creates = f.tabCreates();
    assert.equal(creates.length, 1);
    const create = creates[0] as string[];
    assert.equal(create[create.indexOf("--workspace") + 1], "w2");
    assert.equal(create[create.indexOf("--cwd") + 1], f.repoA);
    const runs = f.harnessRuns();
    assert.equal(runs.length, 1);
    assert.equal(path.basename(runs[0]?.argv[0] as string), "claude");
    assert.equal(runs[0]?.cwd, f.repoA);
    assert.equal(runs[0]?.argv.at(-1), LAUNCHED); // multiline, quotes, $, backticks: exact

    const history = await call(s, "GET", `/api/launches?prompt=${id}`);
    assert.equal((history.json as Obj[]).length, 1);
    const one = await call(s, "GET", `/api/launches/${report["launchId"] as number}`);
    assert.equal((one.json as Obj)["state"], "confirmed");
    // launch state never changes the prompt's tracker task status
    const detail = await call(s, "GET", `/api/prompts/${id}`);
    assert.equal(((detail.json as Obj)["prompt"] as Obj)["status"], "active");
  }));

test("web API: direct start with harness and checkout from the request", () =>
  withServer(async (f, s) => {
    const [, b] = f.twoT1Tasks();
    const input = { taskRef: `md:${b}`, harness: "opencode", workspace: "w2", checkout: f.repoB, endpoint: "pr" };
    const plan = await call(s, "POST", "/api/plan", input);
    assert.equal(plan.status, 200, plan.text);
    const digest = (plan.json as { planDigest: string }).planDigest;
    const started = await call(s, "POST", "/api/start", { ...input, planDigest: digest, confirmTimeout: 15 });
    assert.equal(started.status, 200, started.text);
    const report = (started.json as { report: Obj }).report;
    assert.equal(report["startup"], "confirmed", JSON.stringify(report));
    assert.equal(report["workspaceId"], "w2");
    const runs = f.harnessRuns();
    assert.equal(runs.length, 1);
    const argv = runs[0]?.argv as string[];
    assert.equal(path.basename(argv[0] as string), "opencode");
    assert.deepEqual(argv.slice(1, 3), [f.repoB, "--prompt"]);
    assert.equal(runs[0]?.cwd, f.repoB);
    assert.ok((argv[3] as string).includes("Authorized delivery endpoint: **pr**"));
    assert.deepEqual((await call(s, "GET", "/api/prompts")).json, []); // nothing saved
  }));

test("web API: ambiguous workspace and missing harness are structured errors", () =>
  withServer(async (f, s) => {
    const id = await savePrompt(f, s);
    const ambiguous = await call(s, "POST", "/api/launch", { promptId: id, harness: "claude", workspace: "dup" });
    assert.equal(ambiguous.status, 422, ambiguous.text);
    const errors = (ambiguous.json as { errors: Obj[] }).errors;
    assert.equal(errors[0]?.["code"], "workspace_ambiguous");
    assert.equal(errors[0]?.["field"] ?? "workspace", "workspace");

    fs.rmSync(path.join(f.bin, "grok"));
    const missing = await call(s, "POST", "/api/plan", { promptId: id, harness: "grok", workspace: "w2" });
    assert.equal(missing.status, 422, missing.text);
    assert.equal((missing.json as { errors: Obj[] }).errors[0]?.["code"], "harness_missing");

    const noWorkspace = await call(s, "POST", "/api/plan", { promptId: id, harness: "claude" });
    assert.equal((noWorkspace.json as { errors: Obj[] }).errors[0]?.["code"], "workspace_required"); // never the focused one
    assert.equal(f.tabCreates().length, 0);
  }));

test("web API: the model is validated per harness, shows in the plan, changes the digest and is recorded", () =>
  withServer(async (f, s) => {
    const id = await savePrompt(f, s);
    const refused = await call(s, "POST", "/api/plan", { promptId: id, harness: "opencode", model: "p/m", workspace: "w2" });
    assert.equal(refused.status, 422, refused.text);
    assert.equal((refused.json as { errors: Obj[] }).errors[0]?.["code"], "model_unsupported");
    assert.equal((refused.json as { errors: Obj[] }).errors[0]?.["field"], "model");

    const without = await call(s, "POST", "/api/plan", { promptId: id, harness: "claude", workspace: "w2" });
    const withModel = await call(s, "POST", "/api/plan", { promptId: id, harness: "claude", model: "opus", workspace: "w2" });
    const planOf = (r: { json: unknown }) => r.json as { plan: { model: string | null; argv: string[] }; planDigest: string };
    assert.equal(planOf(without).plan.model, null);
    assert.equal(planOf(withModel).plan.model, "opus");
    assert.ok(planOf(withModel).plan.argv.join(" ").includes("--model opus"));
    assert.notEqual(planOf(without).planDigest, planOf(withModel).planDigest);

    // A digest reviewed without the model is refused when the launch adds one.
    const changed = await call(s, "POST", "/api/launch", { promptId: id, harness: "claude", model: "opus", workspace: "w2", planDigest: planOf(without).planDigest });
    assert.equal(changed.status, 409, changed.text);
    assert.equal(f.tabCreates().length, 0);

    const launched = await call(s, "POST", "/api/launch", { promptId: id, harness: "claude", model: "opus", workspace: "w2", planDigest: planOf(withModel).planDigest });
    assert.equal(launched.status, 200, launched.text);
    assert.equal((launched.json as { report: Obj }).report["model"], "opus");
    const history = await call(s, "GET", "/api/launches");
    assert.ok(history.text.includes('"model":"opus"') || history.text.includes('"model": "opus"'), history.text);
  }));

test("web API: startup failure after the tab exists reports the tab and creates no second tab", () =>
  withServer(
    async (f, s) => {
      const id = await savePrompt(f, s);
      const launched = await call(s, "POST", "/api/launch", { promptId: id, harness: "claude", workspace: "beta", confirmTimeout: 3 });
      assert.equal(launched.status, 200, launched.text);
      const report = (launched.json as { report: Obj }).report;
      assert.equal(report["tabCreated"], true);
      assert.equal(report["submitted"], true);
      assert.ok(["failed", "uncertain"].includes(report["startup"] as string), JSON.stringify(report));
      assert.equal(report["tabId"], "w2:t1");
      assert.ok(String(report["detail"]).length > 0);
      assert.equal(f.tabCreates().length, 1);
    },
    { FAKE_HARNESS_EXIT: "1" },
  ));

test("web API: Herdr unavailable gives the copyable fallback commands", () =>
  withServer(
    async (f, s) => {
      const id = await savePrompt(f, s);
      const plan = await call(s, "POST", "/api/plan", { promptId: id, harness: "claude", workspace: "w2" });
      assert.equal(plan.status, 503, plan.text);
      const json = plan.json as { herdrUnavailable: boolean; fallback: string[]; errors: Obj[] };
      assert.equal(json.herdrUnavailable, true);
      assert.equal(json.errors[0]?.["code"], "herdr_unavailable");
      assert.ok(json.fallback.includes(`session-prompts exec ${id} --harness claude`), json.fallback.join("\n"));
      const ws = await call(s, "GET", "/api/workspaces");
      assert.ok((ws.json as { error: string | null }).error);
    },
    { SESSION_PROMPTS_HERDR: "/nonexistent/herdr" },
  ));

test("web API: edit keeps versions, restore, archive, conflicts, defaults", () =>
  withServer(async (f, s) => {
    const id = await savePrompt(f, s, "Line one\nLine two");
    const edited = await call(s, "POST", `/api/prompts/${id}/edit`, { body: "Line one\nLine two changed", note: "tweak" });
    assert.equal((edited.json as Obj)["savedVersion"], 1);
    const versions = await call(s, "GET", `/api/prompts/${id}/versions`);
    assert.equal(((versions.json as Obj)["versions"] as Obj[])[0]?.["body"], "Line one\nLine two\n");
    const restored = await call(s, "POST", `/api/prompts/${id}/restore`, { version: 1 });
    assert.equal(((restored.json as Obj)["prompt"] as Obj)["body"], "Line one\nLine two\n");
    // a second active prompt for the same task is a conflict, kept until one is archived
    const [a] = [path.join(f.repoA, "tasks", "T-1.md")];
    const second = await call(s, "POST", "/api/prompts", { taskRef: `md:${a}`, body: "Another body", checkout: f.repoA });
    const other = ((second.json as Obj)["results"] as Obj[])[0]?.["promptId"] as number;
    assert.equal((await call(s, "GET", "/api/conflicts")).json instanceof Array, true);
    assert.equal(((await call(s, "GET", "/api/conflicts")).json as Obj[]).length, 1);
    await call(s, "POST", `/api/prompts/${other}/archive`, {});
    assert.equal(((await call(s, "GET", "/api/conflicts")).json as Obj[]).length, 0);
    assert.equal(((await call(s, "GET", "/api/prompts?status=archived")).json as Obj[]).length, 1);
    await call(s, "POST", `/api/prompts/${other}/unarchive`, {});
    assert.equal(((await call(s, "GET", "/api/prompts")).json as Obj[]).length, 2);
    // batch import shows its note
    const batch = await call(s, "POST", "/api/batches", {
      text: `<!-- batch-note -->\nDo A first.\n<!-- /batch-note -->\n<!-- session-prompt task="gh:acme/app#7" -->\nBatch body\n<!-- /session-prompt -->\n`,
    });
    assert.equal(batch.status, 201, batch.text);
    const batchId = (batch.json as Obj)["batchId"] as number;
    const newId = (((batch.json as Obj)["results"] as Obj[])[0]?.["promptId"]) as number;
    const detail = (await call(s, "GET", `/api/prompts/${newId}`)).json as { batch: Obj };
    assert.equal(detail.batch["id"], batchId);
    assert.equal(detail.batch["note"], "Do A first.");
    // defaults: an ambiguous workspace is refused, a unique one saved, then unset
    const bad = await call(s, "POST", "/api/defaults", { project: "gh:acme/app", workspace: "dup" });
    assert.equal(bad.status, 422);
    assert.equal(((bad.json as Obj)["error"] as Obj)["code"], "workspace_ambiguous");
    const ok = await call(s, "POST", "/api/defaults", { project: "gh:acme/app", workspace: "w2", harness: "claude", checkout: f.repoA });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(((ok.json as Obj)["defaults"] as Obj)["workspace"], "w2");
    const unset = await call(s, "POST", "/api/defaults/unset", { project: "gh:acme/app", fields: ["workspace"] });
    assert.equal(((unset.json as Obj)["defaults"] as Obj)["workspace"], null);
    assert.equal((await call(s, "POST", "/api/defaults/unset", { project: "gh:acme/app", fields: ["nope"] })).status, 400);
  }));

test("web server: refuses non-loopback hosts and explains a missing build", async () => {
  const { startWebServer } = await import("../src/web/server.ts");
  await assert.rejects(startWebServer({ host: "0.0.0.0", port: 0 }), /loopback/u);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "sp-web-"));
  const server = await startWebServer({ port: 0, buildDir: empty, db: path.join(empty, "data", "x.db") });
  try {
    const url = new URL(server.url);
    const reply = await call({ url, origin: url.origin, token: "", proc: null as unknown as ChildProcess, stop: async () => {} }, "GET", "/prompts");
    assert.equal(reply.status, 503);
    assert.match(reply.text, /npm run build:web/u);
  } finally {
    await server.close();
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

test("web server: serves the built app with SPA fallback and hashed inline scripts", { skip: !fs.existsSync(path.join(TOOLKIT, "web", "build", "index.html")) && "web/build missing (run npm run build:web)" }, () =>
  withServer(async (_f, s) => {
    const index = await call(s, "GET", "/prompts/12");
    assert.equal(index.status, 200);
    assert.match(String(index.headers["content-type"]), /text\/html/u);
    const csp = String(index.headers["content-security-policy"]);
    assert.match(csp, /script-src 'self' 'sha256-/u);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/u);
    assert.equal((await call(s, "GET", "/_app/immutable/nope.js")).status, 404);
    assert.equal((await call(s, "GET", "/..%2f..%2fpackage.json")).status, 404);
    assert.equal((await call(s, "POST", "/", {})).status, 405);
  }));
