// Client for the local session-prompts server. Every non-GET carries the per-process
// session token (fetched once from GET /api/session); the browser adds Origin itself.
import type { ApiErrorBody, Session } from "./types"

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly field: string | undefined
  readonly body: unknown

  constructor(status: number, error: ApiErrorBody, body: unknown) {
    super(error.message)
    this.status = status
    this.code = error.code
    this.field = error.field
    this.body = body
  }
}

let session: Promise<Session> | null = null

export function getSession(): Promise<Session> {
  if (session === null) {
    session = request<Session>("GET", "/api/session").catch((error: unknown) => {
      session = null
      throw error
    })
  }
  return session
}

async function request<T>(method: "GET" | "POST", url: string, body?: unknown, allow: number[] = []): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" }
  let payload: string | undefined
  if (method === "POST") {
    headers["content-type"] = "application/json"
    headers["x-session-prompts-token"] = (await getSession()).token
    payload = JSON.stringify(body ?? {})
  }
  let res: Response
  try {
    res = await fetch(url, { method, headers, body: payload, credentials: "same-origin", cache: "no-store" })
  } catch {
    throw new ApiError(0, { code: "server_unreachable", message: `Can't reach the session-prompts server at ${location.host}. Nothing was changed.` }, null)
  }
  let json: unknown = null
  try {
    json = await res.json()
  } catch {
    json = null
  }
  if (!res.ok && !allow.includes(res.status)) {
    const err = (json as { error?: ApiErrorBody } | null)?.error ?? { code: "http_" + res.status, message: `The server answered ${res.status}.` }
    throw new ApiError(res.status, err, json)
  }
  return json as T
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T>(url: string, body?: unknown) => request<T>("POST", url, body),
  /** POST that returns plan-style bodies ({ok:false, errors}) for 422/503 instead of throwing. */
  plan: <T>(url: string, body?: unknown) => request<T>("POST", url, body, [422, 503, 409]),
}
