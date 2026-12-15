import { shq } from "./format"
import type { LaunchRow, PromptRow } from "./types"

/** Copyable CLI commands for a saved prompt (same commands as `session-prompts show --command`). */
export function promptCommands(prompt: PromptRow, last: LaunchRow | null): string {
  const h = last?.harness ?? "<claude|opencode|grok|antigravity>"
  const w = last?.workspace_id ? shq(last.workspace_id) : "<workspace-id-or-label>"
  const m = last?.model ? ` --model ${shq(last.model)}` : ""
  return `session-prompts launch ${prompt.id} --harness ${h}${m} --workspace ${w}\n# without Herdr, in the current terminal:\nsession-prompts exec ${prompt.id} --harness ${h}${m}`
}
