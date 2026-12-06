/** Build self-contained kickoff prompts from bundled templates. */

import fs from "node:fs";
import path from "node:path";

import { TEMPLATES_DIR } from "./config.ts";
import { SpError } from "./errors.ts";
import { describeHowToRead } from "./sources.ts";
import type { TaskRef } from "./taskref.ts";
import { nowSeconds, pyRepr, pyRstrip, pyStrip, strftime, substituteTemplate } from "./util.ts";

export const ENDPOINTS: Record<string, string> = {
  local: "local validation only: implement and verify locally; do not commit, push or publish.",
  commit: "commit locally on an appropriate branch after local validation; do not push.",
  pr: "push a branch and open (or update) a pull request after local validation; do not merge.",
  merge: "merge through the repository's normal process after review and validation.",
  release: "cut a release following the repository's release process.",
  deploy: "deploy following the repository's deploy process and verify the deployed result.",
};
const ENDPOINT_ALIASES: Record<string, string> = {
  "local-validation": "local",
  validate: "local",
  validation: "local",
  "pull-request": "pr",
};

const LANGUAGE_NAMES: Record<string, string> = {
  "pt-br": "Brazilian Portuguese", "pt-pt": "European Portuguese", pt: "Portuguese",
  en: "English", "en-us": "English", "en-gb": "British English", es: "Spanish", fr: "French",
  de: "German", it: "Italian", ja: "Japanese", ko: "Korean", zh: "Chinese",
  "zh-cn": "Simplified Chinese", "zh-tw": "Traditional Chinese", nl: "Dutch", ru: "Russian",
};
const TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u;
export const FALLBACK_REPLY_LINE = "Reply to the user in the language they write in.";
const REPLY_LINE = /^Reply to the user in .+\.$/u;

/** Validate a BCP 47-style language tag such as pt-BR. Never derived from the system's language settings. */
export function normalizeReplyLanguage(value: string | null | undefined): string | null {
  if (value === null || value === undefined || !pyStrip(value)) {
    return null;
  }
  const tag = pyStrip(value).replaceAll("_", "-");
  if (!TAG.test(tag)) {
    throw new SpError(
      "invalid_reply_language",
      `invalid reply language ${pyRepr(value)}; use a language tag such as pt-BR, en or es`,
      "replyLanguage",
    );
  }
  const parts = tag.split("-");
  return [(parts[0] as string).toLowerCase(), ...parts.slice(1).map((p) => (p.length === 2 ? p.toUpperCase() : p))].join("-");
}

/** The one line a kickoff adds about the conversation language (kickoff text stays English). */
export function replyLine(tag: string | null | undefined): string {
  if (!tag) {
    return FALLBACK_REPLY_LINE;
  }
  const name = LANGUAGE_NAMES[tag.toLowerCase()];
  if (name) {
    return `Reply to the user in ${name} (${tag}).`;
  }
  return `Reply to the user in the language with tag ${tag}.`;
}

/**
 * Append the reply-language line to a saved prompt at launch time (not stored in the body).
 *
 * A trailing reply-language line already in the text (drafts carry one) is replaced, so the
 * resolved language always wins and the line is never duplicated.
 */
export function withReplyLine(prompt: string, tag: string | null | undefined): string {
  const lines = pyRstrip(prompt, "\n").split("\n");
  while (lines.length > 0 && REPLY_LINE.test(pyStrip(lines[lines.length - 1] as string))) {
    lines.pop();
    while (lines.length > 0 && !pyStrip(lines[lines.length - 1] as string)) {
      lines.pop();
    }
  }
  return lines.join("\n") + "\n\n" + replyLine(tag) + "\n";
}

export function normalizeEndpoint(value: string | null | undefined): string {
  if (!value) {
    return "local";
  }
  const key = ENDPOINT_ALIASES[value.toLowerCase()] ?? value.toLowerCase();
  if (!(key in ENDPOINTS)) {
    throw new SpError(
      "invalid_endpoint",
      `unknown endpoint ${pyRepr(value)}; use one of: ${Object.keys(ENDPOINTS).join(", ")}`,
      "endpoint",
    );
  }
  return key;
}

function template(name: string): string {
  return fs.readFileSync(path.join(TEMPLATES_DIR, name), "utf8");
}

export function startKickoff(options: {
  ref: TaskRef;
  title: string | null;
  checkout: string;
  endpoint: string | null;
  trackerUpdates: boolean;
  brief: string | null;
  replyLanguage?: string | null;
}): string {
  const endpoint = normalizeEndpoint(options.endpoint);
  let briefSection = "";
  if (options.brief && pyStrip(options.brief)) {
    briefSection = "\n## Brief supplied with the reference (may be stale; the source wins)\n\n" + pyStrip(options.brief) + "\n";
  }
  return substituteTemplate(template("start-kickoff.md"), {
    task_label: options.ref.short + (options.title ? ` - ${options.title}` : ""),
    task_key: options.ref.key,
    read_hint: describeHowToRead(options.ref).replaceAll("\n", "\n  "),
    checkout: options.checkout,
    endpoint,
    endpoint_meaning: ENDPOINTS[endpoint] as string,
    tracker_policy: options.trackerUpdates
      ? "authorized, but only for milestones actually reached"
      : "NOT authorized; report the status you would set instead",
    brief_section: briefSection,
    reply_line: replyLine(options.replyLanguage ?? null),
  });
}

export interface GenerateTask {
  ref: TaskRef;
  checkout: string | null;
  brief: string | null;
}

export function generateKickoff(options: {
  tasks: GenerateTask[];
  endpoint: string | null;
  draftsFile: string;
  replyLanguage?: string | null;
}): string {
  const lines: string[] = [];
  for (const { ref, checkout, brief } of options.tasks) {
    lines.push(`- \`${ref.key}\``);
    lines.push(`  - Checkout: ${checkout || "UNRESOLVED (do not guess; say it is unresolved)"}`);
    lines.push("  - Source: " + describeHowToRead(ref).replaceAll("\n", "\n    "));
    if (brief) {
      lines.push("  - Supplied brief:\n    " + pyStrip(brief).replaceAll("\n", "\n    "));
    }
  }
  return substituteTemplate(template("generate-kickoff.md"), {
    task_list: lines.join("\n"),
    endpoint: normalizeEndpoint(options.endpoint),
    drafts_file: options.draftsFile,
    reply_line: replyLine(options.replyLanguage ?? null),
    reply_attr: options.replyLanguage ?? "",
  });
}

export function draftsFilename(): string {
  return strftime("drafts-%Y%m%d-%H%M%S.md", nowSeconds());
}
