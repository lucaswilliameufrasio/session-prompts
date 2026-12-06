/**
 * Parse reviewed prompt batches.
 *
 * Markdown batch format (what the `task-session-prompt` skill emits):
 *
 *     <!-- batch-note -->
 *     Why these prompts exist, recommended order, conflicts...
 *     <!-- /batch-note -->
 *
 *     <!-- session-prompt task="gh:owner/repo#12" checkout="/abs/checkout" title="Fix login" priority="P1" endpoint="pr" -->
 *     ...prompt body, any Markdown, multiline...
 *     <!-- /session-prompt -->
 *
 * Text outside the markers is ignored. JSON is also accepted:
 *
 *     {"note": "...", "prompts": [{"task": "...", "body": "...", "checkout": "...",
 *                                  "title": "...", "priority": "P1", "endpoint": "pr"}]}
 */

import { SpError } from "./errors.ts";
import { codePointSlice, pyLstrip, pyStrip } from "./util.ts";
import { splitLines } from "./sources.ts";

export interface PromptEntry {
  task: string;
  body: string;
  checkout?: string | null;
  title?: string | null;
  priority?: string | number | null;
  endpoint?: string | null;
  /** Metadata; not part of the prompt text or its dedup hash. */
  reply_language?: string | null;
}

export interface Batch {
  note: string | null;
  prompts: PromptEntry[];
}

const NOTE = /<!--\s*batch-note\s*-->\n?(?<body>[\s\S]*?)<!--\s*\/batch-note\s*-->/gu;
const PROMPT = /<!--\s*session-prompt\b(?<attrs>[^>]*?)-->\n?(?<body>[\s\S]*?)<!--\s*\/session-prompt\s*-->/gu;
const ATTR = /(?<key>[a-z_-]+)\s*=\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)')/gu;

const ALLOWED_ATTRS = new Set(["task", "checkout", "title", "priority", "endpoint", "reply_language"]);

function attrs(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of text.matchAll(ATTR)) {
    const key = (match.groups?.["key"] as string).replaceAll("-", "_");
    const value = (match.groups?.["dq"] ?? match.groups?.["sq"] ?? "") as string;
    if (!ALLOWED_ATTRS.has(key)) {
      throw new SpError("invalid_format", `unknown session-prompt attribute: ${key}`);
    }
    result[key] = value;
  }
  return result;
}

export function parseMarkdownBatch(text: string): Batch {
  const notes = [...text.matchAll(NOTE)].map((m) => pyStrip(m.groups?.["body"] as string));
  const prompts: PromptEntry[] = [];
  let index = 0;
  for (const match of text.matchAll(PROMPT)) {
    index += 1;
    const a = attrs(match.groups?.["attrs"] as string);
    if (!("task" in a)) {
      throw new SpError("invalid_format", `session-prompt #${index} has no task="..." attribute`);
    }
    const body = pyStrip(match.groups?.["body"] as string, "\n");
    if (!pyStrip(body)) {
      throw new SpError("invalid_format", `session-prompt #${index} (${a["task"]}) has an empty body`);
    }
    prompts.push({ ...a, task: a["task"] as string, body });
  }
  const note = notes.join("\n\n");
  return { note: note || null, prompts };
}

export function parseJsonBatch(text: string): Batch {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new SpError("invalid_format", `invalid JSON batch: ${(error as Error).message}`);
  }
  if (Array.isArray(data)) {
    data = { prompts: data };
  }
  const object = (data ?? {}) as { note?: string | null; prompts?: Record<string, unknown>[] };
  const prompts: PromptEntry[] = [];
  (object.prompts ?? []).forEach((item, i) => {
    const body = item["body"];
    if (!("task" in item) || !pyStrip(body === undefined || body === null ? "" : String(body))) {
      throw new SpError("invalid_format", `prompt #${i + 1} needs 'task' and a non-empty 'body'`);
    }
    const get = (k: string): string | null => {
      const v = item[k];
      return v === undefined || v === null ? null : String(v);
    };
    prompts.push({
      task: String(item["task"]),
      body: String(body),
      checkout: get("checkout"),
      title: get("title"),
      priority: (item["priority"] ?? null) as string | number | null,
      endpoint: get("endpoint"),
      reply_language: get("reply_language"),
    });
  });
  return { note: object.note ?? null, prompts };
}

export function parseBatch(text: string, format: "auto" | "markdown" | "json" = "auto"): Batch {
  const lead = pyLstrip(text);
  if (format === "json" || (format === "auto" && (lead.startsWith("{") || lead.startsWith("[")))) {
    return parseJsonBatch(text);
  }
  return parseMarkdownBatch(text);
}

export function titleFromBody(body: string): string | null {
  for (const line of splitLines(body)) {
    const stripped = pyStrip(pyLstrip(pyStrip(line), "#"));
    if (stripped) {
      return codePointSlice(stripped, 80);
    }
  }
  return null;
}
