/**
 * Tests for install.sh, package-release.sh, the remote installer (offline) and
 * publish guards (port of the v0.2.0 tests/test_install.py).
 *
 * Everything runs with a temporary HOME; nothing touches the real ~/.local or skills.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { TOOLKIT } from "./helpers.ts";

const VERSION = (JSON.parse(fs.readFileSync(path.join(TOOLKIT, "package.json"), "utf8")) as { version: string }).version;

class InstallFixture {
  readonly tmp: string;
  readonly home: string;
  readonly env: Record<string, string>;
  readonly bin: string;
  readonly releases: string;

  constructor() {
    this.tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sp-install-"))); // macOS: /var -> /private/var
    this.home = path.join(this.tmp, "home");
    fs.mkdirSync(this.home);
    // Real node first: version-manager shims may refuse to run under a temporary HOME.
    const nodeBin = path.join(this.tmp, "nodebin");
    fs.mkdirSync(nodeBin);
    fs.symlinkSync(fs.realpathSync(process.execPath), path.join(nodeBin, "node"));
    this.env = { HOME: this.home, PATH: `${nodeBin}:${process.env["PATH"] ?? ""}`, LANG: "C" };
    this.bin = path.join(this.home, ".local", "bin", "session-prompts");
    this.releases = path.join(this.home, ".local", "share", "session-prompts", "releases");
  }

  cleanup(): void {
    fs.rmSync(this.tmp, { recursive: true, force: true });
  }

  sh(script: string, args: string[] = [], options: { ok?: boolean; env?: Record<string, string>; cwd?: string } = {}) {
    const proc = spawnSync("sh", [script, ...args], {
      encoding: "utf8",
      env: { ...this.env, ...(options.env ?? {}) },
      cwd: options.cwd ?? this.tmp,
      timeout: 180_000,
    });
    const result = { status: proc.status ?? -1, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "" };
    if ((options.ok ?? true) && result.status !== 0) {
      assert.fail(`${path.basename(script)} ${args.join(" ")} failed (${result.status}):\n${result.stdout}\n${result.stderr}`);
    }
    return result;
  }

  /** A copy of the toolkit reporting `version`. */
  tree(version: string): string {
    const dest = path.join(this.tmp, `tree-${version}`);
    const skip = new Set([".git", "node_modules", "web", "__pycache__"]);
    fs.cpSync(TOOLKIT, dest, { recursive: true, filter: (src) => !skip.has(path.basename(src)) });
    const pkgFile = path.join(dest, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8")) as { version: string };
    pkg.version = version;
    fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + "\n");
    return dest;
  }

  installedVersion(): string {
    return (spawnSync(this.bin, ["--version"], { encoding: "utf8", env: this.env, cwd: this.tmp }).stdout ?? "").trim();
  }
}

async function withInstall(fn: (f: InstallFixture) => void | Promise<void>): Promise<void> {
  const f = new InstallFixture();
  try {
    await fn(f);
  } finally {
    f.cleanup();
  }
}

const INSTALL = path.join(TOOLKIT, "install.sh");
const PACKAGE = path.join(TOOLKIT, "scripts", "package-release.sh");

test("install, same version, update, downgrade and unknown install", () =>
  withInstall((f) => {
    const out = f.sh(INSTALL).stdout;
    assert.ok(out.includes(`session-prompts v${VERSION} installed`), out);
    assert.ok(fs.lstatSync(f.bin).isSymbolicLink());
    assert.equal(f.installedVersion(), `session-prompts v${VERSION}`);
    assert.equal(fs.readlinkSync(path.join(f.releases, "current")), `v${VERSION}`);
    assert.ok(!fs.existsSync(path.join(f.releases, `v${VERSION}`, "tests")));
    assert.ok(fs.existsSync(path.join(f.releases, `v${VERSION}`, "src", "core", "operations.ts")));
    assert.ok(!fs.existsSync(path.join(f.releases, `v${VERSION}`, "node_modules", "typescript")), "dev dependencies must not be installed");
    assert.ok(f.sh(INSTALL).stdout.includes("Nothing changed"));

    const newer = f.tree("99.0.0");
    assert.ok(f.sh(path.join(newer, "install.sh")).stdout.includes(`update from v${VERSION} to v99.0.0`));
    assert.equal(f.installedVersion(), "session-prompts v99.0.0");
    assert.ok(fs.statSync(path.join(f.releases, `v${VERSION}`)).isDirectory()); // previous version kept

    let proc = f.sh(INSTALL, [], { ok: false });
    assert.equal(proc.status, 1);
    assert.ok(proc.stderr.includes("--allow-downgrade"));
    assert.equal(f.installedVersion(), "session-prompts v99.0.0");
    assert.ok(f.sh(INSTALL, ["--allow-downgrade"]).stdout.includes("downgrade"));
    assert.equal(f.installedVersion(), `session-prompts v${VERSION}`);

    fs.unlinkSync(f.bin);
    fs.writeFileSync(f.bin, "#!/bin/sh\necho something else\n", { mode: 0o755 });
    proc = f.sh(INSTALL, [], { ok: false });
    assert.ok(proc.stderr.includes("unknown version"));
    assert.ok(f.sh(INSTALL, ["--force"]).stdout.includes("replace the unknown install"));
    assert.equal(f.installedVersion(), `session-prompts v${VERSION}`);
  }));

test("installed command runs from any directory", () =>
  withInstall((f) => {
    f.sh(INSTALL);
    const elsewhere = path.join(f.tmp, "elsewhere");
    fs.mkdirSync(elsewhere);
    const proc = spawnSync(f.bin, ["paths"], {
      encoding: "utf8",
      cwd: elsewhere,
      env: { ...f.env, SESSION_PROMPTS_DB: path.join(f.tmp, "db", "p.db") },
    });
    assert.equal(proc.status, 0, proc.stderr);
    assert.ok(proc.stdout.includes(`releases/v${VERSION}`), proc.stdout);
  }));

test("node older than 24 is refused by install.sh and the entry point", () =>
  withInstall((f) => {
    const old = path.join(f.tmp, "oldnode");
    fs.mkdirSync(old);
    fs.writeFileSync(path.join(old, "node"), "#!/bin/sh\necho v20.11.0\n", { mode: 0o755 });
    const env = { PATH: `${old}:/usr/bin:/bin` };
    const proc = f.sh(INSTALL, [], { ok: false, env });
    assert.equal(proc.status, 1);
    assert.ok(proc.stderr.includes("Node.js 24 or newer is required (found v20.11.0)"), proc.stderr);
    const entry = spawnSync(path.join(TOOLKIT, "bin", "session-prompts"), ["--version"], { encoding: "utf8", env: { ...f.env, ...env } });
    assert.equal(entry.status, 127);
    assert.ok(entry.stderr.includes("Node.js 24 or newer is required; found v20.11.0"), entry.stderr);
  }));

test("skills are linked without overwriting foreign entries", () =>
  withInstall((f) => {
    for (const d of [".claude/skills", ".grok/skills", ".gemini/config/skills", ".agents/skills"]) {
      fs.mkdirSync(path.join(f.home, d), { recursive: true });
    }
    const shared = path.join(f.home, ".agents", "skills");
    fs.mkdirSync(path.join(shared, "task-delivery")); // a real directory must survive
    fs.symlinkSync("/old/projects/session-prompts/skills/session-prompts", path.join(shared, "session-prompts")); // owned link
    const out = f.sh(INSTALL, ["--skills"]).stdout;
    assert.ok(out.includes("skipped"));
    const td = fs.lstatSync(path.join(shared, "task-delivery"));
    assert.ok(td.isDirectory() && !td.isSymbolicLink());
    for (const skill of ["task-session-prompt", "session-prompts"]) {
      assert.equal(fs.readlinkSync(path.join(shared, skill)), path.join(f.releases, "current", "skills", skill));
      for (const [agentDir, rel] of [
        [".claude/skills", "../../.agents/skills"],
        [".grok/skills", "../../.agents/skills"],
        [".gemini/config/skills", "../../../.agents/skills"],
      ] as const) {
        const link = path.join(f.home, agentDir, skill);
        assert.equal(fs.readlinkSync(link), `${rel}/${skill}`);
        assert.ok(fs.statSync(path.join(link, "SKILL.md")).isFile());
      }
    }
    assert.ok(!fs.existsSync(path.join(f.home, ".claude/skills/task-delivery")));
    const again = f.sh(INSTALL, ["--skills"]).stdout;
    assert.ok(!again.includes(" linked "));
    assert.ok(!again.includes("relinked"));
  }));

test("package release and offline remote installer", () =>
  withInstall((f) => {
    const outDir = path.join(f.tmp, "release");
    const tag = `v${VERSION}`;
    f.sh(PACKAGE, [tag, outDir, "--allow-dirty"], {
      env: { SESSION_PROMPTS_PACKAGE_SKIP_CHECK: "1", NODE_ENV: "production" },
      cwd: f.tmp,
    });
    const archive = path.join(outDir, `session-prompts-${tag}.tar.gz`);
    for (const name of ["SHA256SUMS", "session-prompts-installer.sh", "RELEASE-NOTES.md", "COMMIT", "LOCAL-ONLY"]) {
      assert.ok(fs.statSync(path.join(outDir, name)).isFile(), name);
    }
    const sums = new Map(
      fs
        .readFileSync(path.join(outDir, "SHA256SUMS"), "utf8")
        .trim()
        .split("\n")
        .map((line) => {
          const [hash, name] = line.split("  ");
          return [name as string, hash as string];
        }),
    );
    assert.equal(sums.get(path.basename(archive)), createHash("sha256").update(fs.readFileSync(archive)).digest("hex"));
    const names = (spawnSync("tar", ["-tzf", archive], { encoding: "utf8" }).stdout ?? "").trim().split("\n");
    assert.ok(names.includes(`session-prompts-${tag}/install.sh`));
    assert.ok(names.includes(`session-prompts-${tag}/bin/session-prompts`));
    assert.ok(names.includes(`session-prompts-${tag}/src/core/operations.ts`));
    assert.ok(names.includes(`session-prompts-${tag}/package.json`));
    assert.ok(!names.some((n) => n.includes("/.git/") || n.includes("__pycache__") || n.includes("node_modules/typescript")));
    if (fs.existsSync(path.join(TOOLKIT, "web", "build"))) {
      assert.ok(names.some((n) => n.startsWith(`session-prompts-${tag}/web/build/`)), "web/build must be packaged");
    }
    const installer = fs.readFileSync(path.join(outDir, "session-prompts-installer.sh"), "utf8");
    assert.ok(installer.includes(`tag='${tag}'`));
    assert.ok(!installer.includes("@RELEASE_"));
    const notes = fs.readFileSync(path.join(outDir, "RELEASE-NOTES.md"), "utf8");
    assert.ok(notes.includes("NOT RUN"));
    assert.ok(notes.includes("Node.js 24+"));

    const proc = f.sh(path.join(outDir, "session-prompts-installer.sh"), ["--from-dir", outDir, "--skills"]);
    assert.ok(proc.stdout.includes(`session-prompts ${tag} installed`), proc.stdout);
    assert.equal(f.installedVersion(), `session-prompts ${tag}`);

    fs.appendFileSync(archive, "tampered");
    const bad = f.sh(path.join(outDir, "session-prompts-installer.sh"), ["--from-dir", outDir, "--force"], { ok: false });
    assert.ok(bad.stderr.includes("Checksum mismatch"));

    const publish = f.sh(path.join(TOOLKIT, "scripts", "publish-release.sh"), [tag, outDir], { ok: false });
    assert.ok(publish.stderr.includes("LOCAL-ONLY"));
  }));

test("package release refuses wrong version and existing output", () =>
  withInstall((f) => {
    const env = { SESSION_PROMPTS_PACKAGE_SKIP_CHECK: "1" };
    let proc = f.sh(PACKAGE, ["v99.9.9", path.join(f.tmp, "o"), "--allow-dirty"], { env, ok: false });
    assert.ok(proc.stderr.includes("prepare-release.sh"));
    fs.mkdirSync(path.join(f.tmp, "exists"));
    proc = f.sh(PACKAGE, [`v${VERSION}`, path.join(f.tmp, "exists"), "--allow-dirty"], { env, ok: false });
    assert.ok(proc.stderr.includes("already exists"));
    proc = f.sh(PACKAGE, [`v${VERSION}`, path.join(f.tmp, "o2")], { env, ok: false });
    assert.notEqual(proc.status, 0);
  }));
