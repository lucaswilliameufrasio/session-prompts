/**
 * End-to-end tests for session-prompts (port of the v0.2.0 tests/test_toolkit.py).
 *
 * Every test runs the real CLI as a subprocess from a temporary directory
 * OUTSIDE the toolkit, against two synthetic Git repositories and a temporary
 * SQLite database. Herdr, gh and the harnesses are FAKES (see tests/fakes):
 * these are simulated launcher tests, not real Herdr verification.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { between, FAKES, LAUNCHED, mdTask, TOOLKIT, TRICKY, withFixture } from "./helpers.ts";

interface Row {
  id: number;
  task_key: string;
  reply_language: string | null;
}

// --- identity, import, dedup, conflicts -------------------------------------

test("identical visible ids stay distinct", () =>
  withFixture((f) => {
    const [a, b] = f.twoT1Tasks();
    const file = f.batch([
      [`md:${a}`, f.repoA, "Prompt A"],
      [`md:${b}`, f.repoB, "Prompt B"],
      ["gh:owner-a/app#1", f.repoA, "GH A"],
      ["gh:owner-b/app#1", f.repoB, "GH B"],
    ]);
    const out = f.run(["import", file]).stdout;
    assert.match(out, /4 added, 0 skipped/);
    const rows = f.json<Row[]>(["list", "--json"]);
    const keys = new Set(rows.map((r) => r.task_key));
    assert.equal(keys.size, 4);
    assert.ok(keys.has(`markdown:local/${f.repoA.replace(/^\/+/, "")}#T-1`));
    assert.ok([...keys].some((k) => k.endsWith("repo-a#T-1")));
    assert.ok([...keys].some((k) => k.endsWith("repo-b#T-1")));
    assert.ok(keys.has("github:github.com/owner-a/app#1"));
    assert.ok(keys.has("github:github.com/owner-b/app#1"));
    assert.ok(!out.includes("CONFLICT"));
  }));

test("reimport is deduplicated and batch note kept", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    const file = f.batch([[`md:${a}`, f.repoA, "Same prompt\nline 2"]]);
    assert.match(f.run(["import", file]).stdout, /1 added/);
    const again = f.run(["import", file]).stdout;
    assert.ok(again.includes("nothing new: 0 added, 1 skipped"));
    assert.ok(again.includes("identical prompt already stored"));
    // Same body from stdin with trailing whitespace differences is still identical.
    const out = f.run(["add", "-", "--task", `md:${a}`], { input: "Same prompt   \nline 2\n\n" }).stdout;
    assert.ok(out.includes("skipped"));
    assert.equal(f.json<Row[]>(["list", "--json"]).length, 1);
    assert.ok(f.run(["show", "1"]).stdout.includes("Order: A then B."));
  }));

test("conflicting prompts are kept until archived", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    f.run(["import", f.batch([[`md:${a}`, f.repoA, "First version"]])]);
    const out = f.run(["import", f.batch([[`md:${a}`, f.repoA, "Second version"]])]).stdout;
    assert.ok(out.includes("CONFLICT"));
    assert.equal(f.json<Row[]>(["list", "--json"]).length, 2);
    assert.ok(f.run(["next"]).stdout.includes("CONFLICTS"));
    f.run(["archive", "1"]);
    assert.ok(!f.run(["next"]).stdout.includes("CONFLICTS"));
    assert.deepEqual(
      f.json<Row[]>(["list", "--json"]).map((r) => r.id),
      [2],
    );
    assert.equal(f.json<Row[]>(["list", "--all", "--json"]).length, 2);
    assert.ok(f.run(["unarchive", "1"]).stdout.includes("CONFLICT"));
  }));

test("show body and command", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    f.run(["import", f.batch([[`md:${a}`, f.repoA, TRICKY.replace(/\n+$/, "")]])]);
    assert.equal(f.run(["show", "1", "--body"]).stdout, TRICKY);
    const cmd = f.run(["show", "1", "--command", "--harness", "claude", "--workspace", "beta"]).stdout;
    assert.ok(cmd.includes("session-prompts launch 1 --harness claude --workspace beta"));
    assert.ok(cmd.includes("session-prompts exec 1 --harness claude"));
  }));

test("database inside git is refused", () =>
  withFixture((f) => {
    const proc = f.run(["list"], { env: { SESSION_PROMPTS_DB: path.join(f.repoA, "prompts.db") }, ok: false });
    assert.equal(proc.status, 2);
    assert.ok(proc.stderr.includes("inside a Git work tree"));
  }));

// --- launching (simulated Herdr) ------------------------------------------------

test("start with empty store routes to selected workspace", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    const proc = f.run(["start", `md:${a}`, "--cwd", f.repoA, "--harness", "claude", "--workspace", "beta", "--endpoint", "pr"]);
    assert.ok(proc.stdout.includes("Startup:           confirmed"), proc.stdout);
    assert.ok(proc.stdout.includes("Workspace:  beta (w2)"));
    const creates = f.tabCreates();
    assert.equal(creates.length, 1);
    const create = creates[0] as string[];
    assert.equal(create[create.indexOf("--workspace") + 1], "w2"); // not the focused w1
    assert.equal(create[create.indexOf("--cwd") + 1], f.repoA);
    assert.ok(f.herdrCalls().some((c) => c[0] === "tab" && c[1] === "get"));
    const runs = f.harnessRuns();
    assert.equal(runs.length, 1);
    assert.equal(runs[0]?.cwd, f.repoA);
    const kickoff = runs[0]?.argv.at(-1) as string;
    assert.ok(kickoff.includes("markdown:local"));
    assert.ok(kickoff.includes(f.repoA));
    assert.ok(kickoff.includes("Authorized delivery endpoint: **pr**"));
    assert.ok(kickoff.includes("A green\n   build or test suite alone does not prove any criterion"));
    assert.deepEqual(f.json(["list", "--json"]), []); // nothing saved
  }));

test("launch by workspace id preserves multiline prompt", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    f.run(["import", f.batch([[`md:${a}`, f.repoA, TRICKY.replace(/\n+$/, "")]])]);
    const proc = f.run(["launch", "1", "--harness", "opencode", "--workspace", "w2"]);
    assert.ok(proc.stdout.includes("Startup:           confirmed"), proc.stdout);
    const argv = f.harnessRuns()[0]?.argv as string[];
    assert.deepEqual(argv.slice(1, 3), [f.repoA, "--prompt"]);
    assert.equal(argv[3], LAUNCHED); // exact: spaces, quotes, $, backslash, backticks, newlines
    assert.ok(f.run(["list"]).stdout.includes("launched=20"));
    assert.ok(f.run(["history"]).stdout.includes("state=confirmed"));
  }));

test("grok and antigravity harnesses", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    f.run(["import", f.batch([[`md:${a}`, f.repoA, TRICKY.replace(/\n+$/, "")]])]);
    const cases: [string, string[]][] = [
      ["grok", ["grok"]],
      ["antigravity", ["agy", "--prompt-interactive"]],
      ["agy", ["agy", "--prompt-interactive"]],
    ];
    for (const [harness, expected] of cases) {
      const proc = f.run(["launch", "1", "--harness", harness, "--workspace", "beta"]);
      assert.ok(proc.stdout.includes("Startup:           confirmed"), proc.stdout);
      let argv = f.harnessRuns().at(-1)?.argv as string[];
      argv = argv.slice(argv.findIndex((x) => path.basename(x) === expected[0]));
      assert.deepEqual([path.basename(argv[0] as string), ...argv.slice(1, -1)], expected);
      assert.equal(argv.at(-1), LAUNCHED);
      for (const name of fs.readdirSync(f.harnessLog).filter((n) => n.endsWith(".json"))) {
        fs.renameSync(path.join(f.harnessLog, name), path.join(f.harnessLog, name.replace(/\.json$/, ".done")));
      }
    }
  }));

test("ambiguous and missing workspace create no tab", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    let proc = f.run(["start", `md:${a}`, "--cwd", f.repoA, "--harness", "claude", "--workspace", "dup"], { ok: false });
    assert.equal(proc.status, 2);
    assert.ok(proc.stderr.includes("ambiguous"));
    assert.ok(proc.stderr.includes("w3"));
    proc = f.run(["start", `md:${a}`, "--cwd", f.repoA, "--harness", "claude", "--workspace", "nope"], { ok: false });
    assert.ok(proc.stderr.includes("no Herdr workspace"));
    assert.deepEqual(f.tabCreates(), []);
    // An exact id still works even when the label is ambiguous.
    assert.ok(f.run(["start", `md:${a}`, "--cwd", f.repoA, "--harness", "claude", "--workspace", "w4"]).stdout.includes("confirmed"));
  }));

test("missing harness and checkout fail before any tab", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    let proc = f.run(["start", `md:${a}`, "--cwd", f.repoA, "--harness", "claude", "--workspace", "beta"], {
      env: { SESSION_PROMPTS_CLAUDE_BIN: "/nonexistent/claude" },
      ok: false,
    });
    assert.equal(proc.status, 2);
    assert.ok(proc.stderr.includes("harness 'claude' not found"), proc.stderr);
    proc = f.run(["start", `md:${a}`, "--cwd", path.join(f.tmp, "missing"), "--harness", "claude", "--workspace", "beta"], { ok: false });
    assert.ok(proc.stderr.includes("checkout does not exist"));
    proc = f.run(["start", `md:${a}`, "--cwd", f.repoA, "--harness", "vim", "--workspace", "beta"], { ok: false });
    assert.ok(proc.stderr.includes("unsupported harness"));
    assert.deepEqual(f.herdrCalls(), []);
  }));

test("startup failure after tab reports existing tab only", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    const proc = f.run(
      ["start", `md:${a}`, "--cwd", f.repoA, "--harness", "claude", "--workspace", "beta", "--confirm-timeout", "3"],
      { env: { FAKE_HARNESS_EXIT: "1" }, ok: false },
    );
    assert.ok([4, 5].includes(proc.status), String(proc.status));
    assert.ok(proc.stdout.includes("Tab created:       yes"));
    assert.ok(proc.stdout.includes("Command submitted: yes"));
    assert.match(proc.stdout, /Startup:\s+(failed|uncertain)/);
    assert.ok(proc.stdout.includes("no other tab was created"));
    assert.ok(proc.stdout.includes("herdr tab close w2:t1"));
    assert.equal(f.tabCreates().length, 1);
  }));

test("command submission and destination failures", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    const start = ["start", `md:${a}`, "--cwd", f.repoA, "--harness", "claude", "--workspace", "beta"];
    f.writeState({ fail_run: true });
    let proc = f.run(start, { ok: false });
    assert.equal(proc.status, 5);
    assert.ok(proc.stdout.includes("command submission failed"));
    assert.ok(proc.stdout.includes("Command submitted: no"));
    f.writeState({ fail_run: false, wrong_cwd: true });
    proc = f.run(start, { ok: false });
    assert.ok(proc.stdout.includes("cwd is '/'"), proc.stdout);
    f.writeState({ wrong_cwd: false, wrong_workspace: true });
    proc = f.run(start, { ok: false });
    assert.ok(proc.stdout.includes("workspace 'wX'"));
    assert.ok(proc.stdout.includes("Tab created:       yes"));
    assert.ok(proc.stdout.includes("Command submitted: no"));
    assert.equal(f.tabCreates().length, 3); // one per attempt, never a retry tab
    assert.deepEqual(f.harnessRuns(), []);
  }));

test("generate opens drafting session without saving", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    let proc = f.run(["generate", `md:${a}`, "gh:owner-z/unmapped#9", "--harness", "claude", "--workspace", "beta", "--dry-run"]);
    assert.ok(proc.stdout.includes("DRY RUN"));
    assert.ok(proc.stdout.includes("UNRESOLVED"));
    assert.ok(proc.stdout.includes("Do NOT start delivery work"));
    assert.deepEqual(f.tabCreates(), []);
    proc = f.run(["generate", `md:${a}`, "gh:owner-z/unmapped#9", "--harness", "claude", "--workspace", "beta"]);
    assert.ok(proc.stdout.includes("confirmed"), proc.stdout);
    assert.ok((f.harnessRuns()[0]?.cwd as string).endsWith("/data/drafts"));
    assert.deepEqual(f.json(["list", "--json"]), []);
  }));

test("exec runs in current terminal without herdr", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    f.run(["import", f.batch([[`md:${a}`, f.repoA, TRICKY.replace(/\n+$/, "")]])]);
    const dry = f.json<{ argv: string[] }>(["exec", "1", "--harness", "claude", "--dry-run"]);
    assert.equal(dry.argv.at(-1), LAUNCHED);
    f.run(["exec", "1", "--harness", "claude"], { env: { FAKE_HARNESS_EXIT: "0" } });
    const run = f.harnessRuns()[0];
    assert.equal(run?.argv.at(-1), LAUNCHED);
    assert.equal(run?.cwd, f.repoA);
    assert.deepEqual(f.herdrCalls(), []);
    // The harness exit code is the command's exit code.
    const failed = f.run(["exec", "1", "--harness", "claude"], { env: { FAKE_HARNESS_EXIT: "7" }, ok: false });
    assert.equal(failed.status, 7);
  }));

// --- reply language -------------------------------------------------------------

test("reply language resolution in kickoffs", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    const start = ["start", `md:${a}`, "--cwd", f.repoA, "--harness", "claude", "--workspace", "beta", "--dry-run"];
    let out = f.run([...start, "--reply-language", "pt-BR"]).stdout;
    assert.ok(out.includes("Reply to the user in Brazilian Portuguese (pt-BR)."));
    assert.ok(out.includes("# Delivery session")); // kickoff text stays English
    // Neither option nor config: the person's language; a foreign system language is ignored.
    out = f.run(start, { env: { LANG: "ja_JP.UTF-8", LC_ALL: "ja_JP.UTF-8" } }).stdout;
    assert.ok(out.includes("Reply to the user in the language they write in."));
    assert.ok(!out.includes("Japanese"));
    f.writeConfig('[defaults]\nreply_language = "es"\n');
    assert.ok(f.run(start).stdout.includes("Reply to the user in Spanish (es)."));
    assert.ok(f.run([...start, "--reply-language", "en"]).stdout.includes("Reply to the user in English (en)."));
    const gen = f.run(["generate", `md:${a}`, "--harness", "claude", "--workspace", "beta", "--dry-run"]).stdout;
    assert.ok(gen.includes("Reply to the user in Spanish (es)."));
    assert.ok(gen.includes('reply-language="es"'));
    const proc = f.run([...start, "--reply-language", "not a tag!"], { ok: false });
    assert.ok(proc.stderr.includes("invalid reply language"));
  }));

test("saved prompt reply language is metadata", () =>
  withFixture((f) => {
    const [a] = f.twoT1Tasks();
    const file = f.batch([[`md:${a}`, f.repoA, "Body text"]]);
    f.run(["import", file]);
    const out = f.run(["import", file, "--reply-language", "pt-BR"]).stdout;
    assert.ok(out.includes("nothing new: 0 added, 1 skipped"));
    assert.ok(out.includes("reply language set to pt-BR"));
    const rows = f.json<Row[]>(["list", "--json"]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.reply_language, "pt-BR");
    assert.ok(f.run(["show", "1"]).stdout.includes("Reply in:  pt-BR (saved prompt)"));
    assert.equal(f.run(["show", "1", "--body"]).stdout, "Body text\n"); // body unchanged
    const cmd = f.run(["show", "1", "--command", "--harness", "grok", "--workspace", "beta"]).stdout;
    assert.ok(cmd.includes("# reply language: pt-BR (saved prompt)"));
    let dry = f.json<{ argv: string[] }>(["exec", "1", "--harness", "claude", "--dry-run"]);
    assert.equal(dry.argv.at(-1), "Body text\n\nReply to the user in Brazilian Portuguese (pt-BR).\n");
    dry = f.json<{ argv: string[] }>(["exec", "1", "--harness", "claude", "--dry-run", "--reply-language", "en"]);
    assert.ok((dry.argv.at(-1) as string).endsWith("Reply to the user in English (en).\n"));
    assert.ok(!(dry.argv.at(-1) as string).includes("Portuguese"));
    f.run(["set-reply-language", "1", "none"]);
    dry = f.json<{ argv: string[] }>(["exec", "1", "--harness", "claude", "--dry-run"]);
    assert.ok((dry.argv.at(-1) as string).endsWith("Reply to the user in the language they write in.\n"));
    assert.equal(f.json<Row[]>(["list", "--all", "--json"]).length, 1);
    // A drafted prompt that already ends with a reply line gets it replaced, not duplicated.
    f.run(["add", "-", "--task", "gh:owner-a/app#5", "--checkout", f.repoA], { input: "Do it.\n\nReply to the user in Spanish (es).\n" });
    const last = f.json<Row[]>(["list", "--json"]).at(-1)?.id as number;
    const argv = f.json<{ argv: string[] }>(["exec", String(last), "--harness", "claude", "--dry-run", "--reply-language", "pt-BR"]).argv;
    assert.equal(argv.at(-1), "Do it.\n\nReply to the user in Brazilian Portuguese (pt-BR).\n");
    const launch = f.run(["launch", "1", "--harness", "opencode", "--workspace", "beta", "--reply-language", "fr"]);
    assert.ok(launch.stdout.includes("confirmed"), launch.stdout);
    assert.ok((f.harnessRuns().at(-1)?.argv.at(-1) as string).endsWith("Reply to the user in French (fr).\n"));
  }));

test("no code path reads the system locale", () => {
  const pattern = /\blocale\b|getlocale|setlocale|resolvedOptions|navigator\.language|toLocale|['"](LANG|LANGUAGE|LC_ALL|LC_MESSAGES)['"]|env\.(LANG|LANGUAGE|LC_[A-Z]+)\b/;
  const files: string[] = [];
  for (const dir of ["src/core", "src/cli"]) {
    for (const name of fs.readdirSync(path.join(TOOLKIT, dir))) {
      if (name.endsWith(".ts")) {
        files.push(path.join(TOOLKIT, dir, name));
      }
    }
  }
  assert.ok(files.length > 5);
  for (const file of files) {
    fs.readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (pattern.test(line) && !line.toLowerCase().includes("never") && !line.toLowerCase().includes("not")) {
          assert.fail(`${path.basename(file)}:${i + 1} reads the locale: ${line.trim()}`);
        }
      });
  }
});

// --- readiness, sources, acceptance -------------------------------------------

test("next ranks ready work and never treats unknown as ready", () =>
  withFixture((f) => {
    const tasks = path.join(f.repoA, "tasks");
    fs.writeFileSync(path.join(tasks, "a.md"), mdTask("A", "Ready low", "ready", "P3"));
    fs.writeFileSync(path.join(tasks, "b.md"), mdTask("B", "Ready high", "todo", "P0"));
    fs.writeFileSync(path.join(tasks, "c.md"), mdTask("C", "Waits on A", "ready", "P1", ["A"]));
    fs.writeFileSync(path.join(tasks, "d.md"), mdTask("D", "No status", null, "P0"));
    fs.writeFileSync(path.join(tasks, "e.md"), mdTask("E", "Done", "done"));
    fs.writeFileSync(path.join(tasks, "f.md"), mdTask("F", "Depends on E", "ready", "P2", ["E"]));
    fs.writeFileSync(path.join(tasks, "g.md"), mdTask("G", "Unknown dep", "ready", "P1", ["ZZZ"]));
    f.run(["sync", tasks]);
    f.run(["import", f.batch([[`md:${path.join(tasks, "a.md")}`, f.repoA, "Prompt for A"]])]);
    const out = f.run(["next"]).stdout;
    const readyWith = between(out, "READY (with saved prompts)", "READY (no saved prompt yet)");
    const readyWithout = between(out, "READY (no saved prompt yet)", "BLOCKED");
    const blocked = between(out, "BLOCKED", "UNKNOWN STATUS");
    const unknown = between(out, "UNKNOWN STATUS");
    assert.ok(readyWith.includes("#A"));
    assert.ok(readyWithout.indexOf("#B") < readyWithout.indexOf("#F")); // P0 before P2
    assert.ok(blocked.includes("#C"));
    assert.ok(blocked.includes("#G"));
    assert.ok(blocked.includes("status unknown"));
    assert.ok(unknown.includes("#D"));
    assert.ok(!readyWithout.includes("#D"));
    assert.ok(!between(out, "Task data").split("\n").slice(1).join("\n").includes("#E"));
    assert.match(out, /Task data: newest \d+s old/);
  }));

test("github source via gh and manual and adapter paths", () =>
  withFixture((f) => {
    const data = {
      "owner-a/app": {
        "1": {
          number: 1,
          title: "GH one",
          state: "OPEN",
          labels: [{ name: "P1" }],
          body: "Depends on #2\n\n## Acceptance criteria\n- [ ] works",
          url: "https://github.com/owner-a/app/issues/1",
        },
        "2": { number: 2, title: "GH two", state: "CLOSED", labels: [], body: "", url: "u" },
      },
    };
    fs.writeFileSync(path.join(f.tmp, "gh.json"), JSON.stringify(data));
    const env = { FAKE_GH_DATA: path.join(f.tmp, "gh.json") };
    f.run(["sync", "gh:owner-a/app#2"], { env });
    const out = f.run(["sync", "gh:owner-a/app"], { env }).stdout;
    assert.ok(out.includes("github:github.com/owner-a/app#1: open P1 GH one"), out);
    assert.ok(f.run(["next"]).stdout.split("BLOCKED")[0]?.includes("P1  github:github.com/owner-a/app#1"));

    const proc = f.run(["sync", "jira:acme.example/ABC-7"], { ok: false });
    assert.ok(proc.stderr.includes("session-prompts record"));
    const brief = path.join(f.tmp, "brief.md");
    fs.writeFileSync(brief, "Scope: synthetic.\nAcceptance: X happens.");
    f.run(["record", "jira:acme.example/ABC-7", "--status", "To Do", "--priority", "high", "--brief", brief]);
    assert.ok(f.run(["next"]).stdout.split("BLOCKED")[0]?.includes("jira:acme.example/ABC#ABC-7"));
    const kickoff = f.run(["start", "jira:acme.example/ABC-7", "--cwd", f.repoB, "--harness", "claude", "--workspace", "beta", "--dry-run"]).stdout;
    assert.ok(kickoff.includes("Acceptance: X happens."));
    assert.ok(kickoff.includes("NOT authorized"));
    assert.deepEqual(f.tabCreates(), []);

    f.writeConfig(
      `[adapters.linear]\ncommand = ["${path.join(FAKES, "tracker-adapter")}", "{instance}", "{task_id}"]\n` +
        `[checkouts]\n"linear.example/ENG" = "${f.repoB}"\n`,
    );
    const adapter = f.run(["sync", "tracker:linear:linear.example/ENG#ENG-3"]).stdout;
    assert.ok(adapter.includes("linear:linear.example/ENG#ENG-3: todo P1 Synthetic ENG-3"), adapter);
  }));

test("passing build does not accept unverified criterion", () =>
  withFixture((f) => {
    const ledger = {
      task: "markdown:local/x#T-1",
      revision: "abc123",
      endpoint: "local",
      gates: [
        { name: "build", status: "pass", revision: "abc123" },
        { name: "unit tests", status: "pass", revision: "abc123" },
      ],
      criteria: [
        { id: "AC1", text: "Login works", evidence: [{ kind: "test", ref: "tests/login_test", status: "pass", revision: "abc123" }] },
        { id: "AC2", text: "Audit log written", evidence: [] },
        { id: "AC3", text: "Old evidence", evidence: [{ kind: "manual", ref: "screenshot", status: "pass", revision: "old999" }] },
      ],
    };
    const file = path.join(f.tmp, "ledger.json");
    fs.writeFileSync(file, JSON.stringify(ledger));
    const out = f.run(["verify-report", file]).stdout;
    assert.ok(out.includes("[verified] AC1"));
    assert.ok(out.includes("[pending] AC2"));
    assert.ok(out.includes("[stale] AC3"));
    assert.ok(out.includes("Accepted: no (1/3 criteria verified)"));
    assert.ok(out.includes("a passing build/gate does not verify acceptance criteria"));
    assert.equal(f.run(["verify-report", file, "--strict"], { ok: false }).status, 3);
  }));
