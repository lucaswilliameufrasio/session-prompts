// One shortcut registry: the catalogue below drives the help overlay and the command
// palette, and the single window keydown listener (installed by the root layout)
// dispatches to whatever screen has bound a handler. Nothing else binds keys.

export type Scope = "global" | "lists" | "detail" | "editor" | "forms"

export interface ShortcutDef {
  id: string
  /** Key combos: "mod+k", "?", "g p" (sequence), "j", "arrowdown", "mod+enter", "escape". */
  combos: string[]
  scope: Scope
  label: string
  /** Also fires while typing in a text field. */
  inInput?: boolean
  /** Shown in the palette (actions). */
  palette?: boolean
}

export const SHORTCUTS: ShortcutDef[] = [
  { id: "palette", combos: ["mod+k"], scope: "global", label: "Command palette", inInput: true },
  { id: "help", combos: ["?"], scope: "global", label: "Keyboard shortcuts", palette: true },
  { id: "go-prompts", combos: ["g p"], scope: "global", label: "Go to Prompts", palette: true },
  { id: "go-ready", combos: ["g r"], scope: "global", label: "Go to Ready work", palette: true },
  { id: "go-start", combos: ["g s"], scope: "global", label: "Go to Start now", palette: true },
  { id: "go-launches", combos: ["g l"], scope: "global", label: "Go to Launches", palette: true },
  { id: "go-settings", combos: ["g ,"], scope: "global", label: "Go to Settings", palette: true },
  { id: "go-new", combos: ["g n"], scope: "global", label: "New prompt", palette: true },
  { id: "go-generate", combos: ["g d"], scope: "global", label: "Generate drafts", palette: true },
  { id: "project", combos: ["p"], scope: "global", label: "Switch project", palette: true },
  { id: "start", combos: ["n"], scope: "global", label: "Start now (selected task in Ready work)", palette: true },
  { id: "search", combos: ["/"], scope: "lists", label: "Focus search" },
  { id: "down", combos: ["j", "arrowdown"], scope: "lists", label: "Move selection down" },
  { id: "up", combos: ["k", "arrowup"], scope: "lists", label: "Move selection up" },
  { id: "open", combos: ["enter", "o"], scope: "lists", label: "Open selected" },
  { id: "launch", combos: ["l"], scope: "detail", label: "Review launch for the selected prompt", palette: true },
  { id: "copy", combos: ["c"], scope: "detail", label: "Copy launch command", palette: true },
  { id: "edit", combos: ["e"], scope: "detail", label: "Edit prompt", palette: true },
  { id: "archive", combos: ["a"], scope: "detail", label: "Archive / unarchive", palette: true },
  { id: "revisions", combos: ["h"], scope: "detail", label: "Revisions", palette: true },
  { id: "prev", combos: ["["], scope: "detail", label: "Previous prompt" },
  { id: "next", combos: ["]"], scope: "detail", label: "Next prompt" },
  { id: "save", combos: ["mod+s"], scope: "editor", label: "Save revision", inInput: true },
  { id: "submit", combos: ["mod+enter"], scope: "forms", label: "Submit (Launch, Save, Review start)", inInput: true },
  { id: "escape", combos: ["escape"], scope: "global", label: "Close overlay, clear search, leave edit mode, back", inInput: true },
]

export const SCOPE_LABEL: Record<Scope, string> = {
  global: "Anywhere",
  lists: "Lists",
  detail: "Prompt list and detail",
  editor: "Editor",
  forms: "Forms and review panel",
}

type Handler = () => boolean | void

// Plain (non-reactive) on purpose: binding inside $effect must not subscribe to the registry.
const handlers: Record<string, Handler[]> = {}

/** Bind a handler for a catalogued shortcut while the calling component is mounted. Return false to let it fall through. */
export function useShortcut(id: string, handler: Handler): void {
  $effect(() => {
    const list = (handlers[id] ??= [])
    list.push(handler)
    return () => {
      const at = list.lastIndexOf(handler)
      if (at >= 0) {
        list.splice(at, 1)
      }
    }
  })
}

export function isBound(id: string): boolean {
  return (handlers[id]?.length ?? 0) > 0
}

export function runShortcut(id: string): boolean {
  const list = handlers[id]
  if (!list) {
    return false
  }
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]?.() !== false) {
      return true
    }
  }
  return false
}

export const isApple = typeof navigator !== "undefined" && /Mac|iPhone|iPad/u.test(navigator.platform || navigator.userAgent)

/** Display keys for a combo: "mod+k" -> ["Ctrl", "K"]. */
export function displayKeys(combo: string): string[] {
  if (combo.includes(" ")) {
    return combo.split(" ").map((k) => displayKeys(k)[0] ?? k)
  }
  return combo.split("+").map((k) => {
    switch (k) {
      case "mod":
        return isApple ? "⌘" : "Ctrl"
      case "enter":
        return "↵"
      case "escape":
        return "Esc"
      case "arrowdown":
        return "↓"
      case "arrowup":
        return "↑"
      default:
        return k.length === 1 ? k.toUpperCase() : k
    }
  })
}

export function comboFor(id: string): string | null {
  return SHORTCUTS.find((s) => s.id === id)?.combos[0] ?? null
}

function isTextField(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) {
    return false
  }
  if (el.isContentEditable) {
    return true
  }
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    return true
  }
  if (el instanceof HTMLInputElement) {
    return !["checkbox", "radio", "button", "submit", "reset"].includes(el.type)
  }
  return false
}

function comboOf(e: KeyboardEvent): string {
  const key = e.key.toLowerCase()
  const parts: string[] = []
  if (e.ctrlKey || e.metaKey) {
    parts.push("mod")
  }
  if (e.altKey) {
    parts.push("alt")
  }
  parts.push(key)
  return parts.join("+")
}

let pendingG = 0

/** The one keydown listener. */
export function dispatchKey(e: KeyboardEvent): void {
  if (e.isComposing || e.defaultPrevented) {
    return
  }
  const combo = comboOf(e)
  const typing = isTextField(e.target)
  const now = Date.now()
  if (!typing && pendingG > 0 && now - pendingG < 1000 && !combo.includes("+")) {
    pendingG = 0
    const seq = "g " + e.key.toLowerCase()
    const def = SHORTCUTS.find((s) => s.combos.includes(seq))
    if (def && runShortcut(def.id)) {
      e.preventDefault()
    }
    return
  }
  pendingG = 0
  if (!typing && combo === "g") {
    pendingG = now
    return
  }
  for (const def of SHORTCUTS) {
    if (!def.combos.includes(combo)) {
      continue
    }
    if (typing && !def.inInput) {
      return
    }
    // Enter/arrow keys on buttons and links keep their native meaning.
    if ((combo === "enter" || combo.startsWith("arrow")) && e.target instanceof HTMLElement && e.target.closest("button, a, [role=radiogroup], select, summary, details")) {
      return
    }
    if (runShortcut(def.id)) {
      e.preventDefault()
    } else if (combo === "escape" && typing && e.target instanceof HTMLElement && !e.target.closest("dialog, [role=dialog]")) {
      // Nothing used this Escape: leave the field, so the page shortcuts work again.
      e.target.blur()
      e.preventDefault()
    }
    return
  }
}
