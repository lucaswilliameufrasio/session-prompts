<script lang="ts">
  import { goto } from "$app/navigation"
  import { page } from "$app/state"
  import { tick } from "svelte"
  import { api, ApiError } from "#lib/api.ts"
  import Icon from "#lib/components/Icon.svelte"
  import Kbd from "#lib/components/Kbd.svelte"
  import Message from "#lib/components/Message.svelte"
  import PromptEditor from "#lib/components/PromptEditor.svelte"
  import Segmented from "#lib/components/Segmented.svelte"
  import { ENDPOINTS } from "#lib/format.ts"
  import { useShortcut } from "#lib/keyboard/registry.svelte.ts"
  import { bump } from "#lib/state.svelte.ts"
  import type { ImportResult, PromptDetail } from "#lib/types.ts"

  const mode = $derived(page.url.searchParams.get("mode") === "batch" ? "batch" : "single")

  // single prompt
  let taskRef = $state(page.url.searchParams.get("task") ?? "")
  let checkout = $state("")
  let title = $state("")
  let prio = $state("")
  let endpoint = $state("")
  let reply = $state("")
  let note = $state("")
  let body = $state("")
  let preview = $state(false)

  // batch
  let batchText = $state("")
  let batchNote = $state("")
  let batchReply = $state("")
  let batchResult = $state<{ result: ImportResult; note: string | null } | null>(null)

  let errors = $state<{ field: string; message: string }[]>([])
  let saving = $state(false)
  let result = $state<ImportResult | null>(null)

  const fieldError = (f: string) => errors.find((e) => e.field === f)?.message

  function validate(): boolean {
    const list: { field: string; message: string }[] = []
    if (mode === "single") {
      if (!taskRef.trim()) list.push({ field: "taskRef", message: "Enter the task reference, for example gh:owner/repo#12." })
      if (!body.trim()) list.push({ field: "body", message: "Paste the reviewed prompt text." })
    } else if (!batchText.trim()) {
      list.push({ field: "batchText", message: "Paste a reviewed batch (session-prompt blocks or JSON)." })
    }
    errors = list
    return list.length === 0
  }

  async function focusFirstError() {
    await tick()
    const first = errors[0]
    if (!first) return
    const ids: Record<string, string> = { taskRef: "np-task", body: "prompt-body", checkout: "np-checkout", batchText: "batch-text", endpoint: "np-endpoint", replyLanguage: "np-reply", priority: "np-priority" }
    document.getElementById(ids[first.field] ?? "np-task")?.focus()
  }

  function serverError(e: unknown) {
    const err = e as ApiError
    const map: Record<string, string> = { checkout: "checkout", body: "body" }
    let field = err.field ? (map[err.field] ?? err.field) : mode === "batch" ? "batchText" : "taskRef"
    if (err.code === "invalid_task_ref") field = mode === "batch" ? "batchText" : "taskRef"
    if (err.code === "invalid_endpoint") field = "endpoint"
    if (err.code === "invalid_reply_language") field = "replyLanguage"
    errors = [{ field, message: err.message }]
  }

  async function save() {
    if (saving) return
    result = null
    if (!validate()) {
      void focusFirstError()
      return
    }
    saving = true
    try {
      if (mode === "single") {
        result = await api.post<ImportResult>("/api/prompts", {
          taskRef: taskRef.trim(),
          body,
          checkout: checkout.trim() || null,
          title: title.trim() || null,
          priority: prio || null,
          endpoint: endpoint || null,
          replyLanguage: reply.trim() || null,
          note: note.trim() || null,
        })
        bump()
        const first = result.results[0]
        if (first && first.action === "added") {
          void goto(`/prompts/${first.promptId}`)
        }
      } else {
        const r = await api.post<ImportResult>("/api/batches", { text: batchText, note: batchNote.trim() || null, replyLanguage: batchReply.trim() || null })
        let savedNote: string | null = null
        const firstId = r.results[0]?.promptId
        if (firstId !== undefined) {
          const d = await api.get<PromptDetail>(`/api/prompts/${firstId}`)
          savedNote = d.batch && r.batchId !== null && d.batch.id === r.batchId ? d.batch.note : null
        }
        batchResult = { result: r, note: savedNote }
        bump()
      }
    } catch (e) {
      serverError(e)
      void focusFirstError()
    } finally {
      saving = false
    }
  }

  useShortcut("submit", () => void save())
  useShortcut("save", () => void save())
</script>

<article class="page">
  <header class="page-head">
    <div>
      <h1 data-focus-heading>{mode === "batch" ? "Import a reviewed batch" : "New prompt"}</h1>
      <p class="lede">
        {mode === "batch"
          ? "Paste the reviewed drafts file: session-prompt blocks (with an optional batch note) or JSON. Identical prompts are skipped."
          : "Paste one reviewed prompt for one task. Saving never launches anything."}
      </p>
    </div>
    <nav class="chips" aria-label="Mode">
      <a class="chip" href="/prompts/new" aria-current={mode === "single" ? "page" : undefined}>One prompt</a>
      <a class="chip" href="/prompts/new?mode=batch" aria-current={mode === "batch" ? "page" : undefined}>Batch</a>
    </nav>
  </header>

  {#if errors.length >= 2}
    <div class="block"><Message role="alert"><p>Fix {errors.length} fields:</p>{#each errors as e (e.field)}<p><a href="#{e.field === 'body' ? 'prompt-body' : e.field === 'taskRef' ? 'np-task' : e.field}">{e.message}</a></p>{/each}</Message></div>
  {/if}

  <form class="form" novalidate onsubmit={(e) => { e.preventDefault(); void save() }}>
    {#if mode === "single"}
      <div class="grid">
        <div class="field">
          <label for="np-task">Task ref</label>
          <input id="np-task" class="input mono" bind:value={taskRef} autocomplete="off" spellcheck="false" aria-invalid={!!fieldError("taskRef")} aria-describedby="np-task-help" />
          {#if fieldError("taskRef")}<p id="np-task-help" class="helper error-text"><span aria-hidden="true">✕</span> {fieldError("taskRef")}</p>
          {:else}<p id="np-task-help" class="helper">gh:owner/repo#12 · md:path/to/T-1.md · jira:KEY-12</p>{/if}
        </div>
        <div class="field">
          <label for="np-checkout">Checkout</label>
          <input id="np-checkout" class="input mono" bind:value={checkout} autocomplete="off" spellcheck="false" aria-invalid={!!fieldError("checkout")} aria-describedby="np-checkout-help" />
          {#if fieldError("checkout")}<p id="np-checkout-help" class="helper error-text"><span aria-hidden="true">✕</span> {fieldError("checkout")}</p>
          {:else}<p id="np-checkout-help" class="helper">Absolute path. Leave empty to use the config mapping; it is never guessed.</p>{/if}
        </div>
        <div class="field">
          <label for="np-title">Title</label>
          <input id="np-title" class="input" bind:value={title} maxlength="512" aria-describedby="np-title-help" />
          <p id="np-title-help" class="helper">Optional; defaults to the first heading of the prompt.</p>
        </div>
        <div class="field">
          <label for="np-priority">Priority</label>
          <select id="np-priority" class="input mono" bind:value={prio}>
            <option value="">— not set</option>
            {#each ["P0", "P1", "P2", "P3", "P4"] as p (p)}<option value={p}>{p}</option>{/each}
          </select>
        </div>
        <div class="field wide">
          <span class="field-label" id="np-endpoint-label">Endpoint</span>
          <Segmented id="np-endpoint" label="Endpoint" bind:value={endpoint} options={[{ value: "", label: "not set" }, ...ENDPOINTS.map((e) => ({ value: e }))]} describedby="np-endpoint-help" />
          {#if fieldError("endpoint")}<p id="np-endpoint-help" class="helper error-text"><span aria-hidden="true">✕</span> {fieldError("endpoint")}</p>
          {:else}<p id="np-endpoint-help" class="helper">How far the agent may go. local changes nothing outside the checkout.</p>{/if}
        </div>
        <div class="field">
          <label for="np-reply">Reply language</label>
          <input id="np-reply" class="input mono" bind:value={reply} placeholder="e.g. pt-BR" aria-invalid={!!fieldError("replyLanguage")} aria-describedby="np-reply-help" />
          {#if fieldError("replyLanguage")}<p id="np-reply-help" class="helper error-text"><span aria-hidden="true">✕</span> {fieldError("replyLanguage")}</p>
          {:else}<p id="np-reply-help" class="helper">Optional; otherwise the config default, else the language the person writes in.</p>{/if}
        </div>
        <div class="field">
          <label for="np-note">Note</label>
          <input id="np-note" class="input" bind:value={note} aria-describedby="np-note-help" />
          <p id="np-note-help" class="helper">Optional; stored as the batch note.</p>
        </div>
      </div>

      <div class="block">
        <div class="actions toolbar">
          <button type="button" class="btn ghost sm" aria-pressed={preview} onclick={() => (preview = !preview)}>{preview ? "Edit" : "Preview"}</button>
        </div>
        {#if preview}
          <div class="preview" aria-label="Preview of what will be saved">
            <dl class="facts">
              <dt>Task</dt><dd><code>{taskRef || "—"}</code></dd>
              <dt>Checkout</dt><dd><code>{checkout || "from config mapping"}</code></dd>
              <dt>Title</dt><dd>{title || "first heading of the prompt"}</dd>
              <dt>Priority</dt><dd class="mono">{prio || "—"}</dd>
              <dt>Endpoint</dt><dd class="mono">{endpoint || "—"}</dd>
              <dt>Reply in</dt><dd class="mono">{reply || "—"}</dd>
            </dl>
            <pre class="mono body" dir="auto">{body}</pre>
          </div>
        {:else}
          <PromptEditor bind:value={body} invalid={!!fieldError("body")} describedby="np-body-help" />
          {#if fieldError("body")}<p id="np-body-help" class="helper error-text"><span aria-hidden="true">✕</span> {fieldError("body")}</p>{/if}
        {/if}
      </div>
    {:else}
      <div class="field">
        <label for="batch-text">Batch</label>
        <textarea id="batch-text" class="input mono batch" bind:value={batchText} rows="18" spellcheck="false" aria-invalid={!!fieldError("batchText")} aria-describedby="batch-help"></textarea>
        {#if fieldError("batchText")}<p id="batch-help" class="helper error-text"><span aria-hidden="true">✕</span> {fieldError("batchText")}</p>
        {:else}<p id="batch-help" class="helper"><code>&lt;!-- batch-note --&gt;</code> … <code>&lt;!-- session-prompt task="gh:owner/repo#12" checkout="/path" --&gt;</code> … <code>&lt;!-- /session-prompt --&gt;</code></p>{/if}
      </div>
      <div class="grid">
        <div class="field">
          <label for="batch-note">Extra note</label>
          <input id="batch-note" class="input" bind:value={batchNote} aria-describedby="batch-note-help" />
          <p id="batch-note-help" class="helper">Appended to the batch note.</p>
        </div>
        <div class="field">
          <label for="batch-reply">Reply language</label>
          <input id="batch-reply" class="input mono" bind:value={batchReply} placeholder="e.g. pt-BR" />
        </div>
      </div>
    {/if}

    <div class="actions block">
      <button type="submit" class="btn primary" aria-busy={saving} disabled={saving}>{saving ? "Saving…" : mode === "batch" ? "Import batch" : "Save prompt"} <Kbd combo="mod+enter" /></button>
      <a class="btn ghost" href="/prompts">Cancel</a>
    </div>
  </form>

  {#if result && result.results[0]?.action === "skipped"}
    <div class="block">
      <Message tone="neutral" role="status">
        <p>{result.results[0].note}. Nothing new was saved.</p>
        <a href="/prompts/{result.results[0].promptId}">Open prompt #{result.results[0].promptId}</a>
      </Message>
    </div>
  {/if}

  {#if batchResult}
    <section class="block" aria-labelledby="batch-res">
      <h2 id="batch-res">Imported {batchResult.result.added} · skipped {batchResult.result.skipped}</h2>
      {#if batchResult.result.batchId !== null}
        <p class="muted">Batch #{batchResult.result.batchId}</p>
        <div class="batchnote">
          <span class="field-label">Batch note</span>
          {#if batchResult.note}<p class="prose">{batchResult.note}</p>{:else}<p class="faint">No batch note</p>{/if}
        </div>
      {/if}
      <ul class="results">
        {#each batchResult.result.results as r (r.promptId)}
          <li>
            <span class="mono">{r.action}</span>
            <a href="/prompts/{r.promptId}" class="mono">#{r.promptId}</a>
            <code>{r.taskKey}</code>
            {#if r.conflicts.length > 0}<span class="warn-text">⇄ conflicts with #{r.conflicts.join(", #")}</span>{/if}
          </li>
        {/each}
      </ul>
      <a class="btn secondary" href="/prompts"><Icon name="list" size={14} />Back to prompts</a>
    </section>
  {/if}
</article>

<style>
  .form {
    max-width: 62.5rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    gap: var(--sp-space-4);
  }
  .wide {
    grid-column: 1 / -1;
  }
  .block {
    margin-top: var(--sp-space-5);
  }
  .toolbar {
    justify-content: flex-end;
    max-inline-size: var(--sp-measure-code);
    margin-bottom: var(--sp-space-1);
  }
  .preview {
    max-inline-size: var(--sp-measure-code);
    padding: var(--sp-space-3) var(--sp-space-4);
    border: var(--sp-border-width) solid var(--sp-border);
    border-radius: var(--sp-radius-3);
    background: var(--sp-bg-panel);
  }
  .body {
    margin: var(--sp-space-3) 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .batch {
    min-height: 18rem;
    white-space: pre;
  }
  .results {
    list-style: none;
    padding: 0;
    margin: var(--sp-space-3) 0;
  }
  .results li {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-space-2);
    align-items: center;
    padding: var(--sp-space-1) 0;
    border-bottom: var(--sp-border-width) solid var(--sp-border-subtle);
  }
  .batchnote {
    margin-top: var(--sp-space-2);
  }
  .prose {
    max-inline-size: var(--sp-measure-prose);
    white-space: pre-wrap;
    margin: var(--sp-space-1) 0 0;
  }
</style>
