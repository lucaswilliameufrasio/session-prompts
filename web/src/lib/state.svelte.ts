import { api } from "./api"
import type { NextReport, Workspace } from "./types"

export type Overlay = "none" | "palette" | "help" | "modal"

export interface Toast {
  id: number
  text: string
  action?: { label: string; run: () => void }
}

interface Health {
  herdrReachable: boolean | null
  herdrError: string | null
  workspaces: Workspace[]
  next: NextReport | null
  serverError: string | null
}

export const ui = $state<{ overlay: Overlay; toasts: Toast[]; health: Health; refreshing: boolean }>({
  overlay: "none",
  toasts: [],
  health: { herdrReachable: null, herdrError: null, workspaces: [], next: null, serverError: null },
  refreshing: false,
})

let toastSeq = 0

export function toast(text: string, action?: Toast["action"]): void {
  const id = ++toastSeq
  ui.toasts = [...ui.toasts.slice(-2), action ? { id, text, action } : { id, text }]
  setTimeout(() => dismissToast(id), action ? 10_000 : 5_000)
}

export function dismissToast(id: number): void {
  ui.toasts = ui.toasts.filter((t) => t.id !== id)
}

export async function refreshHealth(): Promise<void> {
  try {
    const [ws, next] = await Promise.all([api.get<{ workspaces: Workspace[]; error: string | null }>("/api/workspaces"), api.get<NextReport>("/api/next")])
    ui.health = { herdrReachable: ws.error === null, herdrError: ws.error, workspaces: ws.workspaces, next, serverError: null }
  } catch (error) {
    ui.health = { ...ui.health, serverError: (error as Error).message }
  }
}

export async function copyText(text: string, what = "Copied"): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    toast(what)
    return true
  } catch {
    toast("Copy is not available here; select the text instead")
    return false
  }
}

/** Last launch report per launch id (the exact facts the server reported), kept for /launches/:id. */
export function rememberReport(id: number, value: unknown): void {
  try {
    sessionStorage.setItem(`sp-launch-${id}`, JSON.stringify(value))
  } catch {
    // not fatal: /launches/:id then shows the stored row
  }
}

export function recallReport<T>(id: number): T | null {
  try {
    const raw = sessionStorage.getItem(`sp-launch-${id}`)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

export function lastProject(): string {
  try {
    return localStorage.getItem("sp-project") ?? ""
  } catch {
    return ""
  }
}

export function saveProject(value: string): void {
  try {
    localStorage.setItem("sp-project", value)
  } catch {
    // ignore
  }
}

/** Bumped after any change to prompts so lists reload. */
export const changes = $state({ stamp: 0 })

export function bump(): void {
  changes.stamp += 1
  void refreshHealth()
}
