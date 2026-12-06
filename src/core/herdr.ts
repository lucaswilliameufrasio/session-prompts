/** Thin wrapper over the documented Herdr CLI (`herdr workspace|tab|pane ...`). */

import { execFile } from "node:child_process";

import { SpError } from "./errors.ts";
import { pyRepr, pyStrip } from "./util.ts";

export interface Workspace {
  workspaceId: string;
  label: string;
  focused: boolean;
}

export interface Tab {
  tabId: string;
  paneId: string;
}

type Json = Record<string, unknown>;

export function herdrBinary(): string {
  return process.env["SESSION_PROMPTS_HERDR"] || "herdr";
}

export class Herdr {
  readonly binary: string;

  constructor(binary?: string) {
    this.binary = binary || herdrBinary();
  }

  private call(args: string[], timeoutMs = 30_000): Promise<Json> {
    const what = args.slice(0, 2).join(" ");
    return new Promise((resolve, reject) => {
      execFile(this.binary, args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "ENOENT") {
            reject(new SpError("herdr_unavailable", `herdr not found (${this.binary}); is Herdr installed and on PATH?`));
            return;
          }
          if ((error as { killed?: boolean }).killed) {
            reject(new SpError("herdr_error", `herdr ${what} timed out`));
            return;
          }
          if (typeof code === "string") {
            reject(new SpError("herdr_unavailable", `herdr ${what} failed: ${error.message}`));
            return;
          }
          const message = pyStrip(stderr || stdout || "");
          reject(new SpError("herdr_error", `herdr ${what} failed: ${message}`));
          return;
        }
        const text = pyStrip(stdout);
        if (!text) {
          resolve({});
          return;
        }
        let data: unknown;
        try {
          data = JSON.parse(text);
        } catch {
          resolve({ raw: text });
          return;
        }
        if (data && typeof data === "object" && !Array.isArray(data)) {
          const obj = data as Json;
          if ("error" in obj && obj["error"]) {
            reject(new SpError("herdr_error", `herdr ${what} error: ${typeof obj["error"] === "string" ? obj["error"] : JSON.stringify(obj["error"])}`));
            return;
          }
          const result = "result" in obj ? obj["result"] : obj;
          resolve((result ?? {}) as Json);
          return;
        }
        resolve({ value: data });
      });
    });
  }

  async workspaces(): Promise<Workspace[]> {
    const result = await this.call(["workspace", "list"]);
    const spaces = (result["workspaces"] ?? []) as Json[];
    return spaces.map((w) => ({
      workspaceId: String(w["workspace_id"]),
      label: String(w["label"] ?? ""),
      focused: Boolean(w["focused"]),
    }));
  }

  /** Exact workspace id, else unique exact label. Never the active workspace. */
  async resolveWorkspace(selector: string): Promise<Workspace> {
    return resolveWorkspaceIn(await this.workspaces(), selector);
  }

  async createTab(workspaceId: string, cwd: string, label: string, focus = false): Promise<Tab> {
    const result = await this.call([
      "tab", "create", "--workspace", workspaceId, "--cwd", cwd, "--label", label, focus ? "--focus" : "--no-focus",
    ]);
    const pane = (result["root_pane"] ?? {}) as Json;
    const tab = (result["tab"] ?? {}) as Json;
    const tabId = pane["tab_id"] || tab["tab_id"];
    const paneId = pane["pane_id"];
    if (!tabId || !paneId) {
      throw new SpError("herdr_error", `unexpected \`herdr tab create\` output: ${JSON.stringify(result).slice(0, 300)}`);
    }
    // Destination (workspace, cwd) is proven separately with `tab get` / `pane get`,
    // after the tab is recorded as created, so a misrouted tab is still reported.
    return { tabId: String(tabId), paneId: String(paneId) };
  }

  async runInPane(paneId: string, command: string): Promise<void> {
    await this.call(["pane", "run", paneId, command]);
  }

  async pane(paneId: string): Promise<Json> {
    return ((await this.call(["pane", "get", paneId]))["pane"] ?? {}) as Json;
  }

  async tab(tabId: string): Promise<Json> {
    return ((await this.call(["tab", "get", tabId]))["tab"] ?? {}) as Json;
  }

  async foregroundArgvs(paneId: string): Promise<string[][]> {
    // Note: `process-info <pane_id>` without --pane fails ("unknown option").
    const info = ((await this.call(["pane", "process-info", "--pane", paneId]))["process_info"] ?? {}) as Json;
    const procs = (info["foreground_processes"] ?? []) as Json[];
    return procs.map((p) => ((p["argv"] ?? []) as unknown[]).map(String));
  }
}

export function resolveWorkspaceIn(spaces: Workspace[], selector: string): Workspace {
  if (!selector) {
    throw new SpError("workspace_required", "a --workspace id or label is required", "workspace");
  }
  for (const space of spaces) {
    if (space.workspaceId === selector) {
      return space;
    }
  }
  const matches = spaces.filter((space) => space.label === selector);
  if (matches.length === 1) {
    return matches[0] as Workspace;
  }
  const known = spaces.map((s) => `${s.label} (${s.workspaceId})`).join(", ") || "none";
  if (matches.length === 0) {
    throw new SpError("workspace_not_found", `no Herdr workspace with id or label ${pyRepr(selector)}. Known: ${known}`, "workspace");
  }
  const ids = matches.map((s) => s.workspaceId).join(", ");
  throw new SpError(
    "workspace_ambiguous",
    `workspace label ${pyRepr(selector)} is ambiguous (ids: ${ids}); pass the workspace id instead`,
    "workspace",
  );
}
