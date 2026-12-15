/**
 * Interactive harness entry points.
 *
 * Only documented interactive entry points are used (from each CLI's --help):
 *   * Claude Code: `claude [--model <m>] [--name <title>] <prompt>` - interactive session with an initial prompt.
 *   * OpenCode:    `opencode <directory> --prompt <prompt>` - TUI in the directory with an initial prompt.
 *   * Grok:        `grok [--model <m>] <prompt>` - "Initial prompt for the interactive session".
 *   * Antigravity: `agy [--model <m>] --prompt-interactive <prompt>` - "Run an initial prompt interactively and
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

/**
 * The flag each harness's interactive entry point takes to pick the model (from `--help`):
 *   claude `--model <model>`, grok `-m, --model <MODEL>`, agy `--model` (`agy models` lists ids).
 * `opencode <dir> --prompt` has no model flag: only the non-interactive `opencode run` has `-m`,
 * so a model cannot be chosen for an OpenCode session and is refused rather than dropped.
 */
export const MODEL_FLAGS: Record<HarnessName, string | null> = { claude: "--model", opencode: null, grok: "--model", antigravity: "--model" };

/** Harnesses whose interactive entry point accepts a model. */
export function modelHarnesses(): HarnessName[] {
  return (Object.keys(MODEL_FLAGS) as HarnessName[]).filter((name) => MODEL_FLAGS[name] !== null);
}

/**
 * Check a model id for a harness and return it trimmed. The id is opaque (each harness
 * owns its own ids and aliases), but it must be a single token that can never be parsed
 * as an option, and the harness must have a model flag.
 */
export function validateModel(harness: HarnessName, model: string): string {
  const value = model.trim();
  if (value === "" || value.length > 200 || /[\s\u0000-\u001f\u007f]/u.test(value)) {
    throw new SpError("model_invalid", `invalid model ${pyRepr(model)}: use one id without spaces or control characters`, "model");
  }
  if (value.startsWith("-")) {
    throw new SpError("model_invalid", `invalid model ${pyRepr(model)}: an id cannot start with "-"`, "model");
  }
  if (MODEL_FLAGS[harness] === null) {
    throw new SpError(
      "model_unsupported",
      `harness ${pyRepr(harness)} has no model option in its interactive mode; ` +
        `models can be chosen for: ${modelHarnesses().join(", ")}. Drop --model or pick one of those harnesses`,
      "model",
    );
  }
  return value;
}

export interface Harness {
  name: HarnessName;
  /** Absolute path (or the PATH match). */
  binary: string;
  agentName: string;
}

export function harnessArgv(harness: Harness, prompt: string, cwd: string, title: string | null, model: string | null = null): string[] {
  let text = prompt;
  if (text.startsWith("-")) {
    // Never let a prompt be parsed as an option.
    text = "\n" + text;
  }
  switch (harness.name) {
    case "claude": {
      const argv = [harness.binary];
      if (model) {
        argv.push("--model", model);
      }
      if (title) {
        argv.push("--name", title);
      }
      argv.push(text);
      return argv;
    }
    case "opencode":
      return [harness.binary, cwd, "--prompt", text];
    case "grok":
      return model ? [harness.binary, "--model", model, text] : [harness.binary, text];
    case "antigravity":
      return model ? [harness.binary, "--model", model, "--prompt-interactive", text] : [harness.binary, "--prompt-interactive", text];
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
