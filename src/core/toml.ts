/**
 * Minimal TOML reader for the config subset session-prompts uses:
 * comments, [tables] and [dotted."quoted".tables], bare/quoted/dotted keys,
 * basic and literal strings, integers, booleans and (multi-line) arrays of those.
 * Anything else (floats, dates, inline tables, multi-line strings) is rejected
 * with the line number, never silently misread.
 */

export type TomlValue = string | number | boolean | TomlValue[] | TomlTable;
export interface TomlTable {
  [key: string]: TomlValue;
}

export class TomlError extends Error {}

class Reader {
  readonly text: string;
  pos = 0;

  constructor(text: string) {
    this.text = text;
  }

  get line(): number {
    let n = 1;
    for (let i = 0; i < this.pos && i < this.text.length; i += 1) {
      if (this.text[i] === "\n") {
        n += 1;
      }
    }
    return n;
  }

  fail(message: string): never {
    throw new TomlError(`${message} (line ${this.line})`);
  }

  peek(offset = 0): string {
    return this.text[this.pos + offset] ?? "";
  }

  eof(): boolean {
    return this.pos >= this.text.length;
  }

  skipSpaces(): void {
    while (this.peek() === " " || this.peek() === "\t") {
      this.pos += 1;
    }
  }

  skipComment(): void {
    if (this.peek() === "#") {
      while (!this.eof() && this.peek() !== "\n") {
        this.pos += 1;
      }
    }
  }

  /** Spaces, comments and newlines (inside arrays). */
  skipBlank(): void {
    for (;;) {
      this.skipSpaces();
      this.skipComment();
      if (this.peek() === "\n" || this.peek() === "\r") {
        this.pos += 1;
        continue;
      }
      return;
    }
  }

  endOfLine(): void {
    this.skipSpaces();
    this.skipComment();
    if (this.peek() === "\r") {
      this.pos += 1;
    }
    if (this.eof()) {
      return;
    }
    if (this.peek() !== "\n") {
      this.fail("expected end of line");
    }
    this.pos += 1;
  }

  basicString(): string {
    if (this.text.startsWith('"""', this.pos)) {
      this.fail("multi-line strings are not supported in this config");
    }
    this.pos += 1;
    let out = "";
    for (;;) {
      const ch = this.peek();
      if (ch === "" || ch === "\n") {
        this.fail("unterminated string");
      }
      this.pos += 1;
      if (ch === '"') {
        return out;
      }
      if (ch !== "\\") {
        out += ch;
        continue;
      }
      const esc = this.peek();
      this.pos += 1;
      const simple: Record<string, string> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\", e: "\x1b" };
      if (esc in simple) {
        out += simple[esc];
      } else if (esc === "u" || esc === "U") {
        const len = esc === "u" ? 4 : 8;
        const hex = this.text.slice(this.pos, this.pos + len);
        if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== len) {
          this.fail("invalid unicode escape");
        }
        out += String.fromCodePoint(parseInt(hex, 16));
        this.pos += len;
      } else {
        this.fail(`invalid escape \\${esc}`);
      }
    }
  }

  literalString(): string {
    if (this.text.startsWith("'''", this.pos)) {
      this.fail("multi-line strings are not supported in this config");
    }
    const end = this.text.indexOf("'", this.pos + 1);
    const newline = this.text.indexOf("\n", this.pos + 1);
    if (end === -1 || (newline !== -1 && newline < end)) {
      this.fail("unterminated string");
    }
    const value = this.text.slice(this.pos + 1, end);
    this.pos = end + 1;
    return value;
  }

  key(): string {
    const ch = this.peek();
    if (ch === '"') {
      return this.basicString();
    }
    if (ch === "'") {
      return this.literalString();
    }
    const match = /^[A-Za-z0-9_-]+/.exec(this.text.slice(this.pos));
    if (!match) {
      this.fail("expected a key");
    }
    this.pos += match[0].length;
    return match[0];
  }

  dottedKey(): string[] {
    const parts = [this.key()];
    for (;;) {
      this.skipSpaces();
      if (this.peek() !== ".") {
        return parts;
      }
      this.pos += 1;
      this.skipSpaces();
      parts.push(this.key());
    }
  }

  value(): TomlValue {
    const ch = this.peek();
    if (ch === '"') {
      return this.basicString();
    }
    if (ch === "'") {
      return this.literalString();
    }
    if (ch === "[") {
      this.pos += 1;
      const items: TomlValue[] = [];
      for (;;) {
        this.skipBlank();
        if (this.peek() === "]") {
          this.pos += 1;
          return items;
        }
        items.push(this.value());
        this.skipBlank();
        if (this.peek() === ",") {
          this.pos += 1;
          continue;
        }
        if (this.peek() === "]") {
          this.pos += 1;
          return items;
        }
        this.fail("expected , or ] in array");
      }
    }
    if (ch === "{") {
      this.fail("inline tables are not supported in this config");
    }
    const rest = this.text.slice(this.pos);
    const bool = /^(true|false)(?![A-Za-z0-9_])/.exec(rest);
    if (bool) {
      this.pos += bool[0].length;
      return bool[1] === "true";
    }
    const int = /^[+-]?(0|[1-9](_?[0-9])*)(?![0-9A-Za-z_.:])/.exec(rest);
    if (int) {
      this.pos += int[0].length;
      return Number(int[0].replaceAll("_", ""));
    }
    this.fail("unsupported value (use a string, integer, boolean or array)");
  }
}

function isTable(value: TomlValue | undefined): value is TomlTable {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function descend(root: TomlTable, keys: string[], reader: Reader): TomlTable {
  let table = root;
  for (const key of keys) {
    const existing = table[key];
    if (existing === undefined) {
      const created: TomlTable = {};
      table[key] = created;
      table = created;
    } else if (isTable(existing)) {
      table = existing;
    } else {
      reader.fail(`key ${key} is already a value, not a table`);
    }
  }
  return table;
}

export function parseToml(text: string): TomlTable {
  const reader = new Reader(text.replace(/^﻿/, ""));
  const root: TomlTable = {};
  let current = root;
  const definedTables = new Set<string>();
  for (;;) {
    reader.skipBlank();
    if (reader.eof()) {
      return root;
    }
    if (reader.peek() === "[") {
      if (reader.peek(1) === "[") {
        reader.fail("arrays of tables are not supported in this config");
      }
      reader.pos += 1;
      reader.skipSpaces();
      const keys = reader.dottedKey();
      reader.skipSpaces();
      if (reader.peek() !== "]") {
        reader.fail("expected ] after table name");
      }
      reader.pos += 1;
      const name = JSON.stringify(keys);
      if (definedTables.has(name)) {
        reader.fail(`table [${keys.join(".")}] defined twice`);
      }
      definedTables.add(name);
      current = descend(root, keys, reader);
      reader.endOfLine();
      continue;
    }
    const keys = reader.dottedKey();
    reader.skipSpaces();
    if (reader.peek() !== "=") {
      reader.fail("expected = after key");
    }
    reader.pos += 1;
    reader.skipSpaces();
    const value = reader.value();
    const table = descend(current, keys.slice(0, -1), reader);
    const last = keys[keys.length - 1] as string;
    if (last in table) {
      reader.fail(`duplicate key ${last}`);
    }
    table[last] = value;
    reader.endOfLine();
  }
}
