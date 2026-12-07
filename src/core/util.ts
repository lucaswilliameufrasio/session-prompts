/**
 * Small helpers that keep behaviour identical to the original Python toolkit
 * (whitespace stripping, repr-style quoting, JSON with ASCII escapes, paths).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Characters Python's str.strip()/str.isspace() treat as whitespace.
const PY_WS = "\t\n\x0b\x0c\r\x1c\x1d\x1e\x1f \x85\xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000";

function stripSet(text: string, chars: string, left: boolean, right: boolean): string {
  let start = 0;
  let end = text.length;
  if (left) {
    while (start < end && chars.includes(text[start] as string)) {
      start += 1;
    }
  }
  if (right) {
    while (end > start && chars.includes(text[end - 1] as string)) {
      end -= 1;
    }
  }
  return text.slice(start, end);
}

/** Python str.strip(chars=None). */
export function pyStrip(text: string, chars: string = PY_WS): string {
  return stripSet(text, chars, true, true);
}

export function pyRstrip(text: string, chars: string = PY_WS): string {
  return stripSet(text, chars, false, true);
}

export function pyLstrip(text: string, chars: string = PY_WS): string {
  return stripSet(text, chars, true, false);
}

/** Python repr() of a str (the quoting used in error messages). */
export function pyRepr(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    return "None";
  }
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  let out = "";
  for (const ch of value) {
    if (ch === "\\") {
      out += "\\\\";
    } else if (ch === quote) {
      out += "\\" + ch;
    } else if (ch === "\n") {
      out += "\\n";
    } else if (ch === "\r") {
      out += "\\r";
    } else if (ch === "\t") {
      out += "\\t";
    } else {
      const code = ch.codePointAt(0) as number;
      if (code < 0x20 || code === 0x7f) {
        out += "\\x" + code.toString(16).padStart(2, "0");
      } else {
        out += ch;
      }
    }
  }
  return quote + out + quote;
}

/** Python shlex.quote(). */
export function shQuote(value: string): string {
  if (value === "") {
    return "''";
  }
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) {
    return value;
  }
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

/** POSIX sh single quoting with ' written as '\'' (also read correctly by bash, zsh and fish). */
export function shSingleQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

/** Python shlex.split() (POSIX mode, no comments). */
export function shlexSplit(text: string): string[] {
  const words: string[] = [];
  let current = "";
  let inWord = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      if (end === -1) {
        throw new Error("No closing quotation");
      }
      current += text.slice(i + 1, end);
      inWord = true;
      i = end + 1;
      continue;
    }
    if (ch === '"') {
      i += 1;
      let closed = false;
      while (i < text.length) {
        const c = text[i] as string;
        if (c === '"') {
          closed = true;
          i += 1;
          break;
        }
        if (c === "\\" && i + 1 < text.length && '\\"$`\n'.includes(text[i + 1] as string)) {
          current += text[i + 1];
          i += 2;
          continue;
        }
        current += c;
        i += 1;
      }
      if (!closed) {
        throw new Error("No closing quotation");
      }
      inWord = true;
      continue;
    }
    if (ch === "\\") {
      if (i + 1 >= text.length) {
        throw new Error("No escaped character");
      }
      current += text[i + 1];
      inWord = true;
      i += 2;
      continue;
    }
    if (" \t\r\n".includes(ch)) {
      if (inWord) {
        words.push(current);
        current = "";
        inWord = false;
      }
      i += 1;
      continue;
    }
    current += ch;
    inWord = true;
    i += 1;
  }
  if (inWord) {
    words.push(current);
  }
  return words;
}

/** Python json.dumps(value, indent=2) (ensure_ascii). */
export function pyJson(value: unknown, indent: number | undefined = 2): string {
  const text = JSON.stringify(value, null, indent);
  return text.replace(/[\u0080-\uffff]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
}

/** Python string.Template.substitute(). */
export function substituteTemplate(template: string, values: Record<string, string>): string {
  const pattern = /\$(?:(\$)|([_a-zA-Z][_a-zA-Z0-9]*)|\{([_a-zA-Z][_a-zA-Z0-9]*)\}|())/g;
  return template.replace(pattern, (match, escaped, named, braced, invalid, offset: number) => {
    if (escaped !== undefined) {
      return "$";
    }
    const name = (named ?? braced) as string | undefined;
    if (name !== undefined) {
      if (!(name in values)) {
        throw new Error(`template placeholder not supplied: ${name}`);
      }
      return values[name] as string;
    }
    void invalid;
    throw new Error(`invalid placeholder in template at offset ${offset}: ${match}`);
  });
}

/** Python time.strftime with the local time zone, for the formats this toolkit uses. */
export function strftime(format: string, seconds: number): string {
  const d = new Date(seconds * 1000);
  const two = (n: number): string => String(n).padStart(2, "0");
  return format.replace(/%([YmdHMS%])/g, (_m, f: string) => {
    switch (f) {
      case "Y":
        return String(d.getFullYear()).padStart(4, "0");
      case "m":
        return two(d.getMonth() + 1);
      case "d":
        return two(d.getDate());
      case "H":
        return two(d.getHours());
      case "M":
        return two(d.getMinutes());
      case "S":
        return two(d.getSeconds());
      default:
        return "%";
    }
  });
}

export function nowSeconds(): number {
  return Date.now() / 1000;
}

/** Python Path.expanduser(). */
export function expandUser(value: string): string {
  if (value === "~") {
    return os.homedir();
  }
  if (value.startsWith("~/")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

/**
 * Python Path.resolve() (non-strict): absolute, symlinks of the existing part
 * resolved, the missing remainder appended unchanged.
 */
export function resolvePath(value: string, base?: string): string {
  const absolute = path.resolve(base ?? process.cwd(), value);
  let existing = absolute;
  const rest: string[] = [];
  for (;;) {
    try {
      const real = fs.realpathSync(existing);
      return rest.length > 0 ? path.join(real, ...rest.reverse()) : real;
    } catch {
      const parent = path.dirname(existing);
      if (parent === existing) {
        return absolute;
      }
      rest.push(path.basename(existing));
      existing = parent;
    }
  }
}

export function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

export function exists(p: string): boolean {
  try {
    fs.statSync(p);
    return true;
  } catch {
    return false;
  }
}

export function lexists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function isExecutableFile(p: string): boolean {
  try {
    if (!fs.statSync(p).isFile()) {
      return false;
    }
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Python shutil.which(). */
export function which(cmd: string, pathEnv: string | undefined = process.env["PATH"]): string | null {
  if (cmd.includes("/")) {
    return isExecutableFile(cmd) ? cmd : null;
  }
  for (const dir of (pathEnv ?? "").split(path.delimiter)) {
    const candidate = path.join(dir === "" ? "." : dir, cmd);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

/** Python's code-point slice text[:n]. */
export function codePointSlice(text: string, n: number): string {
  return Array.from(text).slice(0, n).join("");
}
