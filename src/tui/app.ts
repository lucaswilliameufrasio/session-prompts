/**
 * Interactive terminal UI for session-prompts, drawn with vercel-labs `tui`.
 *
 * Every read and write goes through src/core/operations.ts, the same API the CLI and the web
 * app use: one database, one set of validation and launch rules. Lists are drawn by hand so
 * single-letter shortcuts never collide with typeahead; text entry uses tui's Input/Textarea.
 */
import { type AppOptions, type Frame, Input, type Key, matchesShortcut, type StyleInput, text, Textarea, truncate, widthOf, wrap } from "tui";

import * as ops from "../core/operations.ts";
import type { LaunchPlan, LaunchReport, NextItem, OpContext, PromptDetail, PromptSummary, ValidationError } from "../core/operations.ts";

type Tab = "prompts" | "ready" | "start" | "launches" | "settings";
const TABS: { id: Tab; key: string; label: string }[] = [
  { id: "prompts", key: "1", label: "Prompts" },
  { id: "ready", key: "2", label: "Ready" },
  { id: "start", key: "3", label: "Start" },
  { id: "launches", key: "4", label: "Launches" },
  { id: "settings", key: "5", label: "Settings" },
];
const HARNESSES = ["claude", "opencode", "grok", "antigravity"];
const STATUSES = ["active", "archived", "all"] as const;
const MIN_COLUMNS = 60;
const MIN_ROWS = 16;

interface Glyphs {
  ready: string; blocked: string; unknown: string; stale: string; conflict: string; archived: string;
  yes: string; maybe: string; no: string; none: string; cursor: string; step: string;
}
const UTF8: Glyphs = { ready: "●", blocked: "◆", unknown: "○", stale: "◌", conflict: "⇄", archived: "▫", yes: "✓", maybe: "?", no: "✕", none: "–", cursor: "▍", step: "▸" };
const ASCII: Glyphs = { ready: "*", blocked: "!", unknown: "o", stale: "~", conflict: "<>", archived: "-", yes: "+", maybe: "?", no: "x", none: ".", cursor: ">", step: ">" };

function utf8Locale(env: NodeJS.ProcessEnv): boolean {
  const value = env["LC_ALL"] || env["LC_CTYPE"] || env["LANG"] || "";
  return value === "" || /utf-?8/i.test(value);
}

/** A form field: a one-line Input, a multiline Textarea, or a choice changed with ←/→. */
interface Field {
  id: string;
  label: string;
  kind: "input" | "textarea" | "choice";
  value: string;
  choices?: { value: string; label: string }[];
  placeholder?: string;
}

interface Form {
  /** "rows": text fields show as text and become editable with Enter (no field owns the keys). */
  mode?: "rows";
  /** In rows mode, the field being edited, or -1. */
  editing?: number;
  title: string;
  fields: Field[];
  focus: number;
  dirty: boolean;
  submitHint: string;
  onSubmit: () => void;
}

type View =
  | { kind: "list" }
  | { kind: "detail"; id: number; scroll: number }
  | { kind: "versions"; id: number; cursor: number }
  | { kind: "form"; form: Form; back: View }
  | { kind: "review"; back: View; form: Form; plan: LaunchPlan | null; errors: ValidationError[]; mode: "launch" | "start" | "generate"; input: ops.LaunchPlanInput | ops.GeneratePlanInput; busy: boolean }
  | { kind: "result"; report: LaunchReport; plan: LaunchPlan; back: View }
  | { kind: "help"; back: View };

interface Confirm {
  question: string;
  action: () => void;
}

export interface TuiOptions {
  ctx?: OpContext;
  env?: NodeJS.ProcessEnv;
  onQuit?: (code: number) => void;
  /** Seconds to wait for confirmed startup (default from the core). */
  confirmTimeout?: number;
}

export function createTuiApp(options: TuiOptions = {}): AppOptions {
  const ctx = options.ctx ?? {};
  const env = options.env ?? process.env;
  const g = utf8Locale(env) && !env["SESSION_PROMPTS_ASCII"] ? UTF8 : ASCII;
  const onQuit = options.onQuit ?? ((code: number) => process.exit(code));

  let tab: Tab = "prompts";
  let view: View = { kind: "list" };
  let cursor: Record<Tab, number> = { prompts: 0, ready: 0, start: 0, launches: 0, settings: 0 };
  let query = "";
  let searching = false;
  let startEditing = false; // the Start tab's ref field takes keys only while this is true
  let project = ""; // "" = all projects
  let status: (typeof STATUSES)[number] = "active";
  let message: { text: string; error: boolean } | null = null;
  let confirm: Confirm | null = null;
  let redraw: () => void = () => {};
  let focusRequest: string | null = null;
  let startRef = "";
  let startMode: "start" | "generate" = "start";
  let planSerial = 0; // only the newest plan request may update the review

  // Cached reads, refreshed after every mutation.
  let prompts: PromptSummary[] = [];
  let projects: ops.ProjectSummary[] = [];
  let next: ops.NextReport | null = null;
  let launches: ops.LaunchRow[] = [];
  let loadError = "";
  let workspaces: { id: string; label: string; focused: boolean }[] = [];
  let workspacesError: string | null = null;
  let workspacesLoaded = false;

  function say(textValue: string, error = false): void {
    message = { text: textValue, error };
  }

  function errorText(error: unknown): string {
    if (error && typeof error === "object" && "message" in error) {
      return String((error as { message: unknown }).message);
    }
    return String(error);
  }

  function refresh(): void {
    try {
      prompts = ops.listPrompts({ query: query || undefined, project: project || undefined, status }, ctx);
      projects = ops.listProjects(ctx);
      next = ops.nextWork(ctx);
      launches = ops.listLaunches({ limit: 50 }, ctx);
      loadError = "";
    } catch (error) {
      loadError = errorText(error);
    }
  }

  function loadWorkspaces(): void {
    if (workspacesLoaded) {
      return;
    }
    workspacesLoaded = true;
    void ops.listWorkspaces().then((result) => {
      workspaces = result.workspaces.map((w) => ({ id: w.workspaceId, label: w.label, focused: w.focused }));
      workspacesError = result.error;
      redraw();
    });
  }

  refresh();

  // ---------------------------------------------------------------- drawing helpers

  function line(frame: Frame, x: number, y: number, value: string, style?: StyleInput, max?: number): number {
    const width = Math.max(0, (max ?? frame.rect.columns - x));
    if (width <= 0 || y < 0 || y >= frame.rect.rows) {
      return x;
    }
    return text(frame, x, y, truncate(value, width), style, frame.rect);
  }

  /** Draw a long message over as many lines as it needs (errors must never lose their reason). */
  function para(frame: Frame, x: number, y: number, value: string, style?: StyleInput): number {
    for (const piece of wrap(value, Math.max(10, frame.rect.columns - x - 1))) {
      line(frame, x, y++, piece, style);
    }
    return y;
  }

  function statusGlyph(frame: Frame, statusValue: string): [string, StyleInput | undefined] {
    switch (statusValue) {
      case "ready":
      case "open":
      case "todo":
        return [`${g.ready} ${statusValue}`, frame.theme.success];
      case "blocked":
        return [`${g.blocked} blocked`, frame.theme.heading];
      case "archived":
        return [`${g.archived} archived`, frame.theme.muted];
      case "active":
        return [`${g.ready} active`, frame.theme.success];
      default:
        return [`${g.unknown} ${statusValue || "unknown"}`, frame.theme.muted];
    }
  }

  function age(seconds: number | null): string {
    if (seconds === null) {
      return "never fetched";
    }
    if (seconds < 90) {
      return `${Math.trunc(seconds)}s`;
    }
    if (seconds < 5400) {
      return `${Math.round(seconds / 60)}m`;
    }
    if (seconds < 172800) {
      return `${Math.round(seconds / 3600)}h`;
    }
    return `${Math.round(seconds / 86400)}d`;
  }

  function when(epoch: number | null): string {
    if (!epoch) {
      return "-";
    }
    const d = new Date(epoch * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function drawHeader(frame: Frame): void {
    let x = line(frame, 1, 0, "session-prompts", frame.theme.heading);
    x += 2;
    for (const t of TABS) {
      const current = t.id === tab;
      const label = `${t.key} ${t.label}`;
      if (x + widthOf(label) + 2 > frame.rect.columns) {
        break;
      }
      x = line(frame, x, 0, current ? `${g.cursor}${label}` : ` ${label}`, current ? { bold: true, underline: true } : frame.theme.muted);
      x += 2;
    }
  }

  function drawFooter(frame: Frame, keys: string[]): void {
    const y = frame.rect.rows - 1;
    if (confirm !== null) {
      line(frame, 1, y - 1, `${confirm.question} y/N`, { bold: true });
    } else if (message !== null) {
      line(frame, 1, y - 1, message.error ? `${g.no} ${message.text}` : message.text, message.error ? frame.theme.destructive : frame.theme.success);
    }
    const narrow = frame.rect.columns < 80;
    const shown = narrow ? [...keys.slice(0, 2), ...keys.slice(-2)] : keys;
    let x = 1;
    for (const pair of shown) {
      const [k, ...rest] = pair.split(" ");
      if (x + widthOf(pair) + 2 > frame.rect.columns) {
        break;
      }
      x = line(frame, x, y, k ?? "", { bold: true });
      x = line(frame, x + 1, y, rest.join(" "), frame.theme.muted);
      x += 2;
    }
  }

  /** Draw rows with a cursor, scrolled to keep it in view. Returns nothing; rows are pre-rendered. */
  function drawRows(frame: Frame, top: number, bottom: number, rows: { cells: { text: string; style?: StyleInput }[] }[], current: number): void {
    const height = Math.max(0, bottom - top);
    const start = Math.max(0, Math.min(current - Math.floor(height / 2), rows.length - height));
    for (let i = 0; i < height && start + i < rows.length; i++) {
      const row = rows[start + i]!;
      const y = top + i;
      const selected = start + i === current;
      let x = line(frame, 0, y, selected ? g.cursor : " ", frame.theme.highlight);
      x += 1;
      for (const cell of row.cells) {
        if (x >= frame.rect.columns - 1) {
          break;
        }
        const style = selected ? mergeSelected(cell.style) : cell.style;
        x = line(frame, x, y, cell.text, style, frame.rect.columns - x - 1);
        x += 1;
      }
      if (selected) {
        frame.cursor = { x: 0, y };
      }
    }
  }

  function mergeSelected(style: StyleInput | undefined): StyleInput {
    if (style && typeof style === "object") {
      return { ...style, inverse: true };
    }
    return { inverse: true };
  }

  // ---------------------------------------------------------------- prompts tab

  function promptRows(frame: Frame) {
    const wide = frame.rect.columns >= 100;
    return prompts.map((p) => {
      const [glyph, style] = p.status === "archived" ? statusGlyph(frame, "archived") : p.in_conflict ? [`${g.conflict} conflict`, frame.theme.heading] : statusGlyph(frame, "active");
      const cells: { text: string; style?: StyleInput }[] = [
        { text: glyph.padEnd(10), style },
        { text: `#${p.id}`.padEnd(5) },
        { text: (p.title ?? "(untitled)").padEnd(wide ? 40 : 24).slice(0, wide ? 40 : 24) },
      ];
      if (wide) {
        cells.push({ text: p.task_key, style: frame.theme.muted });
      }
      return { cells };
    });
  }

  function currentPrompt(): PromptSummary | undefined {
    return prompts[cursor.prompts];
  }

  function drawPrompts(frame: Frame): void {
    const filters = `${searching ? "/" : query ? "/" : ""}${query}${searching ? "_" : ""}`;
    const scope = `project: ${project || "all"}  status: ${status}  ${prompts.length} prompts`;
    if (searching) {
      line(frame, 1, 2, "/", { bold: true });
      Input.Root(frame, { id: "search", value: query, placeholder: "search title, task or text", onValueChange: (v) => { query = v; cursor.prompts = 0; refresh(); }, onSubmit: () => { searching = false; redraw(); } }, (root) =>
        Input.Field(root, { x: 3, y: 2, columns: Math.max(10, frame.rect.columns - 4), rows: 1 }),
      );
      focusRequest ??= "search/field";
    } else {
      line(frame, 1, 2, filters ? `${filters}   ${scope}` : scope, frame.theme.muted);
    }
    if (loadError) {
      line(frame, 1, 4, `${g.no} ${loadError}`, frame.theme.destructive);
      return;
    }
    if (prompts.length === 0) {
      line(frame, 2, 4, query || project || status !== "active" ? "No prompts match. Esc clears the search; p and s change filters." : "No saved prompts yet. Press N to add one, or 3 to start a session directly.", frame.theme.muted);
      return;
    }
    const wideDetail = frame.rect.columns >= 120;
    const listWidth = wideDetail ? Math.floor(frame.rect.columns * 0.55) : frame.rect.columns;
    const rows = promptRows(frame);
    drawRows({ ...frame, rect: { ...frame.rect, columns: listWidth } } as Frame, 4, frame.rect.rows - 2, rows, cursor.prompts);
    if (wideDetail) {
      const p = currentPrompt();
      if (p) {
        drawPromptSummary(frame, listWidth + 2, 4, frame.rect.columns - listWidth - 3, p.id);
      }
    }
  }

  function drawPromptSummary(frame: Frame, x: number, y: number, width: number, id: number): void {
    let detail: PromptDetail;
    try {
      detail = ops.getPrompt(id, ctx);
    } catch (error) {
      line(frame, x, y, errorText(error), frame.theme.destructive, width);
      return;
    }
    const p = detail.prompt;
    const rows: [string, StyleInput | undefined][] = [
      [p.title ?? "(untitled)", frame.theme.heading],
      [p.task_key, frame.theme.code],
      [`checkout ${p.checkout ?? "UNRESOLVED"}`, undefined],
      [`reply in ${detail.replyLanguage.tag ?? "the person's language"} (${detail.replyLanguage.source})`, frame.theme.muted],
      [`${detail.versions} earlier version(s)   last launch ${when(p.launched_at)}`, frame.theme.muted],
      ["", undefined],
    ];
    for (const [value, style] of rows) {
      line(frame, x, y++, value, style, width);
    }
    for (const bodyLine of p.body.split("\n")) {
      for (const wrapped of wrap(bodyLine, Math.max(10, width))) {
        if (y >= frame.rect.rows - 2) {
          return;
        }
        line(frame, x, y++, wrapped, undefined, width);
      }
    }
  }

  // ---------------------------------------------------------------- detail and versions

  function drawDetail(frame: Frame, id: number, scroll: number): void {
    let detail: PromptDetail;
    try {
      detail = ops.getPrompt(id, ctx);
    } catch (error) {
      line(frame, 1, 2, errorText(error), frame.theme.destructive);
      return;
    }
    const p = detail.prompt;
    const [glyph, style] = statusGlyph(frame, p.status);
    let y = 2;
    line(frame, 1, y++, `#${p.id} ${p.title ?? "(untitled)"}`, frame.theme.heading);
    let x = line(frame, 1, y, glyph, style);
    line(frame, x + 2, y++, `${p.task_key}`, frame.theme.code);
    line(frame, 1, y++, `Checkout  ${p.checkout ?? "UNRESOLVED"}`);
    line(frame, 1, y++, `Endpoint  ${p.endpoint ?? "local (default)"}   Priority ${p.priority === null ? "-" : `P${p.priority}`}   Reply in ${detail.replyLanguage.tag ?? "the person's language"} (${detail.replyLanguage.source})`, frame.theme.muted);
    line(frame, 1, y++, `Saved ${when(p.created_at)}   Last launch ${when(p.launched_at)}   ${detail.versions} earlier version(s)`, frame.theme.muted);
    if (detail.conflicts.length > 0) {
      line(frame, 1, y++, `${g.conflict} Competing active prompts for this task: ${detail.conflicts.map((c) => `#${c}`).join(", ")}. Archive the one you do not keep.`, frame.theme.heading);
    }
    if (detail.batch?.note) {
      line(frame, 1, y++, `Batch note: ${detail.batch.note.split("\n")[0]}`, frame.theme.muted);
    }
    y++;
    const lines = p.body.split("\n").flatMap((l) => wrap(l, Math.max(10, frame.rect.columns - 4)));
    const room = frame.rect.rows - 3 - y;
    const start = Math.max(0, Math.min(scroll, lines.length - room));
    for (let i = 0; i < room && start + i < lines.length; i++) {
      line(frame, 2, y + i, lines[start + i]!);
    }
    if (lines.length > room) {
      line(frame, frame.rect.columns - 14, y - 1, `${start + 1}-${Math.min(lines.length, start + room)}/${lines.length}`, frame.theme.muted);
    }
  }

  function drawVersions(frame: Frame, id: number, current: number): void {
    let list: ops.VersionList;
    try {
      list = ops.listVersions(id, ctx);
    } catch (error) {
      line(frame, 1, 2, errorText(error), frame.theme.destructive);
      return;
    }
    line(frame, 1, 2, `Versions of #${id}  (current text is saved; restoring records a new version)`, frame.theme.heading);
    const items = [...list.versions].reverse();
    if (items.length === 0) {
      line(frame, 2, 4, "No earlier versions. Editing a prompt keeps the prior text here.", frame.theme.muted);
      return;
    }
    const half = Math.max(8, Math.floor((frame.rect.rows - 6) / 2));
    drawRows(frame, 4, 4 + half, items.map((v) => ({ cells: [{ text: `v${v.version}`.padEnd(5) }, { text: when(v.created_at).padEnd(17), style: frame.theme.muted }, { text: v.note ?? v.title ?? "" }] })), current);
    const chosen = items[current];
    if (chosen) {
      let y = 5 + half;
      line(frame, 1, y++, `v${chosen.version} · ${chosen.title ?? "(untitled)"}`, frame.theme.muted);
      for (const bodyLine of chosen.body.split("\n").flatMap((l) => wrap(l, Math.max(10, frame.rect.columns - 4)))) {
        if (y >= frame.rect.rows - 2) {
          break;
        }
        line(frame, 2, y++, bodyLine);
      }
    }
  }

  // ---------------------------------------------------------------- forms

  function drawForm(frame: Frame, form: Form, top = 2): number {
    line(frame, 1, top, form.title, frame.theme.heading);
    let y = top + 2;
    const labelWidth = Math.max(...form.fields.map((f) => widthOf(f.label))) + 2;
    form.fields.forEach((field, index) => {
      const focused = index === form.focus;
      line(frame, 1, y, field.label.padEnd(labelWidth), focused ? { inverse: true } : frame.theme.muted);
      const x = 2 + labelWidth;
      const width = Math.max(10, frame.rect.columns - x - 1);
      if (field.kind === "choice") {
        let cx = x;
        for (const choice of field.choices ?? []) {
          const selected = choice.value === field.value;
          const label = selected ? `‹${choice.label}›` : ` ${choice.label} `;
          if (cx + widthOf(label) >= frame.rect.columns) {
            break;
          }
          cx = line(frame, cx, y, label, selected ? { bold: true } : frame.theme.muted);
          cx += 1;
        }
        if (focused) {
          line(frame, cx + 1, y, "←/→ change", frame.theme.muted);
        }
        y += 1;
      } else if (field.kind === "input" && form.mode === "rows" && form.editing !== index) {
        line(frame, x, y, field.value || field.placeholder || "", field.value ? undefined : frame.theme.muted, width);
        if (focused) {
          line(frame, Math.min(frame.rect.columns - 9, x + widthOf(field.value || field.placeholder || "") + 2), y, "e edit", frame.theme.muted);
        }
        y += 1;
      } else if (field.kind === "input") {
        Input.Root(frame, { id: field.id, value: field.value, placeholder: field.placeholder, onValueChange: (v) => { field.value = v; form.dirty = true; }, onSubmit: () => {
          if (form.mode === "rows") {
            form.editing = -1;
            focusRequest = "";
            onChoiceChange(form);
          } else {
            form.onSubmit();
          }
        } }, (root) =>
          Input.Field(root, { x, y, columns: width, rows: 1 }),
        );
        y += 1;
      } else {
        const rows = Math.max(4, frame.rect.rows - y - 4);
        Textarea.Root(frame, { id: field.id, value: field.value, placeholder: field.placeholder, onValueChange: (v) => { field.value = v; form.dirty = true; } }, (root) =>
          Textarea.Field(root, { x, y, columns: width, rows }),
        );
        y += rows;
      }
      if (focused && field.kind !== "choice" && (form.mode !== "rows" || form.editing === index)) {
        focusRequest ??= `${field.id}/field`;
      }
    });
    return y;
  }

  function formKeys(form: Form, key: Key): boolean {
    const field = form.fields[form.focus];
    if (form.mode === "rows") {
      if ((form.editing ?? -1) >= 0) {
        if (matchesShortcut(key, "escape") || matchesShortcut(key, "enter")) {
          form.editing = -1;
          focusRequest = "";
          onChoiceChange(form);
          return true;
        }
        return false;
      }
      if (field?.kind === "input" && (key.text === "e" || matchesShortcut(key, "enter") && form.submitHint.startsWith("ctrl"))) {
        form.editing = form.focus;
        focusRequest = `${field.id}/field`;
        return true;
      }
    }
    if (matchesShortcut(key, "tab") || (matchesShortcut(key, "down") && field?.kind !== "textarea")) {
      moveFocus(form, 1);
      return true;
    }
    if (matchesShortcut(key, "shift+tab") || (matchesShortcut(key, "up") && field?.kind !== "textarea")) {
      moveFocus(form, -1);
      return true;
    }
    if (form.mode === "rows" && (matchesShortcut(key, "j") || matchesShortcut(key, "k"))) {
      moveFocus(form, matchesShortcut(key, "j") ? 1 : -1);
      return true;
    }
    if (field?.kind === "choice" && (matchesShortcut(key, "left") || matchesShortcut(key, "right"))) {
      const choices = field.choices ?? [];
      if (choices.length > 0) {
        const at = choices.findIndex((c) => c.value === field.value);
        const delta = matchesShortcut(key, "right") ? 1 : -1;
        const nextAt = at < 0 ? (delta > 0 ? 0 : choices.length - 1) : (at + delta + choices.length) % choices.length;
        field.value = choices[nextAt]!.value;
        form.dirty = true;
        onChoiceChange(form);
      }
      return true;
    }
    if (matchesShortcut(key, "ctrl+s") || (field?.kind === "choice" && matchesShortcut(key, "enter"))) {
      form.onSubmit();
      return true;
    }
    return false;
  }

  function moveFocus(form: Form, delta: number): void {
    form.focus = (form.focus + delta + form.fields.length) % form.fields.length;
    const field = form.fields[form.focus];
    if (form.mode === "rows") {
      form.editing = -1;
      focusRequest = "";
    } else if (field && field.kind !== "choice") {
      focusRequest = `${field.id}/field`;
    } else {
      focusRequest = "";
    }
  }

  function fieldValue(form: Form, id: string): string {
    return form.fields.find((f) => f.id === id)?.value.trim() ?? "";
  }

  function newPromptForm(back: View, taskRef = ""): View {
    const form: Form = {
      title: "New prompt · paste the reviewed text (ctrl+s saves, esc cancels)",
      submitHint: "ctrl+s save",
      focus: taskRef ? 3 : 0,
      dirty: false,
      fields: [
        { id: "new-task", label: "Task", kind: "input", value: taskRef, placeholder: "gh:owner/repo#12, md:/path/task.md, jira:host/KEY-1" },
        { id: "new-checkout", label: "Checkout", kind: "input", value: "", placeholder: "absolute path, or empty for the project default" },
        { id: "new-title", label: "Title", kind: "input", value: "", placeholder: "short title (optional)" },
        { id: "new-body", label: "Prompt", kind: "textarea", value: "", placeholder: "The reviewed prompt. Shift+Enter or Ctrl+J for a new line; paste keeps lines." },
      ],
      onSubmit: () => {
        const task = fieldValue(form, "new-task");
        const body = form.fields[3]!.value;
        if (!task || !body.trim()) {
          say("Task and prompt text are required.", true);
          return;
        }
        try {
          const result = ops.savePrompt({ taskRef: task, body, checkout: fieldValue(form, "new-checkout") || null, title: fieldValue(form, "new-title") || null }, ctx);
          const first = result.results[0];
          refresh();
          if (first) {
            const conflict = first.conflicts.length > 0 ? ` Competing active prompts: ${first.conflicts.map((c) => `#${c}`).join(", ")}.` : "";
            say(first.action === "added" ? `Saved prompt #${first.promptId}.${conflict}` : `${first.note} (#${first.promptId}).`);
            view = { kind: "detail", id: first.promptId, scroll: 0 };
          } else {
            view = back;
          }
        } catch (error) {
          say(errorText(error), true);
        }
      },
    };
    return { kind: "form", form, back };
  }

  function editPromptForm(id: number, back: View): View {
    const p = ops.getPrompt(id, ctx).prompt;
    const form: Form = {
      title: `Edit #${id} · the prior text is kept as a version (ctrl+s saves, esc cancels)`,
      submitHint: "ctrl+s save",
      focus: 2,
      dirty: false,
      fields: [
        { id: "edit-title", label: "Title", kind: "input", value: p.title ?? "" },
        { id: "edit-note", label: "Note", kind: "input", value: "", placeholder: "why it changed (optional)" },
        { id: "edit-body", label: "Prompt", kind: "textarea", value: p.body.replace(/\n$/, "") },
      ],
      onSubmit: () => {
        try {
          const result = ops.editPrompt(id, { body: form.fields[2]!.value, title: fieldValue(form, "edit-title") || null, note: fieldValue(form, "edit-note") || null }, ctx);
          refresh();
          say(result.changed ? `Saved #${id}; prior text kept as v${result.savedVersion}.` : "No change.");
          view = { kind: "detail", id, scroll: 0 };
        } catch (error) {
          say(errorText(error), true);
        }
      },
    };
    return { kind: "form", form, back };
  }

  function defaultsForm(projectKey: string, back: View): View {
    loadWorkspaces();
    const current = ops.getDefaults(projectKey, ctx);
    const form: Form = {
      mode: "rows",
      editing: -1,
      title: `Defaults for ${projectKey} · explicit choices still win (ctrl+s saves, esc cancels)`,
      submitHint: "ctrl+s save",
      focus: 0,
      dirty: false,
      fields: [
        { id: "def-checkout", label: "Checkout", kind: "input", value: current?.checkout ?? "", placeholder: "absolute path" },
        { id: "def-harness", label: "Harness", kind: "choice", value: current?.harness ?? "", choices: [{ value: "", label: "none" }, ...HARNESSES.map((h) => ({ value: h, label: h }))] },
        { id: "def-model", label: "Model", kind: "input", value: current?.model ?? "", placeholder: "model id for the harness above (not opencode); empty: the harness default" },
        { id: "def-workspace", label: "Workspace", kind: "input", value: current?.workspace ?? "", placeholder: "Herdr workspace id or unique label" },
      ],
      onSubmit: () => {
        const input = { checkout: fieldValue(form, "def-checkout") || null, harness: fieldValue(form, "def-harness") || null, model: fieldValue(form, "def-model") || null, workspace: fieldValue(form, "def-workspace") || null };
        void ops.setDefaults(projectKey, input, ctx).then(
          (result) => {
            refresh();
            say(result.warnings.length > 0 ? result.warnings.join(" ") : `Saved defaults for ${projectKey}.`, result.warnings.length > 0);
            view = back;
            redraw();
          },
          (error) => {
            say(errorText(error), true);
            redraw();
          },
        );
      },
    };
    return { kind: "form", form, back };
  }

  // ---------------------------------------------------------------- launch review and result

  function reviewForm(): Form {
    return {
      mode: "rows",
      editing: -1,
      title: "",
      submitHint: "↵ launch",
      focus: 0,
      dirty: false,
      fields: [
        { id: "rv-harness", label: "Harness", kind: "choice", value: "", choices: HARNESSES.map((h) => ({ value: h, label: h })) },
        { id: "rv-workspace", label: "Workspace", kind: "choice", value: "", choices: [] },
        { id: "rv-checkout", label: "Checkout", kind: "input", value: "", placeholder: "absolute path" },
        { id: "rv-reply", label: "Reply in", kind: "input", value: "", placeholder: "language tag, e.g. pt-BR (empty: the person's language)" },
        { id: "rv-model", label: "Model", kind: "input", value: "", placeholder: "model id (not opencode); empty: the saved or harness default" },
      ],
      onSubmit: () => submitLaunch(),
    };
  }

  function openReview(mode: "launch" | "start" | "generate", input: ops.LaunchPlanInput | ops.GeneratePlanInput, back: View): void {
    loadWorkspaces();
    const form = reviewForm();
    view = { kind: "review", back, form, plan: null, errors: [], mode, input, busy: true };
    replan();
  }

  /** Re-resolve the plan from the form's overrides; never launches. */
  function replan(): void {
    if (view.kind !== "review") {
      return;
    }
    const current = view;
    const form = current.form;
    const overrides = {
      harness: fieldValue(form, "rv-harness") || current.input.harness || null,
      model: fieldValue(form, "rv-model") || current.input.model || null,
      workspace: fieldValue(form, "rv-workspace") || current.input.workspace || null,
      replyLanguage: fieldValue(form, "rv-reply") || current.input.replyLanguage || null,
    };
    const checkout = fieldValue(form, "rv-checkout");
    current.busy = true;
    const serial = ++planSerial;
    const promise =
      current.mode === "generate"
        ? ops.resolveGeneratePlan({ ...(current.input as ops.GeneratePlanInput), ...overrides, cwd: checkout || (current.input as ops.GeneratePlanInput).cwd || null }, ctx)
        : ops.resolveLaunchPlan({ ...(current.input as ops.LaunchPlanInput), ...overrides, checkout: checkout || (current.input as ops.LaunchPlanInput).checkout || null }, ctx);
    void promise.then(
      (result) => {
        if (view !== current || serial !== planSerial) {
          return;
        }
        current.busy = false;
        if (result.ok) {
          current.plan = result.plan;
          current.errors = [];
          syncReviewFields(current.form, result.plan);
        } else {
          current.plan = null;
          current.errors = result.errors;
        }
        redraw();
      },
      (error) => {
        if (serial !== planSerial) {
          return;
        }
        current.busy = false;
        current.errors = [{ code: "invalid_input", message: errorText(error) } as ValidationError];
        redraw();
      },
    );
  }

  function syncReviewFields(form: Form, plan: LaunchPlan): void {
    const [harness, workspace, checkout, reply] = form.fields as [Field, Field, Field, Field];
    harness.value = plan.harness.name;
    if (plan.workspace) {
      workspace.value = plan.workspace.id;
    }
    if (!checkout.value) {
      checkout.value = plan.checkout;
    }
    if (!reply.value && plan.replyLanguage.tag) {
      reply.value = plan.replyLanguage.tag;
    }
  }

  function onChoiceChange(form: Form): void {
    if (view.kind === "review" && view.form === form) {
      replan();
    }
  }

  function submitLaunch(): void {
    if (view.kind !== "review") {
      return;
    }
    const current = view;
    if (current.busy) {
      say("Still resolving the plan…");
      return;
    }
    if (!current.plan || current.errors.length > 0) {
      say("Fix the problems above before launching.", true);
      return;
    }
    const plan = current.plan;
    current.busy = true;
    say("Launching… waiting for startup confirmation.");
    const done = (report: LaunchReport) => {
      refresh();
      // A pessoa pode trocar de tela (e editar outro formulário) enquanto a
      // confirmação está pendente: nesse caso, guarde o resultado sem
      // substituir a tela atual.
      if (view === current) {
        message = null;
        view = { kind: "result", report, plan, back: current.back };
      } else {
        say(`Launch #${report.launchId} finished: startup ${report.startup}. See Launches (4).`, report.startup !== "confirmed");
      }
      redraw();
    };
    const failed = (error: unknown) => {
      current.busy = false;
      say(errorText(error), true);
      redraw();
    };
    if (current.mode === "generate") {
      void ops.startGenerate(current.input as ops.GeneratePlanInput, { confirmTimeout: options.confirmTimeout }, ctx).then((result) => {
        if (result.ok) {
          done(result.report);
        } else {
          current.busy = false;
          current.errors = result.errors;
          redraw();
        }
      }, failed);
      return;
    }
    void ops.launch(plan, { confirmTimeout: options.confirmTimeout }, ctx).then(done, failed);
  }

  function drawReview(frame: Frame, v: Extract<View, { kind: "review" }>): void {
    const what = v.mode === "launch" ? `Review launch · prompt #${(v.input as ops.LaunchPlanInput).promptId}` : v.mode === "start" ? "Review direct start (no saved prompt)" : "Review prompt-generation session (drafts only)";
    line(frame, 1, 2, what, frame.theme.heading);
    if (v.plan) {
      line(frame, 1, 3, `Task  ${v.plan.taskKeys.join("  ")}`, frame.theme.code);
    }
    v.form.title = "";
    const wsField = v.form.fields[1]!;
    const listed = workspaces.map((w) => ({ value: w.id, label: `${w.label} (${w.id})${w.focused ? " focused" : ""}` }));
    const planned = v.plan?.workspace;
    if (planned && !listed.some((c) => c.value === planned.id)) {
      listed.unshift({ value: planned.id, label: `${planned.label} (${planned.id})` });
    }
    wsField.choices = listed;
    let y = drawForm(frame, v.form, 3) + 1;
    if (workspacesError) {
      y = para(frame, 1, y, `${g.maybe} Herdr is not available here: ${workspacesError}. Use the CLI fallback: session-prompts show <id> --command`, frame.theme.heading);
    }
    if (v.busy) {
      line(frame, 1, y++, "Resolving…", frame.theme.muted);
    }
    for (const error of v.errors) {
      y = para(frame, 1, y, `${g.no} ${error.field ? `${error.field}: ` : ""}${error.message}`, frame.theme.destructive);
    }
    if (v.plan && v.errors.length === 0) {
      const p = v.plan;
      line(frame, 1, y++, `Workspace ${p.workspace ? `${p.workspace.label} (${p.workspace.id})${p.workspace.focused ? "" : " · not the focused one"}` : "-"}   from ${p.workspaceSource}`, frame.theme.muted);
      line(frame, 1, y++, `Checkout from ${p.checkoutSource} · harness from ${p.harnessSource} · model ${p.model ?? "harness default"}${p.model ? ` from ${p.modelSource}` : ""} · reply in ${p.replyLanguage.tag ?? "the person's language"}`, frame.theme.muted);
      const argv = p.argv.map((a, i) => (i === p.argv.length - 1 ? `'<prompt: ${p.prompt.split("\n").length} lines>'` : a.includes(" ") ? `'${a}'` : a)).join(" ");
      y = para(frame, 1, y, `$ ${argv}`, frame.theme.code);
      y++;
      for (const promptLine of p.prompt.split("\n")) {
        if (y >= frame.rect.rows - 3) {
          break;
        }
        line(frame, 2, y++, promptLine, frame.theme.muted);
      }
    }
  }

  function drawResult(frame: Frame, v: Extract<View, { kind: "result" }>): void {
    const r = v.report;
    const head = r.startup === "confirmed" ? `${g.yes} Startup confirmed` : r.startup === "uncertain" ? `${g.maybe} Startup not confirmed` : r.startup === "failed" ? `${g.no} Startup failed` : `${g.none} Not started`;
    const headStyle = r.startup === "confirmed" ? frame.theme.success : r.startup === "uncertain" ? frame.theme.heading : frame.theme.destructive;
    line(frame, 1, 2, `${head}    launch #${r.launchId}`, headStyle);
    const steps: [boolean | null, string][] = [
      [r.tabCreated, `Tab created ${r.tabId ?? ""}`.trim()],
      [r.submitted, "Command submitted"],
      [r.startup === "confirmed" ? true : r.startup === "uncertain" ? null : r.startup === "failed" ? false : false, `Startup ${r.startup}`],
    ];
    const narrow = frame.rect.columns < 80;
    let x = 1;
    let y = 4;
    steps.forEach(([ok, label], i) => {
      const glyph = ok === true ? g.yes : ok === null ? g.maybe : g.no;
      const style = ok === true ? frame.theme.success : ok === null ? frame.theme.heading : frame.theme.destructive;
      const piece = `${glyph} ${label}`;
      if (narrow) {
        line(frame, 1, y++, piece, style);
      } else {
        x = line(frame, x, y, piece, style);
        if (i < steps.length - 1) {
          x = line(frame, x + 1, y, g.step, frame.theme.muted) + 1;
        }
      }
    });
    y = narrow ? y + 1 : y + 2;
    line(frame, 1, y++, `Workspace ${r.workspaceLabel} (${r.workspaceId})   Tab ${r.tabId ?? "-"}   Pane ${r.paneId ?? "-"}`);
    line(frame, 1, y++, `Checkout  ${r.checkout}`);
    line(frame, 1, y++, `Harness   ${r.harness}${r.model ? ` · model ${r.model}` : ""}`);
    if (r.detail) {
      y = para(frame, 1, y, r.detail, r.startup === "confirmed" ? frame.theme.muted : headStyle);
    }
    for (const note of r.notes) {
      y = para(frame, 1, y, note, frame.theme.muted);
    }
    if (r.startup !== "confirmed" && r.tabCreated) {
      y++;
      line(frame, 1, y++, "Inspect the existing tab. Do not launch again until you have closed it.", { bold: true });
      if (r.paneId) {
        line(frame, 3, y++, `$ herdr pane read ${r.paneId} --lines 40`, frame.theme.code);
        line(frame, 3, y++, `$ herdr pane process-info --pane ${r.paneId}`, frame.theme.code);
      }
    }
    line(frame, 1, y + 1, "Launch state does not change the task's tracker status.", frame.theme.muted);
  }

  // ---------------------------------------------------------------- ready, start, launches, settings

  function readyItems(): { section: string; item: NextItem | null }[] {
    if (!next) {
      return [];
    }
    const out: { section: string; item: NextItem | null }[] = [];
    const add = (section: string, items: NextItem[]) => {
      if (items.length === 0) {
        return;
      }
      out.push({ section, item: null });
      for (const item of items) {
        out.push({ section, item });
      }
    };
    add("Ready with prompts", next.readyWithPrompts);
    add("Ready without prompts", next.readyWithoutPrompts);
    add("Blocked", next.blocked);
    add("Unknown or stale status (not confirmed ready)", next.unknown);
    return out;
  }

  function drawReady(frame: Frame): void {
    const items = readyItems();
    if (next) {
      line(frame, 1, 2, `Snapshot age: newest ${age(next.newestAgeSeconds)}, oldest ${age(next.oldestAgeSeconds)}. Tracker data is a cached snapshot; run session-prompts sync to refresh.`, frame.theme.muted);
    }
    if (items.length === 0) {
      line(frame, 2, 4, "No cached tasks. Sync tasks with: session-prompts sync <task-or-project>", frame.theme.muted);
      return;
    }
    if (cursor.ready >= items.length) {
      cursor.ready = items.length - 1;
    }
    if (items[cursor.ready]?.item === null) {
      cursor.ready = Math.min(items.length - 1, cursor.ready + 1);
    }
    drawRows(frame, 4, frame.rect.rows - 2, items.map(({ section, item }) => {
      if (item === null) {
        return { cells: [{ text: section, style: frame.theme.heading }] };
      }
      const [glyph, style] = section === "Blocked" ? [`${g.blocked} blocked`, frame.theme.heading] : section.startsWith("Unknown") ? [`${g.unknown} ${item.status || "unknown"}`, frame.theme.muted] : statusGlyph(frame, "ready");
      const stale = item.ageSeconds !== null && item.ageSeconds > 86400 ? ` ${g.stale}${age(item.ageSeconds)}` : "";
      return {
        cells: [
          { text: `  ${glyph}`.padEnd(12), style },
          { text: (item.title ?? item.taskKey).slice(0, 40).padEnd(40) },
          { text: item.promptIds.length ? item.promptIds.map((i) => `#${i}`).join(",") : "no prompt", style: frame.theme.muted },
          { text: `${item.blockers.length ? `waits on ${item.blockers.join(", ")}` : ""}${stale}`, style: frame.theme.heading },
        ],
      };
    }), cursor.ready);
  }

  function drawStart(frame: Frame): void {
    line(frame, 1, 2, startMode === "start" ? "Start a delivery session now, without saving a prompt first." : "Start a prompt-generation session: it drafts prompts for review and saves nothing.", frame.theme.heading);
    line(frame, 1, 4, "Mode", frame.theme.muted);
    line(frame, 12, 4, startMode === "start" ? "‹start now›  generate drafts   (ctrl+g switches)" : " start now  ‹generate drafts›  (ctrl+g switches)");
    line(frame, 1, 5, "Task ref", frame.theme.muted);
    if (startEditing) {
      // Only drawn as a focusable field while editing: tui focuses any visible field on its own.
      Input.Root(frame, { id: "start-ref", value: startRef, placeholder: startMode === "start" ? "gh:owner/repo#12 or md:/path/task.md" : "one or more refs separated by spaces", onValueChange: (v) => (startRef = v), onSubmit: () => submitStart() }, (root) =>
        Input.Field(root, { x: 12, y: 5, columns: Math.max(10, frame.rect.columns - 13), rows: 1 }),
      );
    } else {
      const placeholder = startMode === "start" ? "gh:owner/repo#12 or md:/path/task.md" : "one or more refs separated by spaces";
      line(frame, 12, 5, startRef ? truncate(startRef, Math.max(10, frame.rect.columns - 13)) : placeholder, startRef ? undefined : frame.theme.muted);
    }
    if (startEditing) {
      focusRequest ??= "start-ref/field";
    }
    line(frame, 1, 7, startEditing ? "↵ reviews the exact task, checkout, harness and workspace before anything opens. Esc leaves the field." : "Type a task ref (↵ edits first when it starts with a digit or ?). 1-5 switch tabs, ctrl+c quits.", frame.theme.muted);
  }

  function submitStart(): void {
    const refs = startRef.trim().split(/\s+/).filter(Boolean);
    if (refs.length === 0) {
      say("Enter a task reference.", true);
      return;
    }
    startEditing = false;
    if (startMode === "start") {
      openReview("start", { taskRef: refs[0]! }, { kind: "list" });
    } else {
      openReview("generate", { taskRefs: refs }, { kind: "list" });
    }
  }

  function drawLaunches(frame: Frame): void {
    if (launches.length === 0) {
      line(frame, 2, 3, "No launches yet.", frame.theme.muted);
      return;
    }
    drawRows(frame, 3, frame.rect.rows - 2, launches.map((l) => {
      const ok = l.state === "confirmed";
      const glyph = ok ? g.yes : l.state === "uncertain" ? g.maybe : g.no;
      const style = ok ? frame.theme.success : l.state === "uncertain" ? frame.theme.heading : frame.theme.destructive;
      return {
        cells: [
          { text: `#${l.id}`.padEnd(5) },
          { text: `${glyph} ${l.state}`.padEnd(14), style },
          { text: when(l.created_at).padEnd(17), style: frame.theme.muted },
          { text: `${l.mode}`.padEnd(9) },
          { text: `${l.harness}${l.model ? ` ${l.model}` : ""}`.padEnd(12) },
          { text: `${l.workspace_label ?? "-"} (${l.workspace_id ?? "-"}) ${l.tab_id ?? ""}`.padEnd(24) },
          { text: l.task_keys, style: frame.theme.muted },
        ],
      };
    }), cursor.launches);
  }

  function drawSettings(frame: Frame): void {
    line(frame, 1, 2, "Per-project defaults (stored in the local database, outside your repositories). ↵ edits.", frame.theme.muted);
    if (projects.length === 0) {
      line(frame, 2, 4, "No projects yet: save a prompt or sync a task first.", frame.theme.muted);
      return;
    }
    drawRows(frame, 4, frame.rect.rows - 2, projects.map((p) => ({
      cells: [
        { text: p.projectKey.padEnd(44).slice(0, 44) },
        { text: `${p.activePrompts} active`.padEnd(10), style: frame.theme.muted },
        { text: p.defaults ? `checkout ${p.defaults.checkout ?? "-"} · harness ${p.defaults.harness ?? "-"}${p.defaults.model ? ` (${p.defaults.model})` : ""} · workspace ${p.defaults.workspace ?? "-"}` : "no defaults", style: p.defaults ? undefined : frame.theme.muted },
      ],
    })), cursor.settings);
  }

  function drawHelp(frame: Frame): void {
    const rows = [
      "Global      1-5 switch tabs (alt+1-5 also inside text fields)   ? help   q quit   r reload",
      "Lists       j/k or ↑/↓ move   g/G top/bottom   ↵ open",
      "Prompts     / search (↵ keeps, esc clears)   p project   s status (active/archived/all)",
      "            N new prompt   l review launch   a archive/restore (asks y/N)",
      "Detail      e edit (prior text kept)   v versions   l launch   a archive/restore   j/k scroll   esc back",
      "Versions    j/k choose   R restore chosen version (asks y/N)   esc back",
      "Forms       tab/shift+tab next field   ←/→ change a choice   ctrl+s save   esc cancel",
      "            Prompt text: shift+enter or ctrl+j new line; paste keeps lines",
      "Review      tab move   ←/→ harness/workspace   ↵ launch (only when no problems)   esc cancel",
      "Ready       ↵ open prompt or start a task without one   n start   N new prompt for the task",
      "Start       type refs (↵ edit, esc leaves the field), ↵ review   ctrl+g start now / generate drafts",
      "Settings    ↵ edit defaults   u unset all (asks y/N)",
      "",
      "Nothing opens a session until you press ↵ on a review with no problems.",
      "A failed or uncertain launch keeps its tab; inspect it instead of launching again.",
    ];
    line(frame, 1, 2, "Keys", frame.theme.heading);
    rows.forEach((r, i) => line(frame, 1, 4 + i, r));
  }

  // ---------------------------------------------------------------- keys

  function listMove(key: Key, length: number, which: Tab): boolean {
    let c = cursor[which];
    if (matchesShortcut(key, "j") || matchesShortcut(key, "down")) {
      c = Math.min(length - 1, c + 1);
    } else if (matchesShortcut(key, "k") || matchesShortcut(key, "up")) {
      c = Math.max(0, c - 1);
    } else if (matchesShortcut(key, "g") || matchesShortcut(key, "home")) {
      c = 0;
    } else if (matchesShortcut(key, "shift+g") || key.text === "G" || matchesShortcut(key, "end")) {
      c = Math.max(0, length - 1);
    } else if (matchesShortcut(key, "pagedown")) {
      c = Math.min(length - 1, c + 10);
    } else if (matchesShortcut(key, "pageup")) {
      c = Math.max(0, c - 10);
    } else {
      return false;
    }
    if (which === "ready") {
      const items = readyItems();
      const dir = c >= cursor.ready ? 1 : -1;
      while (items[c] && items[c]!.item === null && c + dir >= 0 && c + dir < items.length) {
        c += dir;
      }
    }
    cursor[which] = Math.max(0, c);
    return true;
  }

  function ask(question: string, action: () => void): void {
    confirm = { question, action };
  }

  function toggleArchive(id: number, isArchived: boolean): void {
    ask(isArchived ? `Restore #${id}?` : `Archive #${id}? (the tracker is not touched)`, () => {
      try {
        if (isArchived) {
          ops.unarchive([id], ctx);
        } else {
          ops.archive([id], ctx);
        }
        refresh();
        say(isArchived ? `Restored #${id}.` : `Archived #${id}.`);
      } catch (error) {
        say(errorText(error), true);
      }
    });
  }

  function cycleProject(): void {
    const keys = ["", ...projects.map((p) => p.projectKey)];
    project = keys[(keys.indexOf(project) + 1) % keys.length] ?? "";
    cursor.prompts = 0;
    refresh();
  }

  function goTab(id: Tab): void {
    tab = id;
    view = { kind: "list" };
    searching = false;
    startEditing = false;
    focusRequest = "";
    refresh();
  }

  function globalKeys(key: Key): boolean {
    for (const t of TABS) {
      if (key.text === t.key && !key.ctrl && !key.alt) {
        goTab(t.id);
        return true;
      }
    }
    if (key.text === "?") {
      view = { kind: "help", back: view };
      return true;
    }
    if (key.text === "q") {
      onQuit(0);
      return true;
    }
    if (key.text === "r") {
      refresh();
      say("Reloaded.");
      return true;
    }
    return false;
  }

  function keys(key: Key): boolean {
    if (confirm !== null) {
      const pending = confirm;
      confirm = null;
      if (key.text === "y" || key.text === "Y") {
        pending.action();
      } else {
        say("Cancelled.");
      }
      return true;
    }
    if (matchesShortcut(key, "ctrl+c")) {
      onQuit(0);
      return true;
    }
    message = null;
    const v = view;

    // Alt+1..5 switch tabs from anywhere, even while a text field has the focus.
    const altTab = key.alt && !key.ctrl ? TABS.find((t) => key.text === t.key || key.name === t.key) : undefined;
    if (altTab) {
      if ((v.kind === "form" && v.form.dirty) || (v.kind === "review" && (v.form.dirty || (v.form.editing ?? -1) >= 0))) {
        ask("Discard your changes?", () => goTab(altTab.id));
      } else {
        goTab(altTab.id);
      }
      return true;
    }

    if (v.kind === "help") {
      view = v.back;
      return true;
    }
    if (v.kind === "form" || v.kind === "review") {
      if ((v.form.editing ?? -1) >= 0 && formKeys(v.form, key)) {
        return true;
      }
      if (matchesShortcut(key, "escape")) {
        if (v.kind === "form" && v.form.dirty) {
          ask("Discard your changes?", () => (view = v.back));
        } else {
          view = v.back;
        }
        return true;
      }
      if (v.kind === "review" && matchesShortcut(key, "enter")) {
        const field = v.form.fields[v.form.focus];
        if (field?.kind === "input") {
          v.form.editing = v.form.focus; // Enter on a text row edits it; launching needs Enter on a choice row.
          focusRequest = `${field.id}/field`;
          return true;
        }
        submitLaunch();
        return true;
      }
      if (v.kind === "review" && matchesShortcut(key, "ctrl+s")) {
        submitLaunch();
        return true;
      }
      if (formKeys(v.form, key)) {
        return true;
      }
      return false;
    }
    if (v.kind === "result") {
      if (matchesShortcut(key, "escape") || matchesShortcut(key, "enter") || key.text === "h") {
        view = v.back;
        return true;
      }
      return globalKeys(key);
    }
    if (v.kind === "versions") {
      const count = ops.listVersions(v.id, ctx).versions.length;
      if (matchesShortcut(key, "escape") || key.text === "h") {
        view = { kind: "detail", id: v.id, scroll: 0 };
        return true;
      }
      if (matchesShortcut(key, "j") || matchesShortcut(key, "down")) {
        v.cursor = Math.min(count - 1, v.cursor + 1);
        return true;
      }
      if (matchesShortcut(key, "k") || matchesShortcut(key, "up")) {
        v.cursor = Math.max(0, v.cursor - 1);
        return true;
      }
      if (key.text === "R") {
        const versions = [...ops.listVersions(v.id, ctx).versions].reverse();
        const chosen = versions[v.cursor];
        if (chosen) {
          ask(`Restore v${chosen.version} of #${v.id}? The current text is kept as a new version.`, () => {
            try {
              ops.restoreVersion(v.id, chosen.version, {}, ctx);
              refresh();
              say(`Restored v${chosen.version}.`);
              view = { kind: "detail", id: v.id, scroll: 0 };
            } catch (error) {
              say(errorText(error), true);
            }
          });
        }
        return true;
      }
      return globalKeys(key);
    }
    if (v.kind === "detail") {
      if (matchesShortcut(key, "escape") || key.text === "h") {
        view = { kind: "list" };
        return true;
      }
      if (matchesShortcut(key, "j") || matchesShortcut(key, "down")) {
        v.scroll += 1;
        return true;
      }
      if (matchesShortcut(key, "k") || matchesShortcut(key, "up")) {
        v.scroll = Math.max(0, v.scroll - 1);
        return true;
      }
      if (key.text === "e") {
        view = editPromptForm(v.id, v);
        return true;
      }
      if (key.text === "v") {
        view = { kind: "versions", id: v.id, cursor: 0 };
        return true;
      }
      if (key.text === "l") {
        openReview("launch", { promptId: v.id }, v);
        return true;
      }
      if (key.text === "a") {
        const p = ops.getPrompt(v.id, ctx).prompt;
        toggleArchive(v.id, p.status === "archived");
        return true;
      }
      return globalKeys(key);
    }

    // list views
    if (tab === "prompts") {
      if (searching) {
        if (matchesShortcut(key, "escape")) {
          searching = false;
          query = "";
          refresh();
          return true;
        }
        if (matchesShortcut(key, "down") || matchesShortcut(key, "up")) {
          searching = false;
          return listMove(key, prompts.length, "prompts");
        }
        return false;
      }
      if (key.text === "/") {
        searching = true;
        focusRequest = "search/field";
        return true;
      }
      if (matchesShortcut(key, "escape") && query) {
        query = "";
        refresh();
        return true;
      }
      if (listMove(key, prompts.length, "prompts")) {
        return true;
      }
      const p = currentPrompt();
      if (matchesShortcut(key, "enter") && p) {
        view = { kind: "detail", id: p.id, scroll: 0 };
        return true;
      }
      if (key.text === "p") {
        cycleProject();
        return true;
      }
      if (key.text === "s") {
        status = STATUSES[(STATUSES.indexOf(status) + 1) % STATUSES.length]!;
        cursor.prompts = 0;
        refresh();
        return true;
      }
      if (key.text === "N") {
        view = newPromptForm({ kind: "list" });
        return true;
      }
      if (key.text === "l" && p) {
        openReview("launch", { promptId: p.id }, { kind: "list" });
        return true;
      }
      if (key.text === "a" && p) {
        toggleArchive(p.id, p.status === "archived");
        return true;
      }
      return globalKeys(key);
    }
    if (tab === "ready") {
      const items = readyItems();
      if (listMove(key, items.length, "ready")) {
        return true;
      }
      const item = items[cursor.ready]?.item;
      if (item && matchesShortcut(key, "enter")) {
        if (item.promptIds.length > 0) {
          view = { kind: "detail", id: item.promptIds[0]!, scroll: 0 };
        } else {
          openReview("start", { taskRef: item.taskKey }, { kind: "list" });
        }
        return true;
      }
      if (item && key.text === "n") {
        openReview("start", { taskRef: item.taskKey }, { kind: "list" });
        return true;
      }
      if (item && key.text === "N") {
        view = newPromptForm({ kind: "list" }, item.taskKey);
        return true;
      }
      return globalKeys(key);
    }
    if (tab === "start") {
      if (matchesShortcut(key, "ctrl+g")) {
        startMode = startMode === "start" ? "generate" : "start";
        return true;
      }
      if (startEditing) {
        // The ref field has the focus; only keys it does not use reach here.
        if (matchesShortcut(key, "escape")) {
          startEditing = false;
          focusRequest = "";
          return true;
        }
        return false;
      }
      if (matchesShortcut(key, "enter")) {
        startEditing = true;
        return true;
      }
      if (matchesShortcut(key, "escape")) {
        startRef = "";
        return true;
      }
      // A paste outside the field goes into it whole, as the field itself would take it.
      if (key.name === "paste" && key.text) {
        startRef += key.text.replace(/\r\n|\r|\n|\t/g, " ");
        startEditing = true;
        return true;
      }
      // Only digits (tabs) and ? (help) stay shortcuts here: letters such as q, r or i
      // can begin a bare ref (owner/repo#N, path/task.md), so they start typing instead.
      if (key.text !== undefined && (TABS.some((t) => t.key === key.text) || key.text === "?") && globalKeys(key)) {
        return true;
      }
      // Any other printable key starts typing a ref.
      if (key.text && [...key.text].length === 1 && !key.ctrl && !key.alt && key.text >= " ") {
        startRef += key.text;
        startEditing = true;
        return true;
      }
      return false;
    }
    if (tab === "launches") {
      if (listMove(key, launches.length, "launches")) {
        return true;
      }
      return globalKeys(key);
    }
    if (tab === "settings") {
      if (listMove(key, projects.length, "settings")) {
        return true;
      }
      const pr = projects[cursor.settings];
      if (pr && matchesShortcut(key, "enter")) {
        view = defaultsForm(pr.projectKey, { kind: "list" });
        return true;
      }
      if (pr && key.text === "u") {
        ask(`Unset all defaults for ${pr.projectKey}?`, () => {
          ops.unsetDefaults(pr.projectKey, null, ctx);
          refresh();
          say("Defaults removed.");
        });
        return true;
      }
      return globalKeys(key);
    }
    return globalKeys(key);
  }

  function footerKeys(): string[] {
    const v = view;
    if (v.kind === "form") {
      return ["tab next", "←/→ choice", `${v.form.submitHint.split(" ")[0]} ${v.form.submitHint.split(" ").slice(1).join(" ")}`, "esc cancel"];
    }
    if (v.kind === "review") {
      return (v.form.editing ?? -1) >= 0 ? ["↵ apply", "esc done"] : ["j/k move", "←/→ change", "e edit", "↵ launch", "esc cancel"];
    }
    if (v.kind === "result") {
      return ["esc back", "? help", "q quit"];
    }
    if (v.kind === "help") {
      return ["any key back"];
    }
    if (v.kind === "versions") {
      return ["j/k choose", "R restore", "esc back", "? help"];
    }
    if (v.kind === "detail") {
      return ["e edit", "v versions", "l launch", "a archive/restore", "j/k scroll", "esc back", "? help", "q quit"];
    }
    switch (tab) {
      case "prompts":
        return searching ? ["↵ keep search", "esc clear"] : ["j/k move", "↵ open", "l launch", "N new", "/ search", "p project", "s status", "a archive", "? help", "q quit"];
      case "ready":
        return ["j/k move", "↵ open/start", "n start", "N new prompt", "? help", "q quit"];
      case "start":
        return startEditing ? ["↵ review", "esc leave field", "alt+1-5 tabs", "ctrl+g mode"] : ["type ref", "↵ edit", "esc clear", "ctrl+g mode", "1-5 tabs", "? help", "ctrl+c quit"];
      case "launches":
        return ["j/k move", "? help", "q quit"];
      case "settings":
        return ["j/k move", "↵ edit", "u unset", "? help", "q quit"];
    }
  }

  return {
    view: (frame) => {
      redraw = frame.redraw;
      frame.cursor = null;
      if (frame.rect.columns < MIN_COLUMNS || frame.rect.rows < MIN_ROWS) {
        const lines = wrap(`Terminal too small (need ${MIN_COLUMNS}x${MIN_ROWS}, have ${frame.rect.columns}x${frame.rect.rows}). Resize, or use the CLI: session-prompts list`, Math.max(10, frame.rect.columns - 2));
        lines.forEach((l, i) => line(frame, 1, i, l));
        return;
      }
      drawHeader(frame);
      if ((view.kind === "form" || view.kind === "review") && frame.focused && view.form.mode !== "rows") {
        // Tab is handled by tui itself: follow the field it moved the focus to.
        const at = view.form.fields.findIndex((f) => `${f.id}/field` === frame.focused);
        if (at >= 0) {
          view.form.focus = at;
        }
      }
      const v = view;
      switch (v.kind) {
        case "detail":
          drawDetail(frame, v.id, v.scroll);
          break;
        case "versions":
          drawVersions(frame, v.id, v.cursor);
          break;
        case "form":
          drawForm(frame, v.form);
          break;
        case "review":
          drawReview(frame, v);
          break;
        case "result":
          drawResult(frame, v);
          break;
        case "help":
          drawHelp(frame);
          break;
        default:
          if (tab === "prompts") {
            drawPrompts(frame);
          } else if (tab === "ready") {
            drawReady(frame);
          } else if (tab === "start") {
            drawStart(frame);
          } else if (tab === "launches") {
            drawLaunches(frame);
          } else {
            drawSettings(frame);
          }
      }
      drawFooter(frame, footerKeys());
      if (confirm !== null) {
        // A pending y/N question takes every key, even when a text field has the focus.
        frame.traps.push((key) => keys(key));
      }
      if (focusRequest !== null) {
        const wanted = focusRequest;
        focusRequest = null;
        if (wanted === "") {
          frame.focused = "";
        } else if (frame.focusables.some((f) => f.id === wanted)) {
          frame.focused = wanted;
        }
      } else if (view.kind === "list" && !(tab === "prompts" && searching) && !(tab === "start" && startEditing)) {
        frame.focused = ""; // lists take keys directly
      } else if ((view.kind === "form" || view.kind === "review") && (view.form.fields[view.form.focus]?.kind === "choice" || (view.form.mode === "rows" && (view.form.editing ?? -1) < 0))) {
        frame.focused = "";
      }
    },
    keys: (key) => keys(key),
  };
}
