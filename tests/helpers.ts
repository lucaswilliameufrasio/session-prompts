/**
 * Shared fixture for the end-to-end suites.
 *
 * Every test runs the real CLI (bin/session-prompts) as a subprocess from a
 * temporary directory OUTSIDE the toolkit, against synthetic Git repositories
 * and a temporary SQLite database, with a temporary HOME. Herdr, gh and the
 * harnesses are FAKES (tests/fakes): these are simulated launcher tests, not
 * real Herdr verification.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const TOOLKIT = path.resolve(import.meta.dirname, "..");
export const CLI = path.join(TOOLKIT, "bin", "session-prompts");
export const FAKES = path.join(TOOLKIT, "tests", "fakes");

export const TRICKY = [
  "# Fix the 'login' flow",
  "Keep  double  spaces, \"double quotes\", 'single quotes', $HOME, `backticks`, \\backslash and ; | & > <.",
  "Line three with trailing text * ? [glob]",
  "-- not an option",
  "",
].join("\n");
/** What a session receives for TRICKY when no reply language is set (the body itself is never changed). */
export const LAUNCHED = TRICKY + "\nReply to the user in the language they write in.\n";

export function mdTask(taskId: string, title: string, status: string | null, priority: string | null = null, depends: string[] | null = null): string {
  const lines = ["---", `id: ${taskId}`, `title: ${title}`];
  if (status) {
    lines.push(`status: ${status}`);
  }
  if (priority) {
    lines.push(`priority: ${priority}`);
  }
  if (depends && depends.length > 0) {
    lines.push(`depends_on: [${depends.join(", ")}]`);
  }
  lines.push("---", `# ${title}`, "", "## Acceptance criteria", "", "- [ ] It works", "");
  return lines.join("\n");
}

export interface CliResult {
  status: number;
  stdout: string;
  stderr: string;
}

export class Fixture {
  readonly tmp: string;
  readonly outside: string;
  readonly db: string;
  readonly bin: string;
  readonly harnessLog: string;
  readonly repoA: string;
  readonly repoB: string;
  readonly state: string;
  readonly env: Record<string, string>;

  constructor() {
    this.tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sp-test-"))); // macOS: /var -> /private/var
    this.outside = path.join(this.tmp, "elsewhere");
    fs.mkdirSync(this.outside);
    this.db = path.join(this.tmp, "data", "prompts.db");
    this.bin = path.join(this.tmp, "bin");
    fs.mkdirSync(this.bin);
    this.harnessLog = path.join(this.tmp, "harness-log");
    fs.mkdirSync(this.harnessLog);
    for (const name of ["claude", "opencode", "grok", "agy"]) {
      fs.copyFileSync(path.join(FAKES, "fake-harness"), path.join(this.bin, name));
      fs.chmodSync(path.join(this.bin, name), 0o755);
    }
    this.repoA = this.repo("repo-a");
    this.repoB = this.repo("repo-b");
    this.state = path.join(this.tmp, "herdr-state.json");
    this.writeState({
      workspaces: [
        { workspace_id: "w1", label: "alpha", focused: true },
        { workspace_id: "w2", label: "beta", focused: false },
        { workspace_id: "w3", label: "dup", focused: false },
        { workspace_id: "w4", label: "dup", focused: false },
      ],
    });
    this.env = {
      PATH: `${this.bin}:${process.env["PATH"] ?? ""}`,
      HOME: path.join(this.tmp, "home"),
      XDG_CONFIG_HOME: path.join(this.tmp, "config"),
      XDG_DATA_HOME: path.join(this.tmp, "xdg-data"),
      SESSION_PROMPTS_DB: this.db,
      SESSION_PROMPTS_HERDR: path.join(FAKES, "herdr"),
      SESSION_PROMPTS_GH: path.join(FAKES, "gh"),
      FAKE_HERDR_STATE: this.state,
      FAKE_HARNESS_LOG: this.harnessLog,
      FAKE_HARNESS_SLEEP: "20",
    };
    if (process.env["FAKE_HERDR_NO_PROC"]) {
      // emulate macOS (no /proc) in the fake Herdr
      this.env["FAKE_HERDR_NO_PROC"] = "1";
    }
  }

  cleanup(): void {
    try {
      const state = JSON.parse(fs.readFileSync(this.state, "utf8")) as { pids?: number[] };
      for (const pid of state.pids ?? []) {
        try {
          process.kill(-pid, "SIGTERM");
        } catch {
          // already gone
        }
      }
    } catch {
      // no state
    } finally {
      fs.rmSync(this.tmp, { recursive: true, force: true });
    }
  }

  repo(name: string): string {
    const repo = path.join(this.tmp, name);
    fs.mkdirSync(path.join(repo, "tasks"), { recursive: true });
    const proc = spawnSync("git", ["init", "-q", repo]);
    assert.equal(proc.status, 0, "git init failed");
    return repo;
  }

  writeState(updates: Record<string, unknown>): void {
    const state = fs.existsSync(this.state) ? (JSON.parse(fs.readFileSync(this.state, "utf8")) as Record<string, unknown>) : {};
    Object.assign(state, updates);
    fs.writeFileSync(this.state, JSON.stringify(state));
  }

  herdrCalls(): string[][] {
    return ((JSON.parse(fs.readFileSync(this.state, "utf8")) as { calls?: string[][] }).calls ?? []);
  }

  tabCreates(): string[][] {
    return this.herdrCalls().filter((c) => c[0] === "tab" && c[1] === "create");
  }

  run(args: string[], options: { input?: string; env?: Record<string, string>; ok?: boolean; cwd?: string } = {}): CliResult {
    const proc: SpawnSyncReturns<string> = spawnSync(CLI, args, {
      cwd: options.cwd ?? this.outside,
      input: options.input ?? "",
      encoding: "utf8",
      env: { ...this.env, ...(options.env ?? {}) },
      timeout: 60_000,
    });
    const result = { status: proc.status ?? -1, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "" };
    if ((options.ok ?? true) && result.status !== 0) {
      assert.fail(`command failed (${result.status}): ${args.join(" ")}\nstdout:${result.stdout}\nstderr:${result.stderr}`);
    }
    return result;
  }

  json<T = unknown>(args: string[], options: { env?: Record<string, string> } = {}): T {
    return JSON.parse(this.run(args, options).stdout) as T;
  }

  harnessRuns(): { argv: string[]; cwd: string }[] {
    return fs
      .readdirSync(this.harnessLog)
      .filter((n) => n.endsWith(".json"))
      .sort()
      .map((n) => JSON.parse(fs.readFileSync(path.join(this.harnessLog, n), "utf8")) as { argv: string[]; cwd: string });
  }

  batch(entries: [string, string, string][], note = "Order: A then B."): string {
    const parts = [`<!-- batch-note -->\n${note}\n<!-- /batch-note -->\n`, "Ignored commentary.\n"];
    for (const [task, checkout, body] of entries) {
      parts.push(`<!-- session-prompt task="${task}" checkout="${checkout}" -->\n${body}\n<!-- /session-prompt -->\n`);
    }
    const count = fs.readdirSync(this.tmp).filter((n) => n.startsWith("batch-")).length;
    const file = path.join(this.tmp, `batch-${count}.md`);
    fs.writeFileSync(file, parts.join("\n"));
    return file;
  }

  twoT1Tasks(): [string, string] {
    const a = path.join(this.repoA, "tasks", "T-1.md");
    const b = path.join(this.repoB, "tasks", "T-1.md");
    fs.writeFileSync(a, mdTask("T-1", "Alpha task", "ready", "P1"));
    fs.writeFileSync(b, mdTask("T-1", "Beta task", "ready", "P2"));
    return [a, b];
  }

  writeConfig(text: string): void {
    const dir = path.join(this.tmp, "config", "session-prompts");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "config.toml"), text);
  }
}

/** Run fn with a fresh fixture and always clean up. */
export async function withFixture(fn: (f: Fixture) => void | Promise<void>): Promise<void> {
  const fixture = new Fixture();
  try {
    await fn(fixture);
  } finally {
    fixture.cleanup();
  }
}

export function between(text: string, start: string, end?: string): string {
  const after = text.split(start)[1] ?? "";
  return end === undefined ? after : (after.split(end)[0] ?? "");
}
