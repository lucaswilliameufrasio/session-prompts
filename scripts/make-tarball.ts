/**
 * Deterministic .tar.gz of a directory (sorted entries, fixed mtime, uid/gid 0,
 * modes 755/644, PAX records for long names). Regular files and symlinks only;
 * directories are implied by their contents.
 *
 *   node scripts/make-tarball.ts <source-dir> <prefix> <out.tar.gz> <mtime-seconds>
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const BLOCK = 512;

function octal(value: number, width: number): string {
  return value.toString(8).padStart(width - 1, "0") + "\0";
}

function header(fields: { name: string; mode: number; size: number; mtime: number; type: string; linkname?: string }): Buffer {
  const buf = Buffer.alloc(BLOCK, 0);
  const put = (text: string, offset: number, length: number): void => {
    buf.write(text, offset, length, "utf8");
  };
  put(fields.name, 0, 100);
  put(octal(fields.mode, 8), 100, 8);
  put(octal(0, 8), 108, 8);
  put(octal(0, 8), 116, 8);
  put(octal(fields.size, 12), 124, 12);
  put(octal(fields.mtime, 12), 136, 12);
  put("        ", 148, 8);
  put(fields.type, 156, 1);
  put(fields.linkname ?? "", 157, 100);
  put("ustar\0", 257, 6);
  put("00", 263, 2);
  let sum = 0;
  for (const byte of buf) {
    sum += byte;
  }
  put(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
  return buf;
}

function pad(size: number): Buffer {
  const rest = size % BLOCK;
  return Buffer.alloc(rest === 0 ? 0 : BLOCK - rest, 0);
}

function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(body) + 1;
  while (String(length).length + Buffer.byteLength(body) !== length) {
    length = String(length).length + Buffer.byteLength(body);
  }
  return `${length}${body}`;
}

function needsPax(value: string): boolean {
  return Buffer.byteLength(value) >= 100 || /[^\x20-\x7e]/u.test(value);
}

function collect(root: string, rel = ""): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...collect(root, child));
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      out.push(child);
    }
  }
  return out;
}

function main(): void {
  const [source, prefix, output, mtimeText] = process.argv.slice(2);
  if (!source || !prefix || !output || !mtimeText) {
    process.stderr.write("usage: node scripts/make-tarball.ts <source-dir> <prefix> <out.tar.gz> <mtime-seconds>\n");
    process.exit(2);
  }
  const mtime = Number(mtimeText);
  const names = collect(source).sort((a, b) => (Buffer.compare(Buffer.from(a), Buffer.from(b))));
  const chunks: Buffer[] = [];
  for (const name of names) {
    const full = path.join(source, name);
    const stat = fs.lstatSync(full);
    const arcname = `${prefix}/${name}`;
    const isLink = stat.isSymbolicLink();
    const linkname = isLink ? fs.readlinkSync(full) : "";
    const data = isLink ? Buffer.alloc(0) : fs.readFileSync(full);
    let mode = 0o644;
    if (isLink) {
      mode = 0o777;
    } else {
      try {
        fs.accessSync(full, fs.constants.X_OK);
        mode = 0o755;
      } catch {
        mode = 0o644;
      }
    }
    if (needsPax(arcname) || needsPax(linkname)) {
      let records = "";
      if (needsPax(arcname)) {
        records += paxRecord("path", arcname);
      }
      if (needsPax(linkname)) {
        records += paxRecord("linkpath", linkname);
      }
      const pax = Buffer.from(records, "utf8");
      chunks.push(header({ name: `PaxHeader/${path.basename(arcname)}`.slice(0, 99), mode: 0o644, size: pax.length, mtime, type: "x" }));
      chunks.push(pax, pad(pax.length));
    }
    chunks.push(
      header({
        name: Buffer.from(arcname).subarray(0, 99).toString("utf8").replace(/�+$/u, ""),
        mode,
        size: data.length,
        mtime,
        type: isLink ? "2" : "0",
        linkname: Buffer.from(linkname).subarray(0, 99).toString("utf8").replace(/�+$/u, ""),
      }),
    );
    if (data.length > 0) {
      chunks.push(data, pad(data.length));
    }
  }
  chunks.push(Buffer.alloc(BLOCK * 2, 0));
  let tar = Buffer.concat(chunks);
  const record = BLOCK * 20;
  if (tar.length % record !== 0) {
    tar = Buffer.concat([tar, Buffer.alloc(record - (tar.length % record), 0)]);
  }
  fs.writeFileSync(output, zlib.gzipSync(tar, { level: 9 }));
}

main();
