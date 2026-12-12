/** session-prompts command line interface (built only on src/core/operations.ts). */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as ops from "../core/operations.ts";
import type { LaunchPlan, OpContext, PlanResult, PromptRow } from "../core/operations.ts";
import { SpError, ValidationFailed } from "../core/errors.ts";
import { ENDPOINTS } from "../core/kickoff.ts";
import { renderLaunchReport } from "../core/launcher.ts";
import { renderNext } from "../core/readiness.ts";
import { formatPriority } from "../core/taskref.ts";
import { expandUser, pyJson, pyStrip, resolvePath, shQuote, strftime } from "../core/util.ts";
import { commandHelp, parseArgs, UsageError } from "./args.ts";
import type { CommandSpec, OptSpec, Parsed } from "./args.ts";

const PROG = "session-prompts";
const EXIT_USAGE = 2;

class CliError extends Error {}

type Args = Parsed;
type Handler = (args: Args, ctx: OpContext) => number | Promise<number>;

interface Command extends CommandSpec {
  run: Handler;
}

function out(text = ""): void {
  process.stdout.write(text + "\n");
}

function ts(value: number | null | undefined): string {
  return !value ? "-" : strftime("%Y-%m-%d %H:%M", value);
}

function str(args: Args, key: string): string | null {
  const v = args[key];
  return v === null || v === undefined ? null : String(v);
}

function num(args: Args, key: string): number | null {
  const v = args[key];
  return v === null || v === undefined ? null : Number(v);
}

function readInput(file: string | null): { text: string; sourceName: string; baseDir: string } {
  if (file === null || file === "-") {
    return { text: fs.readFileSync(0, "utf8"), sourceName: "stdin", baseDir: process.cwd() };
  }
  const expanded = expandUser(file);
  let isFile = false;
  try {
    isFile = fs.statSync(expanded).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) {
    throw new CliError(`input file not found: ${expanded}`);
  }
  const resolved = resolvePath(expanded);
  return { text: fs.readFileSync(resolved, "utf8"), sourceName: resolved, baseDir: path.dirname(resolved) };
}

function readTextFile(file: string): string {
  return fs.readFileSync(expandUser(file), "utf8");
}

// --- option groups -----------------------------------------------------------------

const REPLY_OPT: OptSpec = {
  flag: "--reply-language",
  dest: "reply_language",
  kind: "string",
  metavar: "TAG",
  help:
    "language the session uses with the person, as a tag such as pt-BR or en. Default: the saved prompt's, " +
    "then [defaults] reply_language in config, else the language the person writes in. Never taken from the system settings.",
};

const MODEL_HELP =
  "model id for the session, passed as the harness's own --model (claude, grok, antigravity; `agy models` lists ids). " +
  "opencode has no interactive model flag, so --model with it is refused. Default: the project's saved model for that harness, else the harness's own";

function herdrOpts(): OptSpec[] {
  return [
    { flag: "--harness", dest: "harness", kind: "string", help: "claude, opencode, grok or antigravity (default: project defaults, then [defaults] harness in config)" },
    { flag: "--model", dest: "model", kind: "string", metavar: "ID", help: MODEL_HELP },
    { flag: "--workspace", dest: "workspace", kind: "string", help: "Herdr workspace id or unique label (default: project defaults, then config; never falls back to the active one)" },
    { flag: "--focus", dest: "focus", kind: "bool", help: "focus the new tab (default: do not steal focus)" },
    { flag: "--confirm-timeout", dest: "confirm_timeout", kind: "float", default: 20, help: "seconds to wait for confirmed startup" },
    { flag: "--dry-run", dest: "dry_run", kind: "bool", help: "validate and print the plan and prompt; create nothing" },
    REPLY_OPT,
  ];
}

// --- shared output -------------------------------------------------------------------

function reportAdd(result: ops.AddResult): void {
  if (result.action === "added") {
    out(`added prompt #${result.promptId} for ${result.taskKey}`);
  } else {
    out(`skipped: ${result.note} as #${result.promptId} for ${result.taskKey}`);
  }
  if (result.conflicts.length > 0) {
    const ids = [result.promptId, ...result.conflicts].map((i) => `#${i}`).join(", ");
    out(
      `CONFLICT: ${result.taskKey} has several active prompts (${ids}). Both are kept; ` +
        "archive the one you do not want with `session-prompts archive <id>`.",
    );
  }
}

function reportImport(result: ops.ImportResult): number {
  for (const r of result.results) {
    reportAdd(r);
  }
  if (result.batchId === null) {
    out(`nothing new: ${result.added} added, ${result.skipped} skipped (no batch recorded)`);
  } else {
    out(`batch #${result.batchId}: ${result.added} added, ${result.skipped} skipped` + (result.noteSaved ? " (note saved)" : ""));
  }
  return 0;
}

function planOrFail(result: PlanResult): LaunchPlan {
  if (!result.ok) {
    throw new ValidationFailed(result.errors);
  }
  return result.plan;
}

function printPlan(plan: LaunchPlan): number {
  const ws = plan.workspace;
  out(
    `DRY RUN - nothing was created\n  Workspace: ${ws ? `${ws.label} (${ws.id})` : "-"}\n` +
      `  Checkout:  ${plan.checkout}\n  Harness:   ${plan.harness.name} (${plan.harness.binary})\n` +
      `  Model:     ${plan.model ?? "harness default"}\n` +
      `  Command:   ${plan.argv.slice(0, -1).map(shQuote).join(" ")} <the prompt below>\n` +
      `  Tab label: ${plan.title}\n` +
      "-".repeat(60),
  );
  out(plan.prompt);
  return 0;
}

async function runPlan(plan: LaunchPlan, args: Args, ctx: OpContext): Promise<number> {
  if (args["dry_run"]) {
    return printPlan(plan);
  }
  const report = await ops.launch(plan, { confirmTimeout: num(args, "confirm_timeout") ?? 20, focus: Boolean(args["focus"]) }, ctx);
  out(renderLaunchReport(report));
  return report.exitCode;
}

// --- commands --------------------------------------------------------------------------

function cmdImport(args: Args, ctx: OpContext): number {
  const input = readInput(str(args, "file"));
  const task = str(args, "task");
  if (task) {
    if (!pyStrip(input.text)) {
      throw new CliError("empty prompt body");
    }
    return reportImport(
      ops.savePrompt(
        {
          taskRef: task,
          body: input.text,
          checkout: str(args, "checkout"),
          title: str(args, "title"),
          priority: str(args, "priority"),
          endpoint: str(args, "endpoint"),
          replyLanguage: str(args, "reply_language"),
          note: str(args, "note"),
          sourceName: input.sourceName,
          baseDir: input.baseDir,
        },
        ctx,
      ),
    );
  }
  return reportImport(
    ops.importBatch(
      {
        text: input.text,
        format: (str(args, "format") ?? "auto") as "auto" | "markdown" | "json",
        note: str(args, "note"),
        replyLanguage: str(args, "reply_language"),
        sourceName: input.sourceName,
        baseDir: input.baseDir,
      },
      ctx,
    ),
  );
}

function cmdList(args: Args, ctx: OpContext): number {
  const all = Boolean(args["all"]);
  const rows = ops.listPrompts(
    {
      status: all ? "all" : args["archived"] ? "archived" : "active",
      taskRef: str(args, "task"),
      query: str(args, "query"),
      project: str(args, "project"),
    },
    ctx,
  );
  if (args["json"]) {
    out(pyJson(rows.map(({ in_conflict: _c, ...row }) => row)));
    return 0;
  }
  if (rows.length === 0) {
    out("no prompts" + (all ? "" : " (active); use --all to include archived"));
    return 0;
  }
  for (const row of rows) {
    const flag = row.in_conflict ? " CONFLICT" : "";
    out(
      `#${String(row.id).padEnd(4)} ${row.status.padEnd(8)} ${formatPriority(row.priority).padEnd(3)} ${row.task_key}  ` +
        `${row.title || ""}  checkout=${row.checkout || "UNRESOLVED"}  launched=${ts(row.launched_at)}${flag}`,
    );
  }
  return 0;
}

function launchCommand(row: PromptRow, harness: string | null, workspace: string | null, reply: string | null): string {
  const entry = shQuote(ops.paths().entry);
  const lang = ops.resolveReplyLanguage(reply, row);
  const flag = reply ? ` --reply-language ${lang.tag}` : "";
  const h = harness || "<claude|opencode|grok|antigravity>";
  return (
    `# reply language: ${lang.tag || "the language the person writes in"} (${lang.source})\n` +
    `session-prompts launch ${row.id} --harness ${h} ` +
    `--workspace ${workspace ? shQuote(workspace) : "<workspace-id-or-label>"}${flag}\n` +
    "# without Herdr, in the current terminal:\n" +
    `session-prompts exec ${row.id} --harness ${h}${flag}\n` +
    `# if session-prompts is not on PATH: ${entry} launch ${row.id} ...`
  );
}

function cmdShow(args: Args, ctx: OpContext): number {
  const detail = ops.getPrompt(num(args, "id") as number, ctx);
  const row = detail.prompt;
  if (args["body"]) {
    process.stdout.write(row.body);
    return 0;
  }
  if (args["command"]) {
    out(launchCommand(row, str(args, "harness"), str(args, "workspace"), str(args, "reply_language")));
    return 0;
  }
  out(`Prompt #${row.id} (${row.status})`);
  out(`  Task:      ${row.task_key}`);
  out(`  Title:     ${row.title || "-"}`);
  out(`  Checkout:  ${row.checkout || "UNRESOLVED (set with session-prompts set-checkout)"}`);
  out(`  Priority:  ${formatPriority(row.priority)}   Endpoint: ${row.endpoint || "local (default)"}`);
  out(`  Reply in:  ${detail.replyLanguage.tag || "the language the person writes in"} (${detail.replyLanguage.source})`);
  out(`  Created:   ${ts(row.created_at)}   Launched: ${ts(row.launched_at)}`);
  if (detail.batch !== null) {
    out(`  Batch:     #${detail.batch.id} from ${detail.batch.source_name}`);
    if (detail.batch.note) {
      out("  Batch note:\n    " + detail.batch.note.replaceAll("\n", "\n    "));
    }
  }
  if (detail.versions > 0) {
    out(`  Versions:  ${detail.versions} earlier (session-prompts versions ${row.id})`);
  }
  if (detail.conflicts.length > 0) {
    out("  CONFLICT: other active prompts for this task: " + detail.conflicts.map((i) => `#${i}`).join(", "));
  }
  for (const launch of detail.launches) {
    out(
      `  Launch #${launch.id}: ${launch.mode} ${launch.harness}${launch.model ? ` model=${launch.model}` : ""} ws=${launch.workspace_label || "-"} ` +
        `tab=${launch.tab_id || "-"} state=${launch.state} at ${ts(launch.created_at)}`,
    );
  }
  out("-".repeat(60));
  process.stdout.write(row.body);
  return 0;
}

function cmdStatus(status: "archived" | "active"): Handler {
  return (args, ctx) => {
    const ids = args["ids"] as number[];
    const changes = status === "archived" ? ops.archive(ids, ctx) : ops.unarchive(ids, ctx);
    for (const change of changes) {
      out(`prompt #${change.promptId} ${status}`);
      if (change.conflicts.length > 0) {
        out(`CONFLICT: ${change.taskKey} now has active prompts ` + [change.promptId, ...change.conflicts].map((i) => `#${i}`).join(", "));
      }
    }
    return 0;
  };
}

function cmdSetCheckout(args: Args, ctx: OpContext): number {
  ops.setCheckout(num(args, "id") as number, str(args, "path") as string, ctx);
  out(`prompt #${num(args, "id")} checkout set`);
  return 0;
}

function cmdSetReplyLanguage(args: Args, ctx: OpContext): number {
  const result = ops.setReplyLanguage(num(args, "id") as number, str(args, "tag"), ctx);
  const shown = result.replyLanguage || "unset (falls back to the config default, then the person's language)";
  out(`prompt #${result.promptId} reply language: ${shown}`);
  return 0;
}

function cmdNext(args: Args, ctx: OpContext): number {
  const report = ops.nextWork(ctx);
  out(args["json"] ? pyJson(report) : renderNext(report));
  return 0;
}

function cmdSync(args: Args, ctx: OpContext): number {
  const cached = ops.syncTasks(args["targets"] as string[], ctx);
  for (const t of cached) {
    out(`cached ${t.key}: ${t.status} ${formatPriority(t.priority)} ${t.title || ""}`);
  }
  out(`${cached.length} task(s) cached`);
  return 0;
}

function cmdRecord(args: Args, ctx: OpContext): number {
  const brief = str(args, "brief");
  const t = ops.recordTask(
    str(args, "ref") as string,
    {
      title: str(args, "title"),
      status: str(args, "status"),
      priority: str(args, "priority"),
      dependsOn: args["depends_on"] as string[],
      brief: brief ? readTextFile(brief) : null,
      url: str(args, "url"),
      checkout: str(args, "checkout"),
    },
    ctx,
  );
  out(`recorded ${t.key}: ${t.status} ${formatPriority(t.priority)} (manual; not verified against a tracker)`);
  return 0;
}

async function cmdGenerate(args: Args, ctx: OpContext): Promise<number> {
  const plan = planOrFail(
    await ops.resolveGeneratePlan(
      {
        taskRefs: args["refs"] as string[],
        harness: str(args, "harness"),
        model: str(args, "model"),
        workspace: str(args, "workspace"),
        cwd: str(args, "cwd"),
        endpoint: str(args, "endpoint"),
        replyLanguage: str(args, "reply_language"),
      },
      ctx,
    ),
  );
  return runPlan(plan, args, ctx);
}

async function cmdLaunch(args: Args, ctx: OpContext): Promise<number> {
  const plan = planOrFail(
    await ops.resolveLaunchPlan(
      {
        promptId: num(args, "id"),
        harness: str(args, "harness"),
        model: str(args, "model"),
        workspace: str(args, "workspace"),
        checkout: str(args, "cwd"),
        replyLanguage: str(args, "reply_language"),
      },
      ctx,
    ),
  );
  return runPlan(plan, args, ctx);
}

async function cmdStart(args: Args, ctx: OpContext): Promise<number> {
  const brief = str(args, "brief");
  const plan = planOrFail(
    await ops.resolveLaunchPlan(
      {
        taskRef: str(args, "ref"),
        harness: str(args, "harness"),
        model: str(args, "model"),
        workspace: str(args, "workspace"),
        checkout: str(args, "cwd"),
        endpoint: str(args, "endpoint"),
        replyLanguage: str(args, "reply_language"),
        title: str(args, "title"),
        brief: brief ? readTextFile(brief) : null,
        trackerUpdates: Boolean(args["tracker_updates"]),
      },
      ctx,
    ),
  );
  return runPlan(plan, args, ctx);
}

async function cmdExec(args: Args, ctx: OpContext): Promise<number> {
  const plan = planOrFail(
    await ops.resolveLaunchPlan(
      {
        promptId: num(args, "id"),
        harness: str(args, "harness"),
        model: str(args, "model"),
        checkout: str(args, "cwd"),
        replyLanguage: str(args, "reply_language"),
        forExec: true,
      },
      ctx,
    ),
  );
  if (args["dry_run"]) {
    out(pyJson({ cwd: plan.checkout, argv: plan.argv }));
    return 0;
  }
  return ops.execInTerminal(plan, ctx);
}

function cmdHistory(args: Args, ctx: OpContext): number {
  const rows = ops.listLaunches({ promptId: num(args, "prompt"), limit: num(args, "limit") ?? 20 }, ctx);
  if (args["json"]) {
    out(pyJson(rows));
    return 0;
  }
  for (const l of rows) {
    out(
      `#${l.id} ${ts(l.created_at)} ${l.mode.padEnd(8)} ${l.harness.padEnd(8)} ` +
        (l.model ? `model=${l.model} ` : "") +
        `prompt=${l.prompt_id || "-"} ws=${l.workspace_label || "-"}(${l.workspace_id || "-"}) ` +
        `tab=${l.tab_id || "-"} pane=${l.pane_id || "-"} state=${l.state}` +
        (l.detail ? ` - ${l.detail}` : ""),
    );
  }
  return 0;
}

function cmdVerifyReport(args: Args): number {
  const input = readInput(str(args, "file"));
  let ledger: Record<string, unknown>;
  try {
    ledger = JSON.parse(input.text) as Record<string, unknown>;
  } catch (error) {
    throw new CliError(`invalid ledger JSON: ${(error as Error).message}`);
  }
  const result = ops.verifyReport(ledger);
  out(result.text);
  return args["strict"] && !result.summary.accepted ? 3 : 0;
}

function cmdPaths(_args: Args, ctx: OpContext): number {
  const p = ops.paths(ctx);
  out(`toolkit:   ${p.toolkit}`);
  out(`entry:     ${p.entry}`);
  out(`database:  ${p.database}`);
  out(`data dir:  ${p.dataDir}`);
  out(`config:    ${p.config}`);
  out(`skills:    ${p.skills}`);
  out(`bootstrap: ${p.bootstrap}`);
  return 0;
}

async function cmdDoctor(args: Args, ctx: OpContext): Promise<number> {
  const r = await ops.doctor(ctx);
  if (args["json"]) {
    out(JSON.stringify(r, null, 2));
    return r.ok ? 0 : 1;
  }
  out(`session-prompts v${r.version} (${r.toolkit})`);
  out(`node:     ${r.node.version} (${r.node.path})`);
  const db = r.database;
  if (db.error) {
    out(`database: ERROR ${db.error}`);
  } else if (!db.exists) {
    out(`database: ${db.path} (not created yet; the first command that saves creates it)`);
  } else {
    const c = db.counts ?? {};
    const schema = db.schemaVersion === db.expectedSchemaVersion ? `schema ${db.schemaVersion}` : `schema ${db.schemaVersion ?? "?"}, upgraded in place on first use`;
    out(
      `database: ${db.path} (ok; ${schema}; ${c["prompts"] ?? 0} prompts (${c["active_prompts"] ?? 0} active), ` +
        `${c["tasks"] ?? 0} tasks, ${c["launches"] ?? 0} launches, ${c["prompt_versions"] ?? 0} versions, ${c["project_defaults"] ?? 0} project defaults)`,
    );
  }
  out(r.config.error ? `config:   ERROR ${r.config.error}` : `config:   ${r.config.path} (${r.config.present ? "present" : "absent, defaults used"})`);
  for (const h of r.harnesses) {
    const name = h.name === "antigravity" ? "agy" : h.name;
    const override = h.override ? ` [override: ${h.candidate}]` : "";
    out(`${(name + ":").padEnd(9)} ${h.path ?? "not found"}${override}`);
  }
  out(`${"gh:".padEnd(9)} ${r.gh.path ?? "not found"} (only needed for GitHub Issues; not called)`);
  out(`${"herdr:".padEnd(9)} ${r.herdr.path ?? "not found"}`);
  if (r.herdr.reachable) {
    out("herdr:    " + (r.herdr.workspaces.map((w) => `${w.label} (${w.id})`).join(", ") || "no workspaces"));
  } else if (r.herdr.path !== null) {
    out(`herdr:    not reachable (${r.herdr.error})`);
  }
  if (r.projectDefaults.length === 0) {
    out("defaults: none saved");
  }
  for (const d of r.projectDefaults) {
    out(`defaults: ${d.projectKey}: ${d.problems.length > 0 ? "PROBLEM " + d.problems.join("; ") : "ok"}`);
  }
  if (r.problems.length > 0) {
    out(`problems: ${r.problems.length}`);
  }
  return r.ok ? 0 : 1;
}

function openEditor(initial: string): string {
  const editor = process.env["VISUAL"] || process.env["EDITOR"];
  if (!editor) {
    throw new CliError("no editor: set $VISUAL or $EDITOR, or pass --file <path> (or - for stdin)");
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-prompts-edit-"));
  try {
    const file = path.join(dir, "prompt.md");
    fs.writeFileSync(file, initial, { mode: 0o600 });
    const proc = spawnSync("sh", ["-c", `${editor} "$1"`, "sh", file], { stdio: "inherit" });
    if (proc.error || proc.status !== 0) {
      throw new CliError(`editor exited with ${proc.error ? proc.error.message : `status ${proc.status}`}; nothing was changed`);
    }
    return fs.readFileSync(file, "utf8");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function cmdEdit(args: Args, ctx: OpContext): number {
  const id = num(args, "id") as number;
  const file = str(args, "file");
  const title = str(args, "title");
  let body: string | null = null;
  if (file !== null) {
    body = readInput(file).text;
  } else if (title === null) {
    body = openEditor(ops.getPrompt(id, ctx).prompt.body);
  }
  const result = ops.editPrompt(id, { body, title, note: str(args, "note") }, ctx);
  if (!result.changed) {
    out(`prompt #${id} unchanged`);
  } else {
    out(`prompt #${id} edited; the previous text is version ${result.savedVersion} (session-prompts versions ${id})`);
  }
  return 0;
}

function cmdVersions(args: Args, ctx: OpContext): number {
  const id = num(args, "id") as number;
  const list = ops.listVersions(id, ctx);
  if (args["json"]) {
    out(pyJson(list));
    return 0;
  }
  const show = num(args, "show");
  if (show !== null) {
    const v = list.versions.find((x) => x.version === show);
    if (v === undefined) {
      throw new SpError("version_not_found", `prompt ${id} has no version ${show}`);
    }
    process.stdout.write(v.body);
    return 0;
  }
  if (list.versions.length === 0) {
    out(`prompt #${id} has no earlier versions`);
  }
  for (const v of list.versions) {
    out(`v${String(v.version).padEnd(3)} ${ts(v.created_at)}  ${v.body_sha256.slice(0, 12)}  ${v.title || "-"}` + (v.note ? `  (${v.note})` : ""));
  }
  out(`now  ${list.current.body_sha256.slice(0, 12)}  ${list.current.title || "-"}`);
  return 0;
}

function cmdRestoreVersion(args: Args, ctx: OpContext): number {
  const id = num(args, "id") as number;
  const n = num(args, "version") as number;
  const result = ops.restoreVersion(id, n, { note: str(args, "note") }, ctx);
  if (!result.changed) {
    out(`prompt #${id} already matches version ${n}; nothing changed`);
  } else {
    out(`prompt #${id} restored to version ${n}; the replaced text is version ${result.savedVersion}`);
  }
  return 0;
}

function cmdConflicts(args: Args, ctx: OpContext): number {
  const groups = ops.conflicts(ctx);
  if (args["json"]) {
    out(pyJson(groups));
    return 0;
  }
  if (groups.length === 0) {
    out("no conflicts");
    return 0;
  }
  for (const g of groups) {
    out(`${g.taskKey}:`);
    for (const p of g.prompts) {
      out(`  #${p.id}  ${ts(p.created_at)}  launched=${ts(p.launched_at)}  ${p.title || ""}`);
    }
  }
  out("Keep one per task and archive the others with `session-prompts archive <id>`.");
  return 0;
}

function cmdProjects(args: Args, ctx: OpContext): number {
  const projects = ops.listProjects(ctx);
  if (args["json"]) {
    out(pyJson(projects));
    return 0;
  }
  if (projects.length === 0) {
    out("no projects yet");
  }
  for (const p of projects) {
    out(`${p.projectKey}  prompts=${p.activePrompts} active, ${p.archivedPrompts} archived  tasks=${p.cachedTasks}` + (p.defaults ? "  defaults=yes" : ""));
  }
  return 0;
}

function describeDefaults(d: ops.ProjectDefaultsRow): string {
  return `${d.project_key}\n  checkout:  ${d.checkout ?? "-"}\n  harness:   ${d.harness ?? "-"}\n  model:     ${d.model ?? "-"}\n  workspace: ${d.workspace ?? "-"}`;
}

async function cmdDefaults(args: Args, ctx: OpContext): Promise<number> {
  const action = str(args, "action");
  const key = str(args, "key");
  if (action === "list") {
    const rows = key ? [ops.getDefaults(key, ctx)].filter((r): r is ops.ProjectDefaultsRow => r !== null) : ops.getDefaults(ctx);
    if (args["json"]) {
      out(pyJson(rows));
      return 0;
    }
    if (rows.length === 0) {
      out(key ? `no defaults saved for ${ops.resolveProjectKey(key)}` : "no project defaults saved");
    }
    for (const row of rows) {
      out(describeDefaults(row));
    }
    return 0;
  }
  if (!key) {
    throw new CliError(`defaults ${action} needs a task reference or project key`);
  }
  if (action === "set") {
    const checkout = str(args, "checkout");
    const harness = str(args, "harness");
    const workspace = str(args, "workspace");
    const model = str(args, "model");
    if (!checkout && !harness && !workspace && !model) {
      throw new CliError("defaults set needs at least one of --checkout, --harness, --model, --workspace");
    }
    const result = await ops.setDefaults(key, { checkout, harness, workspace, model }, ctx);
    for (const warning of result.warnings) {
      out(`warning: ${warning}`);
    }
    if (result.defaults) {
      out("saved " + describeDefaults(result.defaults));
    }
    return 0;
  }
  if (action === "unset") {
    const fields = (args["field"] as string[]).map((f) => {
      if (!["checkout", "harness", "workspace", "model"].includes(f)) {
        throw new CliError(`unknown field ${f}; use checkout, harness, model or workspace`);
      }
      return f as ops.DefaultsField;
    });
    const row = ops.unsetDefaults(key, fields, ctx);
    out(row ? "now " + describeDefaults(row) : `defaults removed for ${ops.resolveProjectKey(key)}`);
    return 0;
  }
  throw new CliError(`unknown defaults action ${action}; use list, set or unset`);
}

async function cmdUpdate(args: Args): Promise<number> {
  const options = { repo: str(args, "repo"), version: str(args, "version") };
  if (args["check"]) {
    const c = await ops.checkForUpdate(options);
    out(`running:   ${c.current}`);
    out(`${c.source === "latest" ? "latest:    " : "requested: "}${c.target} (${c.repo})`);
    if (!c.installed) {
      out("note:      this copy runs from a Git checkout; `update` only updates installed releases");
    }
    if (c.comparison === "newer") {
      out(`update available: run \`session-prompts update${options.version ? ` --version ${c.target}` : ""}\``);
    } else if (c.comparison === "same") {
      out("up to date");
    } else {
      out(`${c.target} is older than the running version`);
    }
    return 0;
  }
  const result = await ops.update(options);
  out(result.message);
  return result.exitCode;
}

// --- parser ------------------------------------------------------------------------------

const DB_OPT: OptSpec = { flag: "--db", dest: "db", kind: "string", help: "SQLite database path (must be outside any Git work tree)" };

function importCommand(name: string): Command {
  return {
    name,
    help: "save reviewed prompts from a file or stdin" + (name === "add" ? " (alias of import)" : ""),
    description: "Save reviewed prompts. Identical reimports are skipped; a different active prompt for the same task is kept and reported as a conflict.",
    positionals: [{ name: "file", kind: "string", nargs: "?", help: "input file, or - / omitted for stdin" }],
    options: [
      { flag: "--format", dest: "format", kind: "string", choices: ["auto", "markdown", "json"], default: "auto", help: "input format" },
      { flag: "--note", dest: "note", kind: "string", help: "batch note to store with this import" },
      { flag: "--task", dest: "task", kind: "string", help: "treat the whole input as ONE prompt body for this task reference" },
      { flag: "--checkout", dest: "checkout", kind: "string", help: "with --task: checkout for the prompt" },
      { flag: "--title", dest: "title", kind: "string", help: "with --task: prompt title" },
      { flag: "--priority", dest: "priority", kind: "string", help: "with --task: priority (P0-P4, high, ...)" },
      { flag: "--endpoint", dest: "endpoint", kind: "string", help: `with --task: delivery endpoint (${Object.keys(ENDPOINTS).join(", ")})` },
      {
        flag: "--reply-language",
        dest: "reply_language",
        kind: "string",
        metavar: "TAG",
        help: "record this reply language (e.g. pt-BR) with prompts that do not set one; metadata only, not part of the prompt text or its deduplication",
      },
    ],
    run: cmdImport,
  };
}

const COMMANDS: Command[] = [
  importCommand("import"),
  importCommand("add"),
  {
    name: "list",
    help: "list saved prompts",
    positionals: [],
    options: [
      { flag: "--all", dest: "all", kind: "bool", help: "include archived prompts" },
      { flag: "--archived", dest: "archived", kind: "bool", help: "only archived prompts" },
      { flag: "--task", dest: "task", kind: "string", help: "only prompts for this task reference" },
      { flag: "--project", dest: "project", kind: "string", help: "only prompts of this project (key, task reference, gh:owner/repo or md:<dir>)" },
      { flag: "--query", dest: "query", kind: "string", help: "only prompts whose title, body or task contains this text" },
      { flag: "--json", dest: "json", kind: "bool", help: "JSON output" },
    ],
    run: cmdList,
  },
  {
    name: "show",
    help: "show a prompt, its batch note and launch history",
    positionals: [{ name: "id", kind: "int", nargs: "1" }],
    options: [
      { flag: "--body", dest: "body", kind: "bool", help: "print only the prompt body" },
      { flag: "--command", dest: "command", kind: "bool", help: "print copyable launch/exec commands" },
      { flag: "--harness", dest: "harness", kind: "string", help: "harness for --command" },
      { flag: "--workspace", dest: "workspace", kind: "string", help: "workspace for --command" },
      REPLY_OPT,
    ],
    run: cmdShow,
  },
  {
    name: "edit",
    help: "edit a saved prompt's text or title (the previous text is kept as a version)",
    description:
      "Edit a saved prompt. With --file (or - for stdin) the body is replaced; with only --title just the title changes; " +
      "with neither, $VISUAL/$EDITOR opens the current body. The previous state is saved as a version first.",
    positionals: [{ name: "id", kind: "int", nargs: "1" }],
    options: [
      { flag: "--file", dest: "file", kind: "string", metavar: "F", help: "new body from this file, or - for stdin" },
      { flag: "--title", dest: "title", kind: "string", metavar: "T", help: "new title" },
      { flag: "--note", dest: "note", kind: "string", metavar: "N", help: "why it changed (stored with the saved version)" },
    ],
    run: cmdEdit,
  },
  {
    name: "versions",
    help: "list the earlier versions of a prompt",
    positionals: [{ name: "id", kind: "int", nargs: "1" }],
    options: [
      { flag: "--show", dest: "show", kind: "int", metavar: "N", help: "print the body of version N" },
      { flag: "--json", dest: "json", kind: "bool", help: "JSON output" },
    ],
    run: cmdVersions,
  },
  {
    name: "restore-version",
    help: "make an earlier version current again (recorded as a new version)",
    positionals: [
      { name: "id", kind: "int", nargs: "1" },
      { name: "version", kind: "int", nargs: "1" },
    ],
    options: [{ flag: "--note", dest: "note", kind: "string", metavar: "N", help: "note stored with the replaced text" }],
    run: cmdRestoreVersion,
  },
  {
    name: "archive",
    help: "archive prompts (does not touch the tracker)",
    positionals: [{ name: "ids", kind: "int", nargs: "+" }],
    options: [],
    run: cmdStatus("archived"),
  },
  {
    name: "unarchive",
    help: "restore archived prompts (does not touch the tracker)",
    positionals: [{ name: "ids", kind: "int", nargs: "+" }],
    options: [],
    run: cmdStatus("active"),
  },
  {
    name: "conflicts",
    help: "tasks with several active prompts (resolve by archiving the one not kept)",
    positionals: [],
    options: [{ flag: "--json", dest: "json", kind: "bool", help: "JSON output" }],
    run: cmdConflicts,
  },
  {
    name: "set-checkout",
    help: "record the checkout for a saved prompt",
    positionals: [
      { name: "id", kind: "int", nargs: "1" },
      { name: "path", kind: "string", nargs: "1" },
    ],
    options: [],
    run: cmdSetCheckout,
  },
  {
    name: "set-reply-language",
    help: "record the reply language of a saved prompt (metadata only)",
    positionals: [
      { name: "id", kind: "int", nargs: "1" },
      { name: "tag", kind: "string", nargs: "1", help: "language tag such as pt-BR, or 'none' to unset" },
    ],
    options: [],
    run: cmdSetReplyLanguage,
  },
  {
    name: "next",
    help: "ready work by priority, blockers, and ready tasks without prompts",
    positionals: [],
    options: [{ flag: "--json", dest: "json", kind: "bool", help: "JSON output" }],
    run: cmdNext,
  },
  {
    name: "projects",
    help: "projects with saved prompts, cached tasks or defaults",
    positionals: [],
    options: [{ flag: "--json", dest: "json", kind: "bool", help: "JSON output" }],
    run: cmdProjects,
  },
  {
    name: "defaults",
    help: "per-project defaults: defaults list | set <ref-or-project> | unset <ref-or-project>",
    description:
      "Per-project defaults kept in the database (not in tracked files). The key is a task reference or a project key " +
      "such as github:github.com/owner/repo, markdown:local/<path>, gh:owner/repo or md:<dir>. Order used by launch/start: " +
      "explicit option > saved prompt's checkout > project default > config.",
    positionals: [
      { name: "action", kind: "string", nargs: "1", help: "list, set or unset" },
      { name: "key", kind: "string", nargs: "?", help: "task reference or project key" },
    ],
    options: [
      { flag: "--checkout", dest: "checkout", kind: "string", metavar: "P", help: "set: checkout directory" },
      { flag: "--harness", dest: "harness", kind: "string", metavar: "H", help: "set: harness" },
      { flag: "--model", dest: "model", kind: "string", metavar: "ID", help: "set: model for the saved harness (applies only when that harness is launched)" },
      { flag: "--workspace", dest: "workspace", kind: "string", metavar: "W", help: "set: Herdr workspace id or unique label" },
      { flag: "--field", dest: "field", kind: "append", metavar: "FIELD", help: "unset: only this field (checkout, harness, model, workspace); repeatable" },
      { flag: "--json", dest: "json", kind: "bool", help: "list: JSON output" },
    ],
    run: cmdDefaults,
  },
  {
    name: "sync",
    help: "read task status from sources into the local cache (read-only on sources)",
    positionals: [{ name: "targets", kind: "string", nargs: "+", help: "task refs, Markdown task directories (or md:<dir>), or gh:owner/repo" }],
    options: [],
    run: cmdSync,
  },
  {
    name: "record",
    help: "manual path: record task facts for a tracker without an integration",
    positionals: [{ name: "ref", kind: "string", nargs: "1" }],
    options: [
      { flag: "--title", dest: "title", kind: "string", help: "task title" },
      { flag: "--status", dest: "status", kind: "string", help: "status (ready, To Do, blocked, done, ...)" },
      { flag: "--priority", dest: "priority", kind: "string", help: "priority (P0-P4, high, ...)" },
      { flag: "--depends-on", dest: "depends_on", kind: "append", help: "dependency (repeatable)" },
      { flag: "--brief", dest: "brief", kind: "string", help: "file with the task brief (scope, acceptance criteria) as supplied" },
      { flag: "--url", dest: "url", kind: "string", help: "task URL" },
      { flag: "--checkout", dest: "checkout", kind: "string", help: "checkout directory" },
    ],
    run: cmdRecord,
  },
  {
    name: "generate",
    help: "open a session that drafts prompts for review (never saves or delivers)",
    positionals: [{ name: "refs", kind: "string", nargs: "+" }],
    options: [
      { flag: "--cwd", dest: "cwd", kind: "string", help: "directory for the drafting session (default: a mapped checkout or the drafts dir)" },
      { flag: "--endpoint", dest: "endpoint", kind: "string", default: "local", help: "default endpoint to request in drafts" },
      ...herdrOpts(),
    ],
    run: cmdGenerate,
  },
  {
    name: "launch",
    help: "open a saved prompt in a fresh interactive Herdr session",
    positionals: [{ name: "id", kind: "int", nargs: "1" }],
    options: [{ flag: "--cwd", dest: "cwd", kind: "string", help: "checkout override (default: the prompt's, then project defaults, then config)" }, ...herdrOpts()],
    run: cmdLaunch,
  },
  {
    name: "start",
    help: "open a fresh delivery session for a task without a saved prompt",
    positionals: [{ name: "ref", kind: "string", nargs: "1" }],
    options: [
      { flag: "--cwd", dest: "cwd", kind: "string", help: "checkout to work in (default: project defaults, then config [checkouts]; never guessed)" },
      { flag: "--endpoint", dest: "endpoint", kind: "string", default: "local", help: `authorized endpoint: ${Object.keys(ENDPOINTS).join(", ")} (default local)` },
      { flag: "--tracker-updates", dest: "tracker_updates", kind: "bool", help: "authorize advancing tracker status for reached milestones" },
      { flag: "--brief", dest: "brief", kind: "string", help: "file with a supplied brief (for trackers the agent cannot read)" },
      { flag: "--title", dest: "title", kind: "string", help: "short title for the tab" },
      ...herdrOpts(),
    ],
    run: cmdStart,
  },
  {
    name: "exec",
    help: "run a saved prompt in THIS terminal without Herdr",
    positionals: [{ name: "id", kind: "int", nargs: "1" }],
    options: [
      { flag: "--harness", dest: "harness", kind: "string", help: "claude, opencode, grok or antigravity" },
      { flag: "--model", dest: "model", kind: "string", metavar: "ID", help: MODEL_HELP },
      { flag: "--cwd", dest: "cwd", kind: "string", help: "checkout override" },
      { flag: "--dry-run", dest: "dry_run", kind: "bool", help: "print cwd and argv instead of running" },
      REPLY_OPT,
    ],
    run: cmdExec,
  },
  {
    name: "history",
    help: "launch history",
    positionals: [],
    options: [
      { flag: "--prompt", dest: "prompt", kind: "int", help: "only launches of this prompt" },
      { flag: "--limit", dest: "limit", kind: "int", default: 20, help: "how many (default 20)" },
      { flag: "--json", dest: "json", kind: "bool", help: "JSON output" },
    ],
    run: cmdHistory,
  },
  {
    name: "verify-report",
    help: "evaluate a delivery evidence ledger (JSON)",
    positionals: [{ name: "file", kind: "string", nargs: "?" }],
    options: [{ flag: "--strict", dest: "strict", kind: "bool", help: "exit 3 unless every criterion is verified" }],
    run: cmdVerifyReport,
  },
  { name: "paths", help: "show toolkit, database, config and bootstrap paths", positionals: [], options: [], run: cmdPaths },
  {
    name: "tui",
    help: "open the interactive terminal UI (same database and operations as the CLI)",
    positionals: [],
    options: [{ flag: "--confirm-timeout", dest: "confirm_timeout", kind: "string", help: "seconds to wait for confirmed startup" }],
    run: async (args: Args, ctx: OpContext) => {
      const { runTui } = await import("../tui/main.ts");
      const timeout = args["confirm_timeout"] ? Number(args["confirm_timeout"]) : undefined;
      return await runTui({ ctx, confirmTimeout: timeout });
    },
  },
  {
    name: "web",
    help: "start the local web app (loopback only) and print its URL",
    positionals: [],
    options: [
      { flag: "--port", dest: "port", kind: "string", help: "port to listen on (default 4780; 0 picks a free one)" },
    ],
    run: async (args: Args, ctx: OpContext) => {
      const { startWebServer } = await import("../web/server.ts");
      const port = args["port"] !== undefined && args["port"] !== null ? Number(args["port"]) : 4780;
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new UsageError(`invalid --port ${String(args["port"])}`);
      }
      const server = await startWebServer({ port, db: ctx.db ?? null });
      process.stdout.write(`session-prompts web: ${server.url}\nPress Ctrl+C to stop.\n`);
      await new Promise<void>((resolve) => {
        const stop = () => {
          void server.close().then(resolve);
        };
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
      });
      return 0;
    },
  },
  {
    name: "doctor",
    help: "check local prerequisites (read-only)",
    positionals: [],
    options: [{ flag: "--json", dest: "json", kind: "bool", help: "JSON output" }],
    run: cmdDoctor,
  },
  {
    name: "update",
    help: "update the installed toolkit to the newest release",
    description:
      "Find the newest release (from the releases/latest redirect, no GitHub API), compare it with this version and, " +
      "when newer, download and run that release's installer (with --skills when the skills are linked). " +
      "Refused when running from a Git checkout.",
    positionals: [],
    options: [
      { flag: "--check", dest: "check", kind: "bool", help: "only report the running and newest versions" },
      { flag: "--version", dest: "version", kind: "string", metavar: "vX.Y.Z", help: "a specific release instead of the latest" },
      { flag: "--repo", dest: "repo", kind: "string", metavar: "owner/name", help: "release repository (default lucaswilliameufrasio/session-prompts)" },
    ],
    run: (args) => cmdUpdate(args),
  },
];

function mainHelp(): string {
  const lines = [
    `usage: ${PROG} [-h] [--version] [--db DB] <command> ...`,
    "",
    "Save, prioritize and launch task session prompts across repositories.",
    "",
    "commands:",
  ];
  for (const c of COMMANDS) {
    if (!c.hidden) {
      lines.push(`  ${c.name.padEnd(20)} ${c.help}`);
    }
  }
  lines.push(
    "",
    "options:",
    "  -h, --help           show this help message and exit",
    "  --version            show program's version number and exit",
    "  --db DB              SQLite database path (must be outside any Git work tree)",
    "",
    "Database: --db, else $SESSION_PROMPTS_DB, else $XDG_DATA_HOME/session-prompts/prompts.db.",
    `Run \`${PROG} <command> --help\` for a command's options.`,
  );
  return lines.join("\n");
}

function errorText(error: unknown): string[] {
  if (error instanceof ValidationFailed) {
    return error.errors.map((e) => e.message);
  }
  return [(error as Error).message];
}

export async function main(argv: string[]): Promise<number> {
  let db: string | null = null;
  let i = 0;
  for (; i < argv.length; i += 1) {
    const token = argv[i] as string;
    if (token === "-h" || token === "--help") {
      out(mainHelp());
      return 0;
    }
    if (token === "--version") {
      out(`session-prompts v${ops.version()}`);
      return 0;
    }
    if (token === "--db") {
      const value = argv[i + 1];
      if (value === undefined) {
        process.stderr.write(`${PROG}: error: argument --db: expected one argument\n`);
        return EXIT_USAGE;
      }
      db = value;
      i += 1;
      continue;
    }
    if (token.startsWith("--db=")) {
      db = token.slice(5);
      continue;
    }
    break;
  }
  const name = argv[i];
  if (name === undefined) {
    out(mainHelp());
    return EXIT_USAGE;
  }
  const command = COMMANDS.find((c) => c.name === name);
  if (command === undefined) {
    process.stderr.write(`${PROG}: error: argument <command>: invalid choice: '${name}' (run \`${PROG} --help\`)\n`);
    return EXIT_USAGE;
  }
  const spec: CommandSpec = { ...command, options: [...command.options, DB_OPT] };
  let args: ReturnType<typeof parseArgs>;
  try {
    args = parseArgs(spec, argv.slice(i + 1));
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`${commandHelp(PROG, spec).split("\n")[0]}\n${PROG} ${name}: error: ${error.message}\n`);
      return EXIT_USAGE;
    }
    throw error;
  }
  if (args.help) {
    out(commandHelp(PROG, spec));
    return 0;
  }
  const ctx: OpContext = { db: str(args, "db") ?? db };
  try {
    return await command.run(args, ctx);
  } catch (error) {
    if (error instanceof SpError || error instanceof ValidationFailed || error instanceof CliError) {
      for (const message of errorText(error)) {
        process.stderr.write(`${PROG}: error: ${message}\n`);
      }
      return EXIT_USAGE;
    }
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "EACCES") {
      process.stderr.write(`${PROG}: error: ${(error as Error).message}\n`);
      return EXIT_USAGE;
    }
    throw error;
  }
}

function invokedDirectly(): boolean {
  const script = process.argv[1];
  if (script === undefined) {
    return false;
  }
  try {
    return fs.realpathSync(script) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}
