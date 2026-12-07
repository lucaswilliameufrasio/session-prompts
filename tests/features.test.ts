/**
 * Tests for the features added in the TypeScript rewrite: prompt edits with
 * versions, per-project defaults, doctor, update, database migration and the
 * typed operations API. Synthetic fixtures only; temporary HOME and database.
 */

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { CLI, Fixture, TOOLKIT, withFixture } from "./helpers.ts";

interface Row {
  id: number;
  task_key: string;
  checkout: string | null;
  reply_language: string | null;
}

// --- edit, versions, restore ---------------------------------------------------------

test("edit keeps earlier versions; restore is recorded as a new version", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    f.run(["import", f.batch([[`md:${a}`, f.repoA, "First body"]])]);
    const v2 = path.join(f.tmp, "v2.md");
    fs.writeFileSync(v2, "Second body\n");
    let out = f.run(["edit", "1", "--file", v2, "--note", "tighten scope"]).stdout;
    assert.ok(out.includes("the previous text is version 1"), out);
    assert.equal(f.run(["show", "1", "--body"]).stdout, "Second body\n");
    assert.ok(f.run(["show", "1"]).stdout.includes("Versions:  1 earlier"));
    out = f.run(["versions", "1"]).stdout;
    assert.match(out, /^v1 .*First body.*\(tighten scope\)$/m);
    assert.equal(f.run(["versions", "1", "--show", "1"]).stdout, "First body\n");

    // Same text again: nothing changes, no version is added.
    assert.ok(f.run(["edit", "1", "--file", v2]).stdout.includes("unchanged"));
    // Title only, from stdin-less call.
    f.run(["edit", "1", "--title", "Renamed"]);
    assert.ok(f.run(["show", "1"]).stdout.includes("Title:     Renamed"));

    out = f.run(["restore-version", "1", "1"]).stdout;
    assert.ok(out.includes("restored to version 1"), out);
    assert.equal(f.run(["show", "1", "--body"]).stdout, "First body\n");
    const versions = f.json<{ versions: { version: number; body: string; note: string | null }[] }>(["versions", "1", "--json"]).versions;
    assert.deepEqual(
      versions.map((v) => v.version),
      [1, 2, 3],
    );
    assert.equal(versions[2]?.body, "Second body\n");
    assert.equal(versions[2]?.note, "before restoring version 1");

    // Reimporting the restored text is still deduplicated (same body hash as v0.2).
    assert.ok(f.run(["import", f.batch([[`md:${a}`, f.repoA, "First body"]])]).stdout.includes("identical prompt already stored"));

    // Editor path: $VISUAL/$EDITOR opens the current body in a temp file.
    const editor = path.join(f.tmp, "editor.sh");
    fs.writeFileSync(editor, '#!/bin/sh\nprintf "Edited in the editor\\n" > "$1"\n', { mode: 0o755 });
    f.run(["edit", "1"], { env: { EDITOR: editor } });
    assert.equal(f.run(["show", "1", "--body"]).stdout, "Edited in the editor\n");
    const noEditor = f.run(["edit", "1"], { env: { EDITOR: "", VISUAL: "" }, ok: false });
    assert.equal(noEditor.status, 2);
    assert.ok(noEditor.stderr.includes("$EDITOR"));
  }));

test("editing to another active prompt's text is refused; conflicts resolve by archive", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    f.run(["import", f.batch([[`md:${a}`, f.repoA, "Kept body"]])]);
    f.run(["import", f.batch([[`md:${a}`, f.repoA, "Other body"]])]);
    let out = f.run(["conflicts"]).stdout;
    assert.ok(out.includes("#1") && out.includes("#2"), out);
    const proc = f.run(["edit", "2", "--file", "-"], { input: "Kept body\n", ok: false });
    assert.equal(proc.status, 2);
    assert.ok(proc.stderr.includes("prompt #1 is active"), proc.stderr);
    assert.equal(f.run(["show", "2", "--body"]).stdout, "Other body\n");
    assert.deepEqual(f.json(["versions", "2", "--json"]), {
      promptId: 2,
      current: f.json<{ current: unknown }>(["versions", "2", "--json"]).current,
      versions: [],
    });
    f.run(["archive", "2"]);
    out = f.run(["conflicts"]).stdout;
    assert.ok(out.includes("no conflicts"));
  }));

// --- project defaults -------------------------------------------------------------------

test("project defaults resolution order", () =>
  withFixture((f) => {
    f.run(["add", "-", "--task", "gh:owner-a/app#5"], { input: "Do the thing.\n" });
    assert.equal(f.json<Row[]>(["list", "--json"])[0]?.checkout, null);

    // No checkout anywhere yet.
    let proc = f.run(["launch", "1", "--harness", "claude", "--workspace", "beta", "--dry-run"], { ok: false });
    assert.ok(proc.stderr.includes("has no recorded checkout"), proc.stderr);

    f.writeConfig('[defaults]\nharness = "grok"\nworkspace = "alpha"\n');
    let out = f.run(["defaults", "set", "github:github.com/owner-a/app", "--checkout", f.repoB, "--harness", "opencode", "--workspace", "beta"]).stdout;
    assert.ok(out.includes("saved github:github.com/owner-a/app"), out);
    assert.ok(f.run(["defaults", "list"]).stdout.includes(`checkout:  ${f.repoB}`));
    // A task reference names the same project.
    assert.equal(f.json<{ project_key: string }[]>(["defaults", "list", "gh:owner-a/app#99", "--json"])[0]?.project_key, "github:github.com/owner-a/app");

    // Project defaults beat config defaults.
    out = f.run(["launch", "1", "--dry-run"]).stdout;
    assert.ok(out.includes("Workspace: beta (w2)"), out);
    assert.ok(out.includes(`Checkout:  ${f.repoB}`));
    assert.ok(out.includes("Harness:   opencode"));

    // Explicit options beat project defaults.
    out = f.run(["launch", "1", "--dry-run", "--harness", "claude", "--workspace", "alpha", "--cwd", f.repoA]).stdout;
    assert.ok(out.includes("Workspace: alpha (w1)") && out.includes("Harness:   claude") && out.includes(`Checkout:  ${f.repoA}`), out);

    // The saved prompt's own checkout beats the project default.
    f.run(["set-checkout", "1", f.repoA]);
    assert.ok(f.run(["launch", "1", "--dry-run"]).stdout.includes(`Checkout:  ${f.repoA}`));

    // Without a project harness, the config default applies.
    f.run(["defaults", "unset", "gh:owner-a/app", "--field", "harness"]);
    assert.ok(f.run(["launch", "1", "--dry-run"]).stdout.includes("Harness:   grok"));

    // start needs no --cwd when the project has a default checkout.
    out = f.run(["start", "gh:owner-a/app#7", "--dry-run"]).stdout;
    assert.ok(out.includes(`Checkout:  ${f.repoB}`) && out.includes("Workspace: beta (w2)"), out);
    // ...and still refuses to guess for a project without one.
    proc = f.run(["start", "gh:owner-z/other#1", "--dry-run"], { ok: false });
    assert.ok(proc.stderr.includes("no checkout: pass --cwd"), proc.stderr);

    // An ambiguous workspace is refused when saved.
    proc = f.run(["defaults", "set", "gh:owner-a/app", "--workspace", "dup"], { ok: false });
    assert.ok(proc.stderr.includes("ambiguous"));

    f.run(["defaults", "unset", "gh:owner-a/app"]);
    assert.ok(f.run(["defaults", "list"]).stdout.includes("no project defaults saved"));
    assert.deepEqual(f.tabCreates(), []);
  }));

test("a stored workspace that no longer resolves is an error, never the focused workspace", () =>
  withFixture((f) => {
    f.run(["add", "-", "--task", "gh:owner-a/app#5", "--checkout", f.repoA], { input: "Do the thing.\n" });
    f.run(["defaults", "set", "gh:owner-a/app", "--workspace", "beta", "--harness", "claude"]);
    // Another workspace is now also labelled "beta".
    f.writeState({
      workspaces: [
        { workspace_id: "w1", label: "alpha", focused: true },
        { workspace_id: "w2", label: "beta", focused: false },
        { workspace_id: "w5", label: "beta", focused: false },
      ],
    });
    let proc = f.run(["launch", "1"], { ok: false });
    assert.equal(proc.status, 2);
    assert.ok(proc.stderr.includes("saved default workspace \"beta\" for github:github.com/owner-a/app"), proc.stderr);
    assert.ok(proc.stderr.includes("ambiguous"));
    // Removed entirely: also an error naming the problem.
    f.writeState({ workspaces: [{ workspace_id: "w1", label: "alpha", focused: true }] });
    proc = f.run(["launch", "1"], { ok: false });
    assert.ok(proc.stderr.includes("no longer resolves") && proc.stderr.includes("no Herdr workspace"), proc.stderr);
    assert.deepEqual(f.tabCreates(), []);
    // doctor reports the stale default without changing anything.
    const doctor = f.run(["doctor", "--json"], { ok: false });
    assert.equal(doctor.status, 1);
    const report = JSON.parse(doctor.stdout) as { ok: boolean; projectDefaults: { workspaceOk: boolean }[] };
    assert.equal(report.ok, false);
    assert.equal(report.projectDefaults[0]?.workspaceOk, false);
  }));

// --- doctor -------------------------------------------------------------------------------

test("doctor reports missing harness and unreachable herdr without changing anything", () =>
  withFixture((f) => {
    const down = path.join(f.tmp, "herdr-down");
    fs.writeFileSync(down, "#!/bin/sh\necho 'cannot connect to the herdr server' >&2\nexit 1\n", { mode: 0o755 });
    const env = { SESSION_PROMPTS_HERDR: down, SESSION_PROMPTS_CLAUDE_BIN: "/nonexistent/claude" };
    const proc = f.run(["doctor"], { env });
    assert.ok(proc.stdout.includes("claude:   not found [override: /nonexistent/claude]"), proc.stdout);
    assert.ok(proc.stdout.includes("herdr:    not reachable"), proc.stdout);
    assert.ok(proc.stdout.includes("cannot connect to the herdr server"));
    assert.ok(proc.stdout.includes("(not created yet"));
    assert.ok(!fs.existsSync(f.db), "doctor must not create the database");
    const report = f.json<{
      herdr: { reachable: boolean };
      harnesses: { name: string; path: string | null }[];
      database: { exists: boolean };
    }>(["doctor", "--json"], { env });
    assert.equal(report.herdr.reachable, false);
    assert.equal(report.harnesses.find((h) => h.name === "claude")?.path, null);
    assert.ok(report.harnesses.find((h) => h.name === "opencode")?.path?.endsWith("/bin/opencode"));
    // Herdr missing entirely.
    const missing = f.json<{ herdr: { path: string | null; reachable: boolean } }>(["doctor", "--json"], { env: { SESSION_PROMPTS_HERDR: "/nonexistent/herdr" } });
    assert.equal(missing.herdr.path, null);
    // With a database and a reachable (fake) Herdr.
    f.run(["add", "-", "--task", "gh:owner-a/app#5"], { input: "x\n" });
    const ok = f.run(["doctor"]).stdout;
    assert.ok(ok.includes("schema 2") && ok.includes("1 prompts (1 active)"), ok);
    assert.ok(ok.includes("alpha (w1), beta (w2)"));
  }));

// --- migration ------------------------------------------------------------------------------

const V02_SCHEMA = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE tasks (key TEXT PRIMARY KEY, source TEXT NOT NULL, instance TEXT NOT NULL, project TEXT NOT NULL,
  task_id TEXT NOT NULL, path TEXT, title TEXT, status TEXT NOT NULL DEFAULT 'unknown', priority INTEGER,
  depends_on TEXT NOT NULL DEFAULT '[]', acceptance TEXT NOT NULL DEFAULT '[]', brief TEXT, url TEXT, checkout TEXT,
  origin TEXT NOT NULL DEFAULT 'source', fetched_at REAL NOT NULL);
CREATE TABLE batches (id INTEGER PRIMARY KEY, created_at REAL NOT NULL, note TEXT, source_name TEXT);
CREATE TABLE prompts (id INTEGER PRIMARY KEY, task_key TEXT NOT NULL, task_path TEXT, title TEXT, body TEXT NOT NULL,
  body_sha256 TEXT NOT NULL, checkout TEXT, priority INTEGER, endpoint TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')), batch_id INTEGER REFERENCES batches(id),
  created_at REAL NOT NULL, archived_at REAL, launched_at REAL __REPLY__);
CREATE INDEX prompts_task ON prompts(task_key, status);
CREATE TABLE launches (id INTEGER PRIMARY KEY, mode TEXT NOT NULL, prompt_id INTEGER REFERENCES prompts(id),
  task_keys TEXT NOT NULL DEFAULT '[]', harness TEXT NOT NULL, workspace_id TEXT, workspace_label TEXT, tab_id TEXT,
  pane_id TEXT, checkout TEXT, state TEXT NOT NULL, detail TEXT, prompt_text TEXT, created_at REAL NOT NULL,
  updated_at REAL NOT NULL);
INSERT INTO meta VALUES ('schema_version', '1');
`;
// body_sha256 that v0.2.0 (Python) stored for "Legacy body   \nline two\n" (computed with that release).
const LEGACY_HASH = "4837012b11a328de0876ceb37991537cb0cc71e1e848cd60c0ed172ee7e73b36";

function legacyDb(file: string, withReply: boolean, repo: string, bodyHash: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(V02_SCHEMA.replace("__REPLY__", withReply ? ", reply_language TEXT" : ""));
  db.prepare("INSERT INTO batches(id, created_at, note, source_name) VALUES (1, 1765000000.5, 'Legacy note', '/old/batch.md')").run();
  const cols = withReply ? ", reply_language" : "";
  const vals = withReply ? ", 'pt-BR'" : "";
  db.prepare(
    `INSERT INTO prompts(id, task_key, title, body, body_sha256, checkout, priority, status, batch_id, created_at${cols})
     VALUES (1, 'github:github.com/owner-a/app#3', 'Legacy', 'Legacy body   \nline two\n', ?, ?, 1, 'active', 1, 1765000000.5${vals})`,
  ).run(bodyHash, repo);
  db.prepare(
    `INSERT INTO launches(mode, prompt_id, task_keys, harness, workspace_id, workspace_label, tab_id, pane_id, checkout, state, created_at, updated_at)
     VALUES ('launch', 1, '["github:github.com/owner-a/app#3"]', 'claude', 'w2', 'beta', 'w2:t1', 'w2:p1', ?, 'confirmed', 1765000100.0, 1765000101.0)`,
  ).run(repo);
  db.prepare(
    `INSERT INTO tasks(key, source, instance, project, task_id, title, status, priority, fetched_at)
     VALUES ('github:github.com/owner-a/app#3', 'github', 'github.com', 'owner-a/app', '3', 'Legacy task', 'open', 1, 1765000000.0)`,
  ).run();
  db.close();
}

test("v0.1 and v0.2 databases are migrated in place and keep deduplicating", async () => {
  const { bodyHash } = await import("../src/core/store.ts");
  assert.equal(bodyHash("Legacy body   \nline two\n"), LEGACY_HASH);
  const hash = LEGACY_HASH;
  for (const withReply of [true, false]) {
    await withFixture((f) => {
      legacyDb(f.db, withReply, f.repoA, hash);
      const list = f.run(["list"]).stdout;
      assert.ok(list.includes("#1    active   P1  github:github.com/owner-a/app#3  Legacy"), list);
      const show = f.run(["show", "1"]).stdout;
      assert.ok(show.includes("Batch note:\n    Legacy note"));
      assert.ok(show.includes(withReply ? "Reply in:  pt-BR (saved prompt)" : "Reply in:  the language the person writes in (not set)"), show);
      assert.ok(f.run(["history"]).stdout.includes("ws=beta(w2) tab=w2:t1 pane=w2:p1 state=confirmed"));
      assert.ok(f.run(["next"]).stdout.includes("P1  github:github.com/owner-a/app#3  Legacy task  [prompts: #1; open;"));
      // Same text with different trailing whitespace is recognised as the stored prompt.
      const again = f.run(["add", "-", "--task", "gh:owner-a/app#3"], { input: "Legacy body\nline two   \n" }).stdout;
      assert.ok(again.includes("skipped: identical prompt already stored as #1"), again);
      const db = new DatabaseSync(f.db, { readOnly: true });
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
      assert.ok(tables.includes("prompt_versions") && tables.includes("project_defaults"), tables.join(","));
      const cols = (db.prepare("PRAGMA table_info(prompts)").all() as { name: string }[]).map((c) => c.name);
      assert.ok(cols.includes("reply_language"));
      assert.equal((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value, "2");
      db.close();
      // Edits work on a migrated database.
      f.run(["edit", "1", "--file", "-"], { input: "New legacy body\n" });
      assert.ok(f.run(["versions", "1"]).stdout.includes("Legacy"));
    });
  }
});

// --- update ------------------------------------------------------------------------------------

interface FakeRelease {
  url: string;
  hits: string[];
  close: () => Promise<void>;
}

async function fakeReleaseServer(latest: string, installer: string): Promise<FakeRelease> {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    if (req.url === "/acme/tool/releases/latest") {
      res.writeHead(302, { Location: `/acme/tool/releases/tag/${latest}` });
      res.end();
      return;
    }
    if (req.url === `/acme/tool/releases/download/${latest}/session-prompts-installer.sh`) {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(installer);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, hits, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

function runAsync(cli: string, args: string[], env: Record<string, string>, cwd: string): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(cli, args, { env, cwd, encoding: "utf8", timeout: 60_000 }, (error, stdout, stderr) => {
      const status = error ? (typeof error.code === "number" ? error.code : 1) : 0;
      resolve({ status, stdout, stderr });
    });
  });
}

/** A non-Git copy of the toolkit reporting `version` (like an installed release). */
function installedCopy(dir: string, version: string): string {
  const dest = path.join(dir, `release-v${version}`);
  for (const item of ["bin", "src", "templates", "package.json"]) {
    fs.cpSync(path.join(TOOLKIT, item), path.join(dest, item), { recursive: true });
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(dest, "package.json"), "utf8")) as { version: string };
  pkg.version = version;
  fs.writeFileSync(path.join(dest, "package.json"), JSON.stringify(pkg, null, 2));
  return dest;
}

test("update --check reads the latest release from the redirect (local fake server)", async () => {
  const f = new Fixture();
  const server = await fakeReleaseServer("v99.1.0", "#!/bin/sh\nexit 0\n");
  try {
    const env = { ...f.env, SESSION_PROMPTS_RELEASE_BASE: server.url };
    const proc = await runAsync(CLI, ["update", "--check", "--repo", "acme/tool"], env, f.outside);
    assert.equal(proc.status, 0, proc.stderr);
    assert.ok(proc.stdout.includes("latest:    v99.1.0 (acme/tool)"), proc.stdout);
    assert.ok(proc.stdout.includes("update available"));
    assert.ok(proc.stdout.includes("Git checkout"), proc.stdout); // this test runs the repo copy
    assert.deepEqual(server.hits, ["HEAD /acme/tool/releases/latest"]);
    // Running the update itself from a Git checkout is refused, before any download.
    const refused = await runAsync(CLI, ["update", "--repo", "acme/tool"], env, f.outside);
    assert.equal(refused.status, 2);
    assert.ok(refused.stderr.includes("running from a Git checkout"), refused.stderr);
    assert.equal(server.hits.length, 1);
    // A missing release redirect is a clear error.
    const bad = await runAsync(CLI, ["update", "--check", "--repo", "acme/none"], env, f.outside);
    assert.equal(bad.status, 2);
    assert.ok(bad.stderr.includes("could not find the latest release"), bad.stderr);
  } finally {
    await server.close();
    f.cleanup();
  }
});

test("update downloads and runs the newer release installer, with --skills when linked", async () => {
  const f = new Fixture();
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sp-update-")));
  const mark = path.join(tmp, "installer-ran");
  const installer = `#!/bin/sh\ntag='v99.1.0'\nprintf '%s\\n' "$*" > '${mark}'\n`;
  const server = await fakeReleaseServer("v99.1.0", installer);
  try {
    const copy = installedCopy(tmp, "0.0.1");
    const cli = path.join(copy, "bin", "session-prompts");
    const home = path.join(tmp, "home");
    fs.mkdirSync(path.join(home, ".agents", "skills"), { recursive: true });
    fs.symlinkSync("/x/share/session-prompts/releases/current/skills/session-prompts", path.join(home, ".agents", "skills", "session-prompts"));
    const env = { ...f.env, HOME: home, SESSION_PROMPTS_RELEASE_BASE: server.url, SESSION_PROMPTS_RELEASE_REPO: "acme/tool" };
    let proc = await runAsync(cli, ["update", "--check"], env, f.outside);
    assert.ok(proc.stdout.includes("running:   v0.0.1") && !proc.stdout.includes("Git checkout"), proc.stdout);
    proc = await runAsync(cli, ["update"], env, f.outside);
    assert.equal(proc.status, 0, proc.stderr);
    assert.ok(proc.stdout.includes("Updated from v0.0.1 to v99.1.0"), proc.stdout);
    assert.equal(fs.readFileSync(mark, "utf8").trim(), "--skills");
    // Same version: nothing is downloaded or run.
    fs.rmSync(mark);
    const same = installedCopy(tmp, "99.1.0");
    proc = await runAsync(path.join(same, "bin", "session-prompts"), ["update"], env, f.outside);
    assert.ok(proc.stdout.includes("already the latest release"), proc.stdout);
    assert.ok(!fs.existsSync(mark));
  } finally {
    await server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    f.cleanup();
  }
});

// --- typed operations API ------------------------------------------------------------------------

test("operations API returns structured validation errors and plain data", async () => {
  const f = new Fixture();
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(f.env)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  try {
    const ops = await import("../src/core/operations.ts");
    const result = await ops.resolveLaunchPlan(
      { taskRef: "gh:owner-a/app#1", harness: "claude", workspace: "beta", checkout: path.join(f.tmp, "missing") },
      { db: f.db },
    );
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.deepEqual(
        result.errors.map((e) => e.code),
        ["checkout_invalid"],
      );
    }
    process.env["SESSION_PROMPTS_CLAUDE_BIN"] = "/nonexistent/claude";
    const both = await ops.resolveLaunchPlan({ taskRef: "gh:owner-a/app#1", workspace: "beta", harness: "claude" }, { db: f.db });
    assert.ok(!both.ok && both.errors.map((e) => e.code).join(",") === "harness_missing,checkout_missing", JSON.stringify(both));
    delete process.env["SESSION_PROMPTS_CLAUDE_BIN"];
    const ambiguous = await ops.resolveLaunchPlan({ taskRef: "gh:owner-a/app#1", workspace: "dup", harness: "claude", checkout: f.repoA }, { db: f.db });
    assert.ok(!ambiguous.ok && ambiguous.errors[0]?.code === "workspace_ambiguous");

    const imported = ops.savePrompt({ taskRef: "gh:owner-a/app#1", body: "API body", checkout: f.repoA }, { db: f.db });
    assert.equal(imported.added, 1);
    const plan = await ops.resolveLaunchPlan({ promptId: 1, harness: "claude", workspace: "beta" }, { db: f.db });
    assert.ok(plan.ok);
    if (plan.ok) {
      assert.deepEqual(plan.plan.workspace, { id: "w2", label: "beta", focused: false });
      assert.equal(plan.plan.checkoutSource, "prompt");
      assert.equal(plan.plan.prompt, "API body\n\nReply to the user in the language they write in.\n");
      assert.deepEqual(JSON.parse(JSON.stringify(plan.plan)), plan.plan); // JSON-serialisable
      const report = await ops.launch(plan.plan, { confirmTimeout: 10 }, { db: f.db });
      assert.equal(report.startup, "confirmed", report.detail);
      assert.equal(report.exitCode, 0);
      assert.equal(ops.listLaunches({}, { db: f.db })[0]?.state, "confirmed");
    }
    assert.throws(() => ops.getPrompt(42, { db: f.db }), (e: unknown) => (e as { code?: string }).code === "not_found");
    const next = ops.nextWork({ db: f.db });
    assert.equal(next.unknown[0]?.taskKey, "github:github.com/owner-a/app#1");
    assert.deepEqual(
      ops.listProjects({ db: f.db }).map((p) => p.projectKey),
      ["github:github.com/owner-a/app"],
    );
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
    f.cleanup();
  }
});
