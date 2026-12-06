/**
 * Locations and user configuration.
 *
 * Everything here is resolved at runtime; nothing depends on the caller's
 * current directory or on the toolkit's own location except TOOLKIT_ROOT, which
 * is used only to find bundled templates and the package version.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { SpError } from "./errors.ts";
import { parseToml, TomlError } from "./toml.ts";
import type { TomlTable, TomlValue } from "./toml.ts";
import { exists, expandUser } from "./util.ts";

export const TOOLKIT_ROOT = path.resolve(import.meta.dirname, "..", "..");
export const TEMPLATES_DIR = path.join(TOOLKIT_ROOT, "templates");
export const ENTRYPOINT = path.join(TOOLKIT_ROOT, "bin", "session-prompts");

let cachedVersion: string | undefined;

/** The toolkit version from package.json (e.g. "0.3.0"). */
export function toolkitVersion(): string {
  if (cachedVersion === undefined) {
    const raw = JSON.parse(fs.readFileSync(path.join(TOOLKIT_ROOT, "package.json"), "utf8")) as { version?: string };
    cachedVersion = String(raw.version ?? "0.0.0");
  }
  return cachedVersion;
}

function xdg(name: string, fallback: string): string {
  const value = process.env[name];
  if (value) {
    return value;
  }
  return path.join(os.homedir(), fallback);
}

export function dataDir(): string {
  const explicit = process.env["SESSION_PROMPTS_HOME"];
  if (explicit) {
    return expandUser(explicit);
  }
  return path.join(xdg("XDG_DATA_HOME", ".local/share"), "session-prompts");
}

export function defaultDbPath(): string {
  const explicit = process.env["SESSION_PROMPTS_DB"];
  if (explicit) {
    return expandUser(explicit);
  }
  return path.join(dataDir(), "prompts.db");
}

export function configPath(): string {
  const explicit = process.env["SESSION_PROMPTS_CONFIG"];
  if (explicit) {
    return expandUser(explicit);
  }
  return path.join(xdg("XDG_CONFIG_HOME", ".config"), "session-prompts", "config.toml");
}

/** The nearest ancestor (or the path itself, when a directory) that contains `.git`. */
export function findGitRoot(start: string): string | null {
  let current: string;
  try {
    current = fs.statSync(start).isDirectory() ? start : path.dirname(start);
  } catch {
    current = path.dirname(start);
  }
  try {
    current = fs.realpathSync(current);
  } catch {
    current = path.resolve(current);
  }
  for (;;) {
    if (exists(path.join(current, ".git"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

/** Python str() of a TOML value, as the original config loader did. */
function pyStr(value: TomlValue): string {
  if (typeof value === "boolean") {
    return value ? "True" : "False";
  }
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  return JSON.stringify(value);
}

function stringMap(value: TomlValue | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) {
      out[k] = pyStr(v);
    }
  }
  return out;
}

export interface AdapterConfig {
  command?: string | string[];
  [key: string]: TomlValue | undefined;
}

export class Config {
  readonly path: string;
  readonly checkouts: Record<string, string>;
  readonly defaults: Record<string, string>;
  readonly adapters: Record<string, AdapterConfig>;
  readonly harnessBins: Record<string, string>;
  readonly present: boolean;

  constructor(
    filePath: string,
    options: {
      checkouts?: Record<string, string>;
      defaults?: Record<string, string>;
      adapters?: Record<string, AdapterConfig>;
      harnessBins?: Record<string, string>;
      present?: boolean;
    } = {},
  ) {
    this.path = filePath;
    this.checkouts = options.checkouts ?? {};
    this.defaults = options.defaults ?? {};
    this.adapters = options.adapters ?? {};
    this.harnessBins = options.harnessBins ?? {};
    this.present = options.present ?? false;
  }

  /** A mapped checkout for a source project ("<instance>/<project>"), if configured. */
  checkoutFor(instance: string, project: string): string | null {
    const value = this.checkouts[`${instance}/${project}`];
    if (value === undefined) {
      return null;
    }
    return expandUser(value);
  }
}

export function loadConfig(): Config {
  const file = configPath();
  if (!exists(file)) {
    return new Config(file);
  }
  let raw: TomlTable;
  try {
    raw = parseToml(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error instanceof TomlError) {
      throw new SpError("config_invalid", `invalid config ${file}: ${error.message}`);
    }
    throw error;
  }
  const adapters: Record<string, AdapterConfig> = {};
  const rawAdapters = raw["adapters"];
  if (rawAdapters && typeof rawAdapters === "object" && !Array.isArray(rawAdapters)) {
    for (const [name, value] of Object.entries(rawAdapters)) {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        adapters[name] = value as AdapterConfig;
      }
    }
  }
  return new Config(file, {
    checkouts: stringMap(raw["checkouts"]),
    defaults: stringMap(raw["defaults"]),
    adapters,
    harnessBins: stringMap(raw["harness"]),
    present: true,
  });
}
