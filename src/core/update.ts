/**
 * Self-update of an installed toolkit (CLI, TUI and web ship in one package).
 *
 * The newest release is found WITHOUT the GitHub REST API: a HEAD request to
 * <base>/<repo>/releases/latest answers with a redirect whose Location ends in
 * /releases/tag/vX.Y.Z. The matching release's session-prompts-installer.sh is
 * downloaded and run with sh; the installer verifies the archive checksum and
 * switches the install atomically.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { findGitRoot, TOOLKIT_ROOT, toolkitVersion } from "./config.ts";
import { SpError } from "./errors.ts";

export const DEFAULT_RELEASE_REPO = "lucaswilliameufrasio/session-prompts";
export const DEFAULT_RELEASE_BASE = "https://github.com";

export interface UpdateOptions {
  /** owner/name; default $SESSION_PROMPTS_RELEASE_REPO or the upstream repository. */
  repo?: string | null;
  /** A specific release tag (vX.Y.Z) instead of the latest. */
  version?: string | null;
  /** Base URL; default $SESSION_PROMPTS_RELEASE_BASE or https://github.com. */
  baseUrl?: string | null;
}

export interface UpdateCheck {
  current: string;
  target: string;
  repo: string;
  /** "latest" when found through releases/latest, "requested" for --version. */
  source: "latest" | "requested";
  comparison: "newer" | "same" | "older";
  installerUrl: string;
  /** Whether this toolkit runs from an installed release (not a Git checkout). */
  installed: boolean;
  toolkitRoot: string;
}

export interface UpdateResult {
  check: UpdateCheck;
  ran: boolean;
  exitCode: number;
  skills: boolean;
  message: string;
  output?: string;
}

const TAG = /^v(\d+)\.(\d+)\.(\d+)$/u;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;

export function compareVersions(a: string, b: string): number {
  const pa = TAG.exec(a.startsWith("v") ? a : `v${a}`);
  const pb = TAG.exec(b.startsWith("v") ? b : `v${b}`);
  if (!pa || !pb) {
    throw new SpError("invalid_input", `cannot compare versions ${a} and ${b}`);
  }
  for (let i = 1; i <= 3; i += 1) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) {
      return d < 0 ? -1 : 1;
    }
  }
  return 0;
}

function settings(options: UpdateOptions): { repo: string; base: string } {
  const repo = options.repo || process.env["SESSION_PROMPTS_RELEASE_REPO"] || DEFAULT_RELEASE_REPO;
  if (!REPO.test(repo)) {
    throw new SpError("invalid_input", `invalid repository ${repo}; use owner/name`, "repo");
  }
  const base = (options.baseUrl || process.env["SESSION_PROMPTS_RELEASE_BASE"] || DEFAULT_RELEASE_BASE).replace(/\/+$/u, "");
  return { repo, base };
}

export function runningFromCheckout(): string | null {
  return findGitRoot(TOOLKIT_ROOT);
}

async function latestTag(base: string, repo: string): Promise<string> {
  const url = `${base}/${repo}/releases/latest`;
  let response: Response;
  try {
    response = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    throw new SpError("update_error", `cannot reach ${url}: ${(error as Error).message}`);
  }
  const location = response.headers.get("location");
  if (response.status < 300 || response.status >= 400 || !location) {
    throw new SpError(
      "update_error",
      `could not find the latest release: ${url} answered ${response.status} without a release redirect`,
    );
  }
  const target = new URL(location, url);
  const match = /\/releases\/tag\/(v\d+\.\d+\.\d+)\/?$/u.exec(target.pathname);
  if (!match) {
    throw new SpError("update_error", `the latest release redirect does not name a vX.Y.Z tag: ${target.href}`);
  }
  return match[1] as string;
}

export async function checkUpdate(options: UpdateOptions = {}): Promise<UpdateCheck> {
  const { repo, base } = settings(options);
  const current = `v${toolkitVersion()}`;
  let target: string;
  let source: UpdateCheck["source"];
  if (options.version) {
    target = options.version.startsWith("v") ? options.version : `v${options.version}`;
    if (!TAG.test(target)) {
      throw new SpError("invalid_input", `invalid version ${options.version}; use vX.Y.Z`, "version");
    }
    source = "requested";
  } else {
    target = await latestTag(base, repo);
    source = "latest";
  }
  const order = compareVersions(target, current);
  return {
    current,
    target,
    repo,
    source,
    comparison: order > 0 ? "newer" : order === 0 ? "same" : "older",
    installerUrl: `${base}/${repo}/releases/download/${target}/session-prompts-installer.sh`,
    installed: runningFromCheckout() === null,
    toolkitRoot: TOOLKIT_ROOT,
  };
}

/** True when ~/.agents/skills/session-prompts is a link owned by session-prompts. */
export function skillsLinked(home: string = os.homedir()): boolean {
  const link = path.join(home, ".agents", "skills", "session-prompts");
  try {
    return fs.lstatSync(link).isSymbolicLink() && fs.readlinkSync(link).includes("session-prompts");
  } catch {
    return false;
  }
}

export async function applyUpdate(
  options: UpdateOptions & { stdio?: "inherit" | "pipe" } = {},
): Promise<UpdateResult> {
  const checkout = runningFromCheckout();
  if (checkout !== null) {
    throw new SpError(
      "update_refused",
      `session-prompts is running from a Git checkout (${checkout}), not an installed release. ` +
        "Update the checkout with git, or install a release with install.sh / the release installer.",
    );
  }
  const check = await checkUpdate(options);
  const skills = skillsLinked();
  if (check.comparison === "same") {
    return { check, ran: false, exitCode: 0, skills, message: `session-prompts ${check.current} is already the ${check.source === "latest" ? "latest release" : "requested version"}.` };
  }
  if (check.comparison === "older") {
    return {
      check,
      ran: false,
      exitCode: 1,
      skills,
      message:
        `${check.target} is older than the running ${check.current}; nothing changed. ` +
        `To go back anyway, run that release's installer with --allow-downgrade.`,
    };
  }
  let response: Response;
  try {
    response = await fetch(check.installerUrl, { signal: AbortSignal.timeout(60_000) });
  } catch (error) {
    throw new SpError("update_error", `cannot download ${check.installerUrl}: ${(error as Error).message}`);
  }
  if (!response.ok) {
    throw new SpError("update_error", `cannot download ${check.installerUrl}: HTTP ${response.status}`);
  }
  const script = await response.text();
  if (!script.startsWith("#!/bin/sh") || !script.includes(`tag='${check.target}'`)) {
    throw new SpError("update_error", `the downloaded installer is not the ${check.target} session-prompts installer; nothing was run`);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-prompts-update-"));
  try {
    const file = path.join(dir, "session-prompts-installer.sh");
    fs.writeFileSync(file, script, { mode: 0o700 });
    const args = [file];
    if (skills) {
      args.push("--skills");
    }
    const stdio = options.stdio ?? "inherit";
    const proc = spawnSync("sh", args, { stdio, encoding: "utf8" });
    if (proc.error) {
      throw new SpError("update_error", `cannot run the installer: ${proc.error.message}`);
    }
    const exitCode = proc.status ?? 1;
    const result: UpdateResult = {
      check,
      ran: true,
      exitCode,
      skills,
      message:
        exitCode === 0
          ? `Updated from ${check.current} to ${check.target}.`
          : `The ${check.target} installer failed (exit ${exitCode}); the installed version is unchanged unless it said otherwise.`,
    };
    if (stdio === "pipe") {
      result.output = `${proc.stdout ?? ""}${proc.stderr ?? ""}`;
    }
    return result;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
