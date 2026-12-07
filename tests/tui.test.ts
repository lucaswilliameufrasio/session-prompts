/**
 * TUI tests: the real app (src/tui/app.ts) driven headlessly with tui's createTestApp,
 * against a temporary database and the fake Herdr/harness from tests/fakes. Launches here
 * are SIMULATED: no real Herdr tab or agent session is opened.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { createTestApp } from "tui";

import * as ops from "../src/core/operations.ts";
import { createTuiApp } from "../src/tui/app.ts";
import { type Fixture, mdTask, withFixture } from "./helpers.ts";

type TestApp = ReturnType<typeof createTestApp>;

function withEnv<T>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  return fn().finally(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  });
}

function open(f: Fixture, columns = 200, rows = 40): TestApp {
  const app = createTestApp({ columns, rows, ...createTuiApp({ ctx: { db: f.db }, onQuit: () => {}, confirmTimeout: 8 }) });
  app.settle();
  return app;
}

function screen(app: TestApp): string {
  app.settle();
  return app.screen().join("\n");
}

async function waitFor(app: TestApp, needle: string | RegExp, timeoutMs = 20_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const text = screen(app);
    if (typeof needle === "string" ? text.includes(needle) : needle.test(text)) {
      return text;
    }
    if (Date.now() > deadline) {
      assert.fail(`timed out waiting for ${String(needle)}; screen:\n${text}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function seedPrompt(f: Fixture, body = "First line\n  indented 'quoted' $HOME\nlast line"): number {
  const result = ops.savePrompt({ taskRef: "gh:owner-a/app#7", body, checkout: f.repoA, title: "Fix login" }, { db: f.db });
  return result.results[0]!.promptId;
}

/** With the focus on the review's Workspace row, pick the workspace with this id. */
async function pickWorkspace(app: TestApp, id: string): Promise<void> {
  await waitFor(app, "Workspace");
  for (let i = 0; i < 8; i++) {
    if (new RegExp(`‹[^›]*\\(${id}\\)`).test(screen(app))) {
      return;
    }
    app.press("right");
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  assert.fail(`could not select workspace ${id}:\n${screen(app)}`);
}

test("tui: list, search, project filter, detail, multiline edit with history, archive/restore", () =>
  withFixture(async (f) => {
    await withEnv(f.env, async () => {
      const id = seedPrompt(f);
      ops.savePrompt({ taskRef: "gh:owner-b/other#1", body: "Other body", checkout: f.repoB, title: "Other task" }, { db: f.db });
      const app = open(f);
      let text = screen(app);
      assert.ok(text.includes("Fix login") && text.includes("Other task"), text);

      app.press("/");
      app.type("login");
      text = screen(app);
      assert.ok(text.includes("Fix login") && !text.includes("Other task"), text);
      app.press("escape");
      assert.ok(screen(app).includes("Other task"));

      app.press("p"); // first project filter
      text = screen(app);
      assert.ok(/project: github:github\.com\/owner-[ab]\/\w+/.test(text), text);
      app.press("p");
      app.press("p"); // back to all
      assert.ok(screen(app).includes("project: all"));

      // open the prompt (it is the first row) and edit it
      app.press("enter");
      text = await waitFor(app, `#${id} Fix login`);
      assert.ok(text.includes("indented 'quoted' $HOME"), text);
      app.press("e");
      await waitFor(app, "Edit #");
      app.type(" (edited)");
      app.press("shift+enter");
      app.type("added line");
      app.press("ctrl+s");
      text = await waitFor(app, "prior text kept as v1");
      assert.ok(text.includes("added line"), text);
      const detail = ops.getPrompt(id, { db: f.db });
      assert.ok(detail.prompt.body.includes("last line (edited)\nadded line"), detail.prompt.body);
      assert.equal(detail.versions, 1);

      // version history keeps the prior text and can restore it
      app.press("v");
      text = await waitFor(app, "Versions of #");
      assert.ok(text.includes("v1") && text.includes("last line"), text);
      app.press("R");
      assert.ok(screen(app).includes("Restore v1"));
      app.press("y");
      await waitFor(app, "Restored v1");
      assert.equal(ops.getPrompt(id, { db: f.db }).prompt.body.includes("added line"), false);
      assert.equal(ops.listVersions(id, { db: f.db }).versions.length, 2);

      // archive with inline confirmation, then restore from the archived filter
      app.press("a");
      assert.ok(screen(app).includes(`Archive #${id}?`));
      app.press("y");
      await waitFor(app, `Archived #${id}`);
      assert.equal(ops.getPrompt(id, { db: f.db }).prompt.status, "archived");
      app.press("escape");
      assert.ok(!screen(app).includes("Fix login"));
      app.press("s"); // archived
      assert.ok(screen(app).includes("Fix login"));
      app.press("a");
      app.press("y");
      await waitFor(app, `Restored #${id}`);
      assert.equal(ops.getPrompt(id, { db: f.db }).prompt.status, "active");
    });
  }));

test("tui: new multiline prompt is saved through the shared core and seen by the CLI", () =>
  withFixture(async (f) => {
    await withEnv(f.env, async () => {
      const app = open(f);
      app.press("N");
      await waitFor(app, "New prompt");
      app.type("gh:owner-a/app#9");
      app.press("tab");
      app.type(f.repoA);
      app.press("tab");
      app.type("Add cache");
      app.press("tab");
      app.type("Step one");
      app.press("shift+enter");
      app.type("Step two with \"quotes\"");
      app.press("ctrl+s");
      await waitFor(app, "Saved prompt #1");
      const shown = f.run(["show", "1", "--body"]).stdout;
      assert.equal(shown, 'Step one\nStep two with "quotes"\n');
    });
  }));

test("tui: saved launch uses the selected non-focused workspace, harness, checkout and exact prompt", () =>
  withFixture(async (f) => {
    await withEnv(f.env, async () => {
      const body = "Line A\n  'single' \"double\" $HOME `tick`\n-- last";
      const id = seedPrompt(f, body);
      const app = open(f);
      app.press("l");
      await waitFor(app, "Review launch");
      app.press("right"); // Harness: claude (no default configured)
      app.press("down"); // -> Workspace
      await pickWorkspace(app, "w2"); // w1 (alpha) is the focused workspace in the fake Herdr
      let text = await waitFor(app, "beta (w2) · not the focused one");
      assert.ok(/\$ \S*claude\b/.test(text), text);
      app.press("up"); // back to Harness
      app.press("right"); // claude -> opencode
      text = await waitFor(app, /\$ \S*opencode\b/);
      app.press("down"); // Workspace row: Enter launches from a non-text row
      app.press("enter");
      text = await waitFor(app, /Startup (confirmed|not confirmed|failed)/);
      assert.ok(text.includes("Startup confirmed"), text);
      assert.ok(text.includes("Workspace beta (w2)"), text);
      assert.ok(text.includes(`Checkout  ${f.repoA}`), text);
      assert.ok(text.includes("Harness   opencode"), text);
      const create = f.tabCreates()[0]!;
      assert.ok(create.includes("w2"), String(create));
      const run = f.harnessRuns().at(-1)!;
      assert.equal(run.cwd, f.repoA);
      assert.equal(path.basename(run.argv[0]!), "opencode");
      assert.ok(run.argv.at(-1)!.startsWith(`${body}\n`), JSON.stringify(run.argv));
      assert.equal(f.tabCreates().length, 1);
      void id;
    });
  }));

test("tui: direct start, ambiguous stored workspace, missing harness, failure after tab creation", () =>
  withFixture(async (f) => {
    const taskFile = path.join(f.repoA, "tasks", "T-3.md");
    fs.writeFileSync(taskFile, mdTask("T-3", "Direct task", "ready", "P2"));
    await withEnv({ ...f.env, SESSION_PROMPTS_GROK_BIN: path.join(f.tmp, "missing-grok") }, async () => {
      // A stored project default that stops resolving uniquely is reported, never replaced by the focused one.
      await ops.setDefaults(`md:${taskFile}`, { workspace: "beta", checkout: f.repoA }, { db: f.db });
      f.writeState({
        workspaces: [
          { workspace_id: "w1", label: "alpha", focused: true },
          { workspace_id: "w2", label: "beta", focused: false },
          { workspace_id: "w5", label: "beta", focused: false },
        ],
      });
      const app = open(f);
      app.press("3");
      await waitFor(app, "Start a delivery session now");
      app.type(`md:${taskFile}`);
      app.press("enter");
      let text = await waitFor(app, "Review direct start");
      app.press("right"); // Harness: claude; only then is Herdr asked about the stored workspace
      text = await waitFor(app, /no\s+longer\s+resol/i);
      assert.equal(f.tabCreates().length, 0);

      app.press("down");
      await pickWorkspace(app, "w5");
      text = await waitFor(app, "beta (w5) · not the focused one");
      assert.ok(!/no\s+longer\s+resol/i.test(text), text);

      // missing harness binary: choose grok (its override points at a missing file)
      app.press("up");
      app.press("right"); // opencode
      app.press("right"); // grok
      text = await waitFor(app, /grok/);
      text = await waitFor(app, /✕ .*(not found|missing|harness)/i);
      app.press("down");
      app.press("enter");
      assert.equal(f.tabCreates().length, 0, "must not launch with a problem");
      app.press("up");
      app.press("left");
      app.press("left"); // back to claude
      await waitFor(app, /\$ \S*claude\b/);

      // startup fails after the tab exists: the tab is shown, no second tab, no relaunch
      process.env["FAKE_HARNESS_EXIT"] = "1";
      app.press("down");
      app.press("enter");
      text = await waitFor(app, /Startup (failed|not confirmed)/);
      assert.ok(text.includes("Tab created"), text);
      assert.ok(text.includes("Do not launch again"), text);
      assert.equal(f.tabCreates().length, 1);
      delete process.env["FAKE_HARNESS_EXIT"];
      app.press("escape");
      assert.equal(f.tabCreates().length, 1);
    });
  }));

test("tui: narrow and tiny terminals stay usable", () =>
  withFixture(async (f) => {
    await withEnv(f.env, async () => {
      seedPrompt(f);
      const narrow = open(f, 64, 18);
      const text = screen(narrow);
      assert.ok(text.includes("Fix login"), text);
      assert.ok(text.includes("? help") || text.includes("q quit"), text);
      const tiny = open(f, 40, 10);
      assert.ok(screen(tiny).includes("Terminal too small"));
    });
  }));
