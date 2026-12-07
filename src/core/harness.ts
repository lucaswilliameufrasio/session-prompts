/**
 * Interactive harness entry points.
 *
 * Only documented interactive entry points are used (from each CLI's --help):
 *   * Claude Code: `claude [--name <title>] <prompt>` - interactive session with an initial prompt.
 *   * OpenCode:    `opencode <directory> --prompt <prompt>` - TUI in the directory with an initial prompt.
 *   * Grok:        `grok <prompt>` - "Initial prompt for the interactive session".
 *   * Antigravity: `agy --prompt-interactive <prompt>` - "Run an initial prompt interactively and
 *                  continue the session" (works in the current directory).
 */

import fs from "node:fs";

import type { Config } from "./config.ts";
import { SpError } from "./errors.ts";
import { pyRepr, which } from "./util.ts";

export type HarnessName = "claude" | "opencode" | "grok" | "antigravity";

/** harness name -> default binary */
export const HARNESSES: Record<HarnessName, string> = { claude: "claude", opencode: "opencode", grok: "grok", antigravity: "agy" };
/** harness name -> agent name reported by Herdr's agent detection */
export const AGENT_NAMES: Record<HarnessName, string> = { claude: "claude", opencode: "opencode", grok: "grok", antigravity: "agy" };
export const ALIASES: Record<string, HarnessName> = {
  "claude-code": "claude",
  claude_code: "claude",
  "open-code": "opencode",
  agy: "antigravity",
  "grok-cli": "grok",
};

export interface Harness {
  name: HarnessName;
  /** Absolute path (or the PATH match). */
  binary: string;
  agentName: string;
}

export function harnessArgv(harness: Harness, prompt: string, cwd: string, title: string | null): string[] {
  let text = prompt;
  if (text.startsWith("-")) {
    // Never let a prompt be parsed as an option.
    text = "\n" + text;
  }
  switch (harness.name) {
    case "claude": {
      const argv = [harness.binary];
      if (title) {
        argv.push("--name", title);
      }
      argv.push(text);
      return argv;
    }
    case "opencode":
      return [harness.binary, cwd, "--prompt", text];
    case "grok":
      return [harness.binary, text];
    case "antigravity":
      return [harness.binary, "--prompt-interactive", text];
  }
}

/** Canonical harness name, or null when unsupported. */
export function canonicalHarness(name: string): HarnessName | null {
  const lower = name.toLowerCase();
  const canonical = ALIASES[lower] ?? lower;
  return canonical in HARNESSES ? (canonical as HarnessName) : null;
}

/** The binary a harness would run (override or default), without checking it exists. */
export function harnessCandidate(name: HarnessName, config: Config): string {
  return process.env[`SESSION_PROMPTS_${name.toUpperCase()}_BIN`] || config.harnessBins[name] || HARNESSES[name];
}

export function resolveHarness(name: string | null | undefined, config: Config): Harness {
  const wanted = name || config.defaults["harness"];
  if (!wanted) {
    throw new SpError(
      "harness_required",
      `--harness is required (${Object.keys(HARNESSES).join(", ")}), or set [defaults] harness in config`,
      "harness",
    );
  }
  const canonical = canonicalHarness(wanted);
  if (canonical === null) {
    throw new SpError(
      "harness_unsupported",
      `unsupported harness ${pyRepr(wanted)}; supported: ${Object.keys(HARNESSES).sort().join(", ")}`,
      "harness",
    );
  }
  const override = process.env[`SESSION_PROMPTS_${canonical.toUpperCase()}_BIN`] || config.harnessBins[canonical];
  const candidate = override || HARNESSES[canonical];
  const found = which(candidate);
  if (!found) {
    throw new SpError(
      "harness_missing",
      `harness ${pyRepr(canonical)} not found: ${pyRepr(candidate)} is not an executable on PATH`,
      "harness",
    );
  }
  return { name: canonical, binary: override ? fs.realpathSync(found) : found, agentName: AGENT_NAMES[canonical] };
}
