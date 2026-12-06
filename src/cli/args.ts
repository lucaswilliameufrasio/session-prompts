/** A small argument parser with argparse-like behaviour (options anywhere, -- terminator, --x=v). */

export type OptKind = "string" | "bool" | "float" | "int" | "append";

export interface OptSpec {
  flag: string;
  dest: string;
  kind: OptKind;
  help: string;
  metavar?: string;
  choices?: string[];
  default?: string | number | boolean | string[] | null;
  required?: boolean;
}

export interface PosSpec {
  name: string;
  kind: "string" | "int";
  nargs: "1" | "?" | "+";
  help?: string;
}

export type Parsed = Record<string, string | number | boolean | string[] | number[] | null>;

export class UsageError extends Error {}

export interface CommandSpec {
  name: string;
  help: string;
  description?: string;
  hidden?: boolean;
  options: OptSpec[];
  positionals: PosSpec[];
}

function convert(value: string, kind: OptKind | "int" | "string", what: string): string | number {
  if (kind === "int") {
    if (!/^[-+]?\d+$/u.test(value.trim())) {
      throw new UsageError(`argument ${what}: invalid int value: '${value}'`);
    }
    return Number(value.trim());
  }
  if (kind === "float") {
    const n = Number(value.trim());
    if (value.trim() === "" || Number.isNaN(n)) {
      throw new UsageError(`argument ${what}: invalid float value: '${value}'`);
    }
    return n;
  }
  return value;
}

function looksNegativeNumber(token: string): boolean {
  return /^-\d+$|^-\d*\.\d+$/u.test(token);
}

export function parseArgs(spec: CommandSpec, argv: string[]): Parsed & { help?: boolean } {
  const out: Parsed & { help?: boolean } = {};
  for (const opt of spec.options) {
    out[opt.dest] = opt.default !== undefined ? opt.default : opt.kind === "bool" ? false : opt.kind === "append" ? [] : null;
    if (opt.kind === "append" && Array.isArray(opt.default)) {
      out[opt.dest] = [...opt.default];
    }
  }
  const positional: string[] = [];
  const byFlag = new Map(spec.options.map((o) => [o.flag, o]));
  let onlyPositionals = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] as string;
    if (onlyPositionals || token === "-" || !token.startsWith("-") || looksNegativeNumber(token)) {
      positional.push(token);
      continue;
    }
    if (token === "--") {
      onlyPositionals = true;
      continue;
    }
    if (token === "-h" || token === "--help") {
      out.help = true;
      return out;
    }
    let flag = token;
    let inline: string | undefined;
    const eq = token.indexOf("=");
    if (token.startsWith("--") && eq !== -1) {
      flag = token.slice(0, eq);
      inline = token.slice(eq + 1);
    }
    const opt = byFlag.get(flag);
    if (opt === undefined) {
      throw new UsageError(`unrecognized arguments: ${token}`);
    }
    if (opt.kind === "bool") {
      if (inline !== undefined) {
        throw new UsageError(`argument ${opt.flag}: ignored explicit argument '${inline}'`);
      }
      out[opt.dest] = true;
      continue;
    }
    let value = inline;
    if (value === undefined) {
      const next = argv[i + 1];
      if (next === undefined || (next.startsWith("-") && next !== "-" && !looksNegativeNumber(next))) {
        throw new UsageError(`argument ${opt.flag}: expected one argument`);
      }
      value = next;
      i += 1;
    }
    if (opt.choices && !opt.choices.includes(value)) {
      throw new UsageError(
        `argument ${opt.flag}: invalid choice: '${value}' (choose from ${opt.choices.map((c) => `'${c}'`).join(", ")})`,
      );
    }
    if (opt.kind === "append") {
      (out[opt.dest] as string[]).push(value);
    } else {
      out[opt.dest] = convert(value, opt.kind, opt.flag);
    }
  }
  for (const opt of spec.options) {
    if (opt.required && (out[opt.dest] === null || out[opt.dest] === undefined)) {
      throw new UsageError(`the following arguments are required: ${opt.flag}`);
    }
  }
  const missing: string[] = [];
  let index = 0;
  spec.positionals.forEach((pos, n) => {
    const remainingRequired = spec.positionals.slice(n + 1).filter((p) => p.nargs !== "?").length;
    if (pos.nargs === "+") {
      const take = Math.max(0, positional.length - index - remainingRequired);
      if (take === 0) {
        missing.push(pos.name);
        out[pos.name] = [];
        return;
      }
      const values = positional.slice(index, index + take).map((v) => convert(v, pos.kind, pos.name));
      out[pos.name] = values as string[] | number[];
      index += take;
      return;
    }
    if (index < positional.length && (pos.nargs === "1" || positional.length - index > remainingRequired)) {
      out[pos.name] = convert(positional[index] as string, pos.kind, pos.name);
      index += 1;
      return;
    }
    if (pos.nargs === "1") {
      missing.push(pos.name);
    }
    out[pos.name] = null;
  });
  if (missing.length > 0) {
    throw new UsageError(`the following arguments are required: ${missing.join(", ")}`);
  }
  if (index < positional.length) {
    throw new UsageError(`unrecognized arguments: ${positional.slice(index).join(" ")}`);
  }
  return out;
}

export function usageLine(prog: string, spec: CommandSpec): string {
  const parts = [`usage: ${prog} ${spec.name}`];
  for (const opt of spec.options) {
    const meta = opt.kind === "bool" ? "" : ` ${opt.metavar ?? opt.dest.toUpperCase()}`;
    parts.push(opt.required ? `${opt.flag}${meta}` : `[${opt.flag}${meta}]`);
  }
  for (const pos of spec.positionals) {
    parts.push(pos.nargs === "?" ? `[${pos.name}]` : pos.nargs === "+" ? `${pos.name} [${pos.name} ...]` : pos.name);
  }
  return parts.join(" ");
}

export function commandHelp(prog: string, spec: CommandSpec): string {
  const lines = [usageLine(prog, spec), "", spec.description ?? spec.help];
  if (spec.positionals.length > 0) {
    lines.push("", "positional arguments:");
    for (const pos of spec.positionals) {
      lines.push(`  ${pos.name.padEnd(24)} ${pos.help ?? ""}`.trimEnd());
    }
  }
  lines.push("", "options:", `  ${"-h, --help".padEnd(24)} show this help message and exit`);
  for (const opt of spec.options) {
    const left = opt.kind === "bool" ? opt.flag : `${opt.flag} ${opt.metavar ?? opt.dest.toUpperCase()}`;
    const choices = opt.choices ? ` (${opt.choices.join(", ")})` : "";
    if (left.length > 24) {
      lines.push(`  ${left}`, `  ${"".padEnd(24)} ${opt.help}${choices}`);
    } else {
      lines.push(`  ${left.padEnd(24)} ${opt.help}${choices}`);
    }
  }
  return lines.join("\n");
}
