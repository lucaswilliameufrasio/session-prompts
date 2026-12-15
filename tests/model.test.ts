/**
 * Tests for the per-launch model option: `--model` for start/launch/exec/generate,
 * validation per harness (verified against each harness's own --help), launch history,
 * the saved per-project default and prompt deduplication being untouched.
 * Synthetic fixtures only; Herdr and the harnesses are fakes.
 */

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { LAUNCHED, TRICKY, withFixture } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

function seed(f: Fixture): string {
  const [a] = f.twoT1Tasks();
  f.run(["import", f.batch([[`md:${a}`, f.repoA, TRICKY.replace(/\n+$/, "")]])]);
  return a;
}

test("exec --dry-run puts --model at the harness's own flag position, per harness", () =>
  withFixture((f) => {
    seed(f);
    const argv = (harness: string, ...extra: string[]): string[] =>
      f.json<{ argv: string[] }>(["exec", "1", "--harness", harness, "--dry-run", ...extra]).argv.map((a, i, all) => (i === all.length - 1 ? "<prompt>" : a));
    const tail = (list: string[]) => list.slice(1);
    assert.deepEqual(tail(argv("claude", "--model", "opus")).slice(0, 2), ["--model", "opus"]);
    assert.equal(argv("claude", "--model", "opus").at(-1), "<prompt>");
    assert.deepEqual(tail(argv("grok", "--model", "grok-4")), ["--model", "grok-4", "<prompt>"]);
    assert.deepEqual(tail(argv("antigravity", "--model", "gemini-4-neon-high")), ["--model", "gemini-4-neon-high", "--prompt-interactive", "<prompt>"]);
    // Without --model nothing changes.
    assert.ok(!argv("claude").includes("--model"));
    assert.deepEqual(tail(argv("antigravity")), ["--prompt-interactive", "<prompt>"]);
    assert.equal(f.json<{ argv: string[] }>(["exec", "1", "--harness", "claude", "--model", "opus", "--dry-run"]).argv.at(-1), LAUNCHED);
  }));

test("opencode has no interactive model flag: refused with exit 2, nothing created", () =>
  withFixture((f) => {
    seed(f);
    for (const cmd of [["exec", "1", "--harness", "opencode", "--model", "p/m"], ["launch", "1", "--harness", "opencode", "--model", "p/m", "--workspace", "beta"]]) {
      const proc = f.run([...cmd, "--dry-run"], { ok: false });
      assert.equal(proc.status, 2, proc.stderr);
      assert.ok(proc.stderr.includes("has no model option"), proc.stderr);
    }
    const real = f.run(["launch", "1", "--harness", "opencode", "--model", "p/m", "--workspace", "beta"], { ok: false });
    assert.equal(real.status, 2);
    assert.deepEqual(f.tabCreates(), []);
    assert.deepEqual(f.harnessRuns(), []);
    assert.equal(f.run(["history"]).stdout.trim(), "");
  }));

test("a model that could be read as an option or is not one token is refused", () =>
  withFixture((f) => {
    seed(f);
    for (const bad of ["--help", "-x", "two words", "tab\tchar"]) {
      const proc = f.run(["exec", "1", "--harness", "claude", `--model=${bad}`, "--dry-run"], { ok: false });
      assert.equal(proc.status, 2, `${bad}: ${proc.stderr}`);
      assert.ok(proc.stderr.includes("invalid model"), proc.stderr);
    }
  }));

test("launch records the model in history and show, keeps the prompt text and its dedup", () =>
  withFixture((f) => {
    const a = seed(f);
    const plain = f.run(["launch", "1", "--harness", "claude", "--workspace", "beta", "--model", "opus", "--dry-run"]).stdout;
    assert.ok(plain.includes("Model:     opus"), plain);
    assert.ok(/Command:   \S+\/claude --model opus --name \S+/.test(plain) && plain.includes("<the prompt below>"), plain);
    const run = f.run(["launch", "1", "--harness", "claude", "--workspace", "beta", "--model", "opus"]);
    assert.ok(run.stdout.includes("Model:      opus") && run.stdout.includes("confirmed"), run.stdout);
    const launched = f.harnessRuns()[0];
    assert.deepEqual(launched?.argv.slice(1, 3), ["--model", "opus"]);
    assert.equal(launched?.argv.at(-1), LAUNCHED);
    assert.ok(f.run(["history"]).stdout.includes("claude   model=opus "), f.run(["history"]).stdout);
    assert.equal(f.json<{ model: string | null }[]>(["history", "--json"])[0]?.model, "opus");
    assert.ok(f.run(["show", "1"]).stdout.includes("claude model=opus ws=beta"));
    // A launch without a model records none.
    f.run(["launch", "1", "--harness", "claude", "--workspace", "beta"]);
    assert.equal(f.json<{ model: string | null }[]>(["history", "--json"])[0]?.model, null);
    // The saved prompt is unchanged and still deduplicates.
    assert.equal(f.run(["show", "1", "--body"]).stdout, TRICKY);
    const again = f.run(["add", "-", "--task", `md:${a}`], { input: TRICKY }).stdout;
    assert.ok(again.includes("skipped: identical prompt already stored as #1"), again);
  }));

test("start and generate accept --model", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    const start = f.run(["start", `md:${a}`, "--cwd", f.repoA, "--harness", "grok", "--workspace", "beta", "--model", "grok-4"]);
    assert.ok(start.stdout.includes("Model:      grok-4"), start.stdout);
    assert.deepEqual(f.harnessRuns()[0]?.argv.slice(1, 3), ["--model", "grok-4"]);
    const gen = f.run(["generate", `md:${a}`, "--harness", "antigravity", "--workspace", "beta", "--model", "gemini-4-neon-high"]);
    assert.ok(gen.stdout.includes("Model:      gemini-4-neon-high"), gen.stdout);
    const runs = f.harnessRuns();
    assert.ok(runs.some((r) => r.argv.slice(1, 4).join(" ") === "--model gemini-4-neon-high --prompt-interactive"));
    const refused = f.run(["generate", `md:${a}`, "--harness", "opencode", "--workspace", "beta", "--model", "x", "--dry-run"], { ok: false });
    assert.equal(refused.status, 2);
  }));

test("a saved default model applies only with its own harness and is cleared with it", () =>
  withFixture((f) => {
    seed(f);
    // A model needs a harness (a model id belongs to one harness).
    let proc = f.run(["defaults", "set", "md:local/x", "--model", "opus"], { ok: false });
    assert.equal(proc.status, 2, proc.stderr);
    assert.ok(proc.stderr.includes("needs a default harness"), proc.stderr);
    proc = f.run(["defaults", "set", "gh:owner-a/app", "--harness", "opencode", "--model", "p/m"], { ok: false });
    assert.equal(proc.status, 2);
    assert.ok(proc.stderr.includes("has no model option"));

    const set = f.run(["defaults", "set", "gh:owner-a/app", "--harness", "claude", "--model", "opus"]).stdout;
    assert.ok(set.includes("model:     opus"), set);
    // The defaults belong to the project of a gh task, so launch a gh prompt.
    f.run(["add", "-", "--task", "gh:owner-a/app#3"], { input: "Prompt for the gh task\n" });
    const id = f.json<{ id: number; task_key: string }[]>(["list", "--json"]).find((r) => r.task_key.endsWith("owner-a/app#3"))?.id as number;
    f.run(["set-checkout", String(id), f.repoA]);
    const dry = f.run(["launch", String(id), "--workspace", "beta", "--dry-run"]).stdout;
    assert.ok(dry.includes("Harness:   claude") && dry.includes("Model:     opus"), dry);
    // Another harness never inherits the saved id.
    const other = f.run(["launch", String(id), "--harness", "grok", "--workspace", "beta", "--dry-run"]).stdout;
    assert.ok(other.includes("Model:     harness default"), other);
    // An explicit --model wins.
    assert.ok(f.run(["launch", String(id), "--model", "sonnet", "--workspace", "beta", "--dry-run"]).stdout.includes("Model:     sonnet"));
    // Changing the harness clears the saved model (and says so).
    const changed = f.run(["defaults", "set", "gh:owner-a/app", "--harness", "grok"]).stdout;
    assert.ok(changed.includes("saved default model was cleared") && changed.includes("model:     -"), changed);
    // unset --field model keeps the harness.
    f.run(["defaults", "set", "gh:owner-a/app", "--model", "grok-4"]);
    const unset = f.run(["defaults", "unset", "gh:owner-a/app", "--field", "model"]).stdout;
    assert.ok(unset.includes("harness:   grok") && unset.includes("model:     -"), unset);
  }));

test("a database from before the model column is migrated in place", () =>
  withFixture((f) => {
    seed(f);
    f.run(["launch", "1", "--harness", "claude", "--workspace", "beta", "--model", "opus"]);
    const db = new DatabaseSync(f.db, { readOnly: true });
    const cols = (table: string): string[] => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    assert.ok(cols("launches").includes("model") && cols("project_defaults").includes("model"));
    assert.equal((db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }).value, "3");
    db.close();
    // Simulate a v0.3 database: drop the columns and the version, then use the CLI again.
    const w = new DatabaseSync(f.db);
    w.exec("ALTER TABLE launches DROP COLUMN model; ALTER TABLE project_defaults DROP COLUMN model; UPDATE meta SET value = '2' WHERE key = 'schema_version'");
    w.close();
    assert.ok(f.run(["history"]).stdout.includes("state=confirmed"));
    f.run(["launch", "1", "--harness", "claude", "--workspace", "beta", "--model", "haiku"]);
    assert.equal(f.json<{ model: string | null }[]>(["history", "--json"])[0]?.model, "haiku");
  }));
