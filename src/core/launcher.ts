/**
 * Open a fresh interactive session in a Herdr tab, or run it in this terminal.
 *
 * Flow for Herdr launches:
 *   1. validate checkout and harness          (nothing created yet)
 *   2. resolve workspace by exact id / unique label (never the active one)
 *   3. create a tab with explicit --workspace and --cwd        -> "tab_created"
 *   4. submit one shell-independent command in the returned root pane -> "submitted"
 *      The command is `sh '<runner>'`: a mode-600 POSIX sh script in the launch
 *      directory that records its status, `cd`s to the checkout and `exec`s the
 *      harness with an exact argv (every argument single-quoted), so spaces,
 *      quotes, `$`, backticks and multiline prompts reach the harness unchanged
 *      whatever the pane's shell is. The runner deletes itself when it starts.
 *   5. confirm startup by observing the harness as the pane's foreground
 *      process and Herdr's agent detection                      -> "confirmed"
 *      otherwise "uncertain" or "failed". The existing tab is reported and no
 *      other tab is ever opened automatically.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { SpError } from "./errors.ts";
import type { Harness } from "./harness.ts";
import { harnessArgv } from "./harness.ts";
import type { Herdr, Workspace } from "./herdr.ts";
import type { Store } from "./store.ts";
import { expandUser, isDir, pyRepr, resolvePath, shSingleQuote } from "./util.ts";

export type StartupState = "confirmed" | "uncertain" | "failed" | "not_started";

export function validateCheckout(value: string | null | undefined): string {
  if (!value) {
    throw new SpError("checkout_missing", "no checkout: pass --cwd <checkout> (it is never guessed)", "checkout");
  }
  let candidate = expandUser(value);
  if (!path.isAbsolute(candidate)) {
    candidate = path.join(process.cwd(), candidate);
  }
  const resolved = resolvePath(candidate);
  if (!isDir(resolved)) {
    throw new SpError("checkout_invalid", `checkout does not exist or is not a directory: ${resolved}`, "checkout");
  }
  try {
    fs.accessSync(resolved, fs.constants.R_OK | fs.constants.X_OK);
  } catch {
    throw new SpError("checkout_invalid", `checkout is not accessible: ${resolved}`, "checkout");
  }
  return resolved;
}

export function tabTitle(text: string, limit = 48): string {
  const clean = text.split(/\s+/u).filter((w) => w).join(" ");
  const chars = Array.from(clean);
  return chars.length <= limit ? clean : chars.slice(0, limit - 1).join("") + "…";
}

/** The three-state result of a Herdr launch. JSON-serialisable. */
export interface LaunchReport {
  launchId: number;
  workspaceId: string;
  workspaceLabel: string;
  checkout: string;
  harness: string;
  /** The model passed to the harness, or null when the harness picked its own. */
  model: string | null;
  tabId: string | null;
  paneId: string | null;
  tabCreated: boolean;
  submitted: boolean;
  startup: StartupState;
  detail: string;
  notes: string[];
  exitCode: number;
}

export function exitCodeFor(startup: StartupState): number {
  if (startup === "confirmed") {
    return 0;
  }
  if (startup === "uncertain") {
    return 4;
  }
  return 5;
}

export function renderLaunchReport(r: LaunchReport): string {
  const lines = [
    `Launch #${r.launchId}`,
    `  Workspace:  ${r.workspaceLabel} (${r.workspaceId})`,
    `  Tab:        ${r.tabId || "-"}`,
    `  Pane:       ${r.paneId || "-"}`,
    `  Checkout:   ${r.checkout}`,
    `  Harness:    ${r.harness}`,
    `  Model:      ${r.model ?? "harness default"}`,
    `  Tab created:       ${r.tabCreated ? "yes" : "no"}`,
    `  Command submitted: ${r.submitted ? "yes" : "no"}`,
    `  Startup:           ${r.startup}` + (r.detail ? ` - ${r.detail}` : ""),
  ];
  if (r.tabCreated && r.startup !== "confirmed") {
    lines.push(
      `  The tab ${r.tabId} was left open and no other tab was created.`,
      `  Inspect: herdr pane read ${r.paneId} --lines 40`,
      `  Close if unwanted: herdr tab close ${r.tabId}`,
    );
  }
  for (const note of r.notes) {
    lines.push(`  Note: ${note}`);
  }
  return lines.join("\n");
}

/** A path for the pane command; refused when the pane shell could read it differently. */
function paneWord(value: string): string {
  if (value.includes("\\") || value.includes("\n")) {
    throw new SpError(
      "launch_error",
      `path ${pyRepr(value)} contains characters that cannot be passed portably to the pane shell; ` +
        "set SESSION_PROMPTS_DB to a simpler path",
    );
  }
  return shSingleQuote(value);
}

/** The POSIX sh runner that records its status and execs the harness with an exact argv. */
export function runnerScript(argv: string[], cwd: string, statusFile: string): string {
  const q = shSingleQuote;
  const bin = q(argv[0] as string);
  return [
    "#!/bin/sh",
    "# session-prompts launch runner (generated; removes itself when it starts)",
    `status_file=${q(statusFile)}`,
    "status() {",
    "  printf '%s\\n%s\\n' \"$1\" \"$2\" > \"$status_file\"",
    "}",
    'rm -f -- "$0"',
    `if ! cd -- ${q(cwd)}; then`,
    `  status failed ${q(`cannot enter checkout ${cwd}`)}`,
    `  echo ${q(`session-prompts: cannot enter checkout ${cwd}`)} >&2`,
    "  exit 3",
    "fi",
    `if [ ! -x ${bin} ]; then`,
    `  status failed ${q(`harness binary not executable: ${argv[0]}`)}`,
    `  echo ${q(`session-prompts: harness binary not executable: ${argv[0]}`)} >&2`,
    "  exit 127",
    "fi",
    "status exec ''",
    "exec " + argv.map(q).join(" "),
    "",
  ].join("\n");
}

export function writeRunner(store: Store, launchId: number, argv: string[], cwd: string): { script: string; status: string } {
  const dir = store.launchDir;
  const script = path.join(dir, `launch-${launchId}.sh`);
  const status = path.join(dir, `launch-${launchId}.status`);
  fs.rmSync(status, { force: true });
  const fd = fs.openSync(script, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC, 0o600);
  try {
    fs.fchmodSync(fd, 0o600);
    fs.writeFileSync(fd, runnerScript(argv, cwd, status), "utf8");
  } finally {
    fs.closeSync(fd);
  }
  return { script, status };
}

export function paneCommand(script: string): string {
  return `sh ${paneWord(script)}`;
}

function readStatus(file: string): { state?: string; detail?: string } {
  try {
    const [state, ...rest] = fs.readFileSync(file, "utf8").split("\n");
    return { state: state ?? "", detail: rest.join("\n").replace(/\n+$/u, "") };
  } catch {
    return {};
  }
}

/** The foreground argv that belongs to the harness, if any. */
function harnessForeground(argvs: string[][], harness: Harness): string[] | null {
  const names = new Set([path.basename(harness.binary), harness.name, harness.agentName]);
  for (const argv of argvs) {
    for (const part of argv.slice(0, 3)) {
      if (names.has(path.basename(part))) {
        return argv;
      }
    }
  }
  return null;
}

function realpathOr(value: string): string {
  try {
    return fs.realpathSync(value);
  } catch {
    return path.resolve(value);
  }
}

/** Prove the tab/pane landed in the resolved workspace and checkout. Return a failure or null. */
export async function verifyDestination(
  herdr: Herdr,
  tabId: string,
  paneId: string,
  workspaceId: string,
  cwd: string,
): Promise<string | null> {
  let tab: Record<string, unknown>;
  let pane: Record<string, unknown>;
  try {
    tab = await herdr.tab(tabId);
    pane = await herdr.pane(paneId);
  } catch (error) {
    return `destination check failed: ${(error as Error).message}`;
  }
  const reprOf = (v: unknown): string => (typeof v === "string" ? pyRepr(v) : v === undefined || v === null ? "None" : String(v));
  if (tab["workspace_id"] !== workspaceId) {
    return `tab ${tabId} is in workspace ${reprOf(tab["workspace_id"])}, expected ${pyRepr(workspaceId)}`;
  }
  if (pane["workspace_id"] !== workspaceId) {
    return `pane ${paneId} is in workspace ${reprOf(pane["workspace_id"])}, expected ${pyRepr(workspaceId)}`;
  }
  const paneCwd = pane["cwd"];
  if (paneCwd === undefined || paneCwd === null || realpathOr(String(paneCwd)) !== realpathOr(cwd)) {
    return `pane ${paneId} cwd is ${reprOf(paneCwd)}, expected checkout ${pyRepr(cwd)}`;
  }
  return null;
}

/**
 * Startup is confirmed only when all of these hold at once:
 *
 * * `herdr pane process-info --pane` shows the harness as foreground process
 *   and its argv contains the prompt as one argument, identical to the source;
 * * `herdr pane get` reports agent == harness and agent_status != unknown.
 */
export async function confirmStartup(
  herdr: Herdr,
  paneId: string,
  statusFile: string,
  harness: Harness,
  promptArg: string,
  timeoutSeconds: number,
): Promise<[StartupState, string]> {
  const deadline = performance.now() + timeoutSeconds * 1000;
  let seenHarness = false;
  let last = "the launch command was not observed running";
  while (performance.now() < deadline) {
    const status = readStatus(statusFile);
    if (status.state === "failed") {
      return ["failed", status.detail || "runner reported failure"];
    }
    let argv: string[] | null;
    let pane: Record<string, unknown>;
    try {
      argv = harnessForeground(await herdr.foregroundArgvs(paneId), harness);
      pane = await herdr.pane(paneId);
    } catch (error) {
      return ["uncertain", `could not inspect pane: ${(error as Error).message}`];
    }
    if (argv !== null) {
      seenHarness = true;
      if (!argv.includes(promptArg)) {
        return ["failed", `${harness.name} is running but its argv does not contain the exact prompt`];
      }
      const agent = String(pane["agent"] || "");
      const agentStatus = String(pane["agent_status"] || "unknown");
      if (agent === harness.agentName && agentStatus !== "unknown") {
        return ["confirmed", `${harness.name} foreground with exact prompt argv; agent_status=${agentStatus}`];
      }
      last = `${harness.name} is foreground with exact prompt argv, but Herdr agent detection is ${agent || "none"}/${agentStatus}`;
    } else if (seenHarness && status.state === "exec") {
      return ["failed", `${harness.name} exited during startup`];
    } else if (status.state === "exec") {
      last = `${harness.name} was exec'd but not observed as the pane's foreground process`;
    }
    await sleep(500);
  }
  return ["uncertain", `${last} (after ${Math.round(timeoutSeconds)}s)`];
}

export interface HerdrLaunchOptions {
  store: Store;
  herdr: Herdr;
  harness: Harness;
  model?: string | null;
  workspace: Workspace;
  checkout: string;
  title: string;
  prompt: string;
  mode: string;
  promptId?: number | null;
  taskKeys?: string[];
  confirmTimeout?: number;
  focus?: boolean;
}

export async function launchInHerdr(options: HerdrLaunchOptions): Promise<LaunchReport> {
  const { store, herdr, harness, workspace: space } = options;
  const cwd = validateCheckout(options.checkout);
  const model = options.model ?? null;
  const argv = harnessArgv(harness, options.prompt, cwd, options.title, model);
  const launchId = store.createLaunch({
    mode: options.mode,
    prompt_id: options.promptId ?? null,
    task_keys: options.taskKeys ?? [],
    harness: harness.name,
    model,
    workspace_id: space.workspaceId,
    workspace_label: space.label,
    checkout: cwd,
    state: "pending",
    prompt_text: options.prompt,
  });
  const result: LaunchReport = {
    launchId,
    workspaceId: space.workspaceId,
    workspaceLabel: space.label,
    checkout: cwd,
    harness: harness.name,
    model,
    tabId: null,
    paneId: null,
    tabCreated: false,
    submitted: false,
    startup: "not_started",
    detail: "",
    notes: [],
    exitCode: 5,
  };
  const finish = (startup: StartupState, detail: string): LaunchReport => {
    result.startup = startup;
    result.detail = detail;
    result.exitCode = exitCodeFor(startup);
    return result;
  };
  if (space.focused === false) {
    result.notes.push("target workspace is not the active one; routed by explicit id");
  }
  const { script, status: statusFile } = writeRunner(store, launchId, argv, cwd);
  let command: string;
  try {
    command = paneCommand(script);
  } catch (error) {
    fs.rmSync(script, { force: true });
    store.updateLaunch(launchId, { state: "failed", detail: (error as Error).message });
    throw error;
  }

  let tab;
  try {
    tab = await herdr.createTab(space.workspaceId, cwd, tabTitle(options.title), options.focus ?? false);
  } catch (error) {
    const detail = `tab creation failed: ${(error as Error).message}`;
    store.updateLaunch(launchId, { state: "failed", detail });
    fs.rmSync(script, { force: true });
    return finish("failed", detail);
  }
  result.tabId = tab.tabId;
  result.paneId = tab.paneId;
  result.tabCreated = true;
  store.updateLaunch(launchId, { state: "tab_created", tab_id: tab.tabId, pane_id: tab.paneId });

  const problem = await verifyDestination(herdr, tab.tabId, tab.paneId, space.workspaceId, cwd);
  if (problem) {
    store.updateLaunch(launchId, { state: "failed", detail: problem });
    fs.rmSync(script, { force: true });
    return finish("failed", problem);
  }

  try {
    await herdr.runInPane(tab.paneId, command);
  } catch (error) {
    const detail = `command submission failed: ${(error as Error).message}`;
    store.updateLaunch(launchId, { state: "failed", detail });
    return finish("failed", detail);
  }
  result.submitted = true;
  store.updateLaunch(launchId, { state: "submitted" });

  const [state, detail] = await confirmStartup(
    herdr, tab.paneId, statusFile, harness, argv[argv.length - 1] as string, options.confirmTimeout ?? 20,
  );
  store.updateLaunch(launchId, { state, detail });
  if (state === "confirmed" && options.promptId !== undefined && options.promptId !== null) {
    store.markLaunched(options.promptId);
  }
  fs.rmSync(statusFile, { force: true });
  return finish(state, detail);
}

/** Run the harness in the current terminal (no Herdr); returns its exit code. */
export function execHere(options: {
  store: Store;
  harness: Harness;
  model?: string | null;
  checkout: string;
  title: string;
  prompt: string;
  promptId: number | null;
  taskKeys: string[];
}): number {
  const cwd = validateCheckout(options.checkout);
  const model = options.model ?? null;
  const argv = harnessArgv(options.harness, options.prompt, cwd, options.title, model);
  options.store.createLaunch({
    mode: "exec",
    prompt_id: options.promptId,
    task_keys: options.taskKeys,
    harness: options.harness.name,
    model,
    checkout: cwd,
    state: "exec",
    prompt_text: options.prompt,
  });
  // The harness owns the terminal: Ctrl-C / Ctrl-\ go to it, and must not kill this
  // process and leave the harness orphaned on the terminal.
  const ignore = (): void => {};
  process.on("SIGINT", ignore);
  process.on("SIGQUIT", ignore);
  let proc;
  try {
    proc = spawnSync(argv[0] as string, argv.slice(1), { cwd, stdio: "inherit" });
  } finally {
    process.off("SIGINT", ignore);
    process.off("SIGQUIT", ignore);
  }
  if (proc.error) {
    throw new SpError("launch_error", `exec failed: ${proc.error.message}`);
  }
  if (proc.signal) {
    return 128 + (({ SIGINT: 2, SIGTERM: 15, SIGKILL: 9, SIGHUP: 1, SIGQUIT: 3 } as Record<string, number>)[proc.signal] ?? 1);
  }
  return proc.status ?? 1;
}
