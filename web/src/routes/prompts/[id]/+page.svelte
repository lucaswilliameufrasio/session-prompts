<script lang="ts">
  import { beforeNavigate, goto } from "$app/navigation"
  import { page } from "$app/state"
  import { tick } from "svelte"
  import { api, ApiError } from "#lib/api.ts"
  import { promptCommands } from "#lib/commands.ts"
  import Badge from "#lib/components/Badge.svelte"
  import CopyButton from "#lib/components/CopyButton.svelte"
  import EmptyState from "#lib/components/EmptyState.svelte"
  import Icon from "#lib/components/Icon.svelte"
  import InlineConfirm from "#lib/components/InlineConfirm.svelte"
  import Kbd from "#lib/components/Kbd.svelte"
  import Message from "#lib/components/Message.svelte"
  import Modal from "#lib/components/Modal.svelte"
  import PromptEditor from "#lib/components/PromptEditor.svelte"
  import ProofLadder from "#lib/components/ProofLadder.svelte"
  import { absTime, ago, isStale, ladderFromRow, priority, shortAge, taskIndex } from "#lib/format.ts"
  import { useShortcut } from "#lib/keyboard/registry.svelte.ts"
  import { bump, changes, copyText, toast, ui } from "#lib/state.svelte.ts"
  import type { EditResult, PromptDetail, PromptRow, StatusChange, VersionList } from "#lib/types.ts"

  const id = $derived(Number(page.params.id))
  let detail = $state<PromptDetail | null>(null)
  let versions = $state<VersionList | null>(null)
  let notFound = $state(false)
  let loadError = $state<string | null>(null)
  let others = $state<PromptRow[]>([])

  let editing = $state(false)
  let body = $state("")
  let title = $state("")
  let note = $state("")
  let saving = $state(false)
  let saveError = $state<ApiError | null>(null)
  let info = $state<string | null>(null)
  let unsavedBar = $state(false)
  let pendingNav: string | null = null
  let archiveArmed = $state(false)
  let busy = $state(false)
  let compareOpen = $state(false)
  let checkoutValue = $state("")
  let checkoutError = $state<string | null>(null)

  const prompt = $derived(detail?.prompt ?? null)
  const dirty = $derived(editing && prompt !== null && (body !== prompt.body || (title.trim() || null) !== (prompt.title ?? null)))
  const facts = $derived(prompt ? taskIndex(ui.health.next).get(prompt.task_key) : undefined)
  const archived = $derived(prompt?.status === "archived")

  async function load(target: number) {
    loadError = null
    notFound = false
    try {
      const [d, v] = await Promise.all([api.get<PromptDetail>(`/api/prompts/${target}`), api.get<VersionList>(`/api/prompts/${target}/versions`)])
      detail = d
      versions = v
      if (!editing) {
        body = d.prompt.body
        title = d.prompt.title ?? ""
      }
      others = d.conflicts.length > 0 ? await Promise.all(d.conflicts.map((c) => api.get<PromptDetail>(`/api/prompts/${c}`).then((x) => x.prompt))) : []
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        notFound = true
        detail = null
      } else {
        loadError = (e as Error).message
      }
    }
  }

  $effect(() => {
    void changes.stamp
    editing = false
    void load(id)
  })

  function startEdit() {
    if (!prompt || archived) return
    body = prompt.body
    title = prompt.title ?? ""
    note = ""
    editing = true
    info = null
    saveError = null
    void tick().then(() => document.getElementById("prompt-body")?.focus())
  }

  function cancelEdit() {
    editing = false
    unsavedBar = false
    saveError = null
    if (prompt) {
      body = prompt.body
      title = prompt.title ?? ""
    }
  }

  async function save() {
    if (!prompt || saving) return
    if (!dirty) {
      info = "No changes to save"
      return
    }
    saving = true
    saveError = null
    try {
      const result = await api.post<EditResult>(`/api/prompts/${prompt.id}/edit`, { body, title: title.trim() || null, note: note.trim() || null })
      editing = false
      unsavedBar = false
      info = result.changed ? `Saved. The previous text is kept as version ${result.savedVersion}.` : "No changes to save"
      bump()
      if (pendingNav) {
        const to = pendingNav
        pendingNav = null
        void goto(to)
      }
    } catch (e) {
      saveError = e as ApiError
      void tick().then(() => document.getElementById("prompt-body")?.focus())
    } finally {
      saving = false
    }
  }

  async function setArchived(value: boolean, target = id) {
    busy = true
    try {
      const r = await api.post<StatusChange>(`/api/prompts/${target}/${value ? "archive" : "unarchive"}`)
      bump()
      if (value) {
        toast(`Prompt #${target} archived`, { label: "Undo", run: () => void setArchived(false, target) })
      } else {
        toast(r.conflicts.length > 0 ? `Prompt #${target} unarchived · conflicts with #${r.conflicts.join(", #")}` : `Prompt #${target} unarchived`)
      }
      compareOpen = false
    } catch (e) {
      loadError = (e as Error).message
    } finally {
      busy = false
    }
  }

  async function saveCheckout() {
    checkoutError = null
    try {
      await api.post(`/api/prompts/${id}/checkout`, { checkout: checkoutValue })
      toast("Checkout saved")
      bump()
    } catch (e) {
      checkoutError = (e as Error).message
    }
  }

  beforeNavigate((nav) => {
    if (dirty && nav.to && nav.type !== "leave") {
      nav.cancel()
      pendingNav = nav.to.url.pathname + nav.to.url.search
      unsavedBar = true
    }
  })

  function discardAndGo() {
    cancelEdit()
    const to = pendingNav
    pendingNav = null
    if (to) void goto(to)
  }

  async function step(delta: number) {
    const list = await api.get<{ id: number }[]>(`/api/prompts?status=${archived ? "all" : "active"}`)
    const ids = list.map((p) => p.id).sort((a, b) => a - b)
    const at = ids.indexOf(id)
    const next = ids[at + delta]
    if (next !== undefined) void goto(`/prompts/${next}${page.url.search}`)
  }

  const lastLaunch = $derived(detail?.launches[0] ?? null)
  const launchHref = $derived(`/prompts/${id}/launch${page.url.search}`)

  useShortcut("edit", () => {
    if (editing || archived) return false
    startEdit()
  })
  useShortcut("save", () => {
    if (!editing) return false
    void save()
  })
  useShortcut("submit", () => {
    if (!editing) return false
    void save()
  })
  useShortcut("launch", () => {
    if (editing || archived) return false
    void goto(launchHref)
  })
  useShortcut("copy", () => {
    if (!prompt) return false
    void copyText(promptCommands(prompt, lastLaunch), "Copied launch command")
  })
  useShortcut("archive", () => {
    if (!prompt || editing) return false
    if (archived) void setArchived(false)
    else archiveArmed = true
  })
  useShortcut("revisions", () => {
    document.getElementById("revisions")?.focus()
  })
  useShortcut("prev", () => void step(-1))
  useShortcut("next", () => void step(1))
  useShortcut("escape", () => {
    if (ui.overlay !== "none") return false
    if (editing) {
      if (dirty) {
        unsavedBar = true
        pendingNav = null
      } else cancelEdit()
      return
    }
    if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) return false
    void goto(`/prompts${page.url.search}`)
  })
</script>

<article class="page">
  {#if notFound}
    <EmptyState title="Prompt #{page.params.id} doesn't exist" icon="file">
      It doesn't exist or was never saved in this database.
      {#snippet actions()}<a class="btn secondary" href="/prompts">Back to prompts</a>{/snippet}
    </EmptyState>
  {:else if loadError && !detail}
    <Message role="alert">{loadError} <button type="button" class="link" onclick={() => void load(id)}>Retry</button></Message>
  {:else if !detail || !prompt}
    <div class="skeleton"><span></span><span></span></div>
  {:else}
    <nav class="crumbs" aria-label="Prompt navigation">
      <a href="/prompts{page.url.search}" class="btn ghost sm"><Icon name="back" size={14} />Prompts</a>
      <span class="mono faint">#{prompt.id}</span>
      <span class="spacer"></span>
      <button type="button" class="btn ghost sm" onclick={() => void step(-1)} title="Previous prompt · [">[ Prev</button>
      <button type="button" class="btn ghost sm" onclick={() => void step(1)} title="Next prompt · ]">Next ]</button>
    </nav>

    <header class="titlerow">
      <h1 data-focus-heading>{prompt.title ?? "(untitled)"}</h1>
      {#if archived}
        <Badge kind="archived" label="Archived · read-only" />
      {:else if facts?.state === "ready"}
        <Badge kind="ready" />
      {:else if facts?.state === "blocked"}
        <Badge kind="blocked" />
      {:else if facts?.state === "other"}
        <Badge kind="other" label={facts.status} />
      {:else}
        <Badge kind="unknown" />
      {/if}
      {#if facts && isStale(facts.ageSeconds)}
        <Badge kind="stale" label="stale · {shortAge(facts.ageSeconds)}" />
      {:else if facts && facts.ageSeconds !== null}
        <span class="faint small">synced {shortAge(facts.ageSeconds)} ago</span>
      {:else}
        <span class="faint small">task never synced</span>
      {/if}
    </header>

    {#if loadError}<Message role="alert">{loadError}</Message>{/if}

    {#if detail.conflicts.length > 0}
      <div class="block">
        <Message tone="warn">
          <p><strong>⇄ Task <code>{prompt.task_key}</code> has {detail.conflicts.length + 1} active prompts (#{[prompt.id, ...detail.conflicts].join(", #")}). Both are kept.</strong></p>
          <p class="muted">Nothing is archived automatically. Compare them and archive the one you don't want.</p>
          <div class="actions">
            <button type="button" class="btn secondary sm" onclick={() => (compareOpen = true)}>Compare</button>
            <button type="button" class="btn ghost sm" onclick={() => toast("Both prompts kept")}>Keep both for now</button>
          </div>
        </Message>
      </div>
    {/if}

    <dl class="facts block">
      <dt>Task</dt>
      <dd><code>{prompt.task_key}</code><CopyButton text={prompt.task_key} iconOnly label="Copy task ref" /></dd>
      <dt>Checkout</dt>
      <dd>
        {#if prompt.checkout}
          <code>{prompt.checkout}</code><CopyButton text={prompt.checkout} iconOnly label="Copy checkout" />
        {:else}
          <Badge kind="blocked" label="unresolved" />
          {#if !archived}
            <form class="inline-form" onsubmit={(e) => { e.preventDefault(); void saveCheckout() }}>
              <label class="visually-hidden" for="set-checkout">Set checkout</label>
              <input id="set-checkout" class="input mono" bind:value={checkoutValue} placeholder="/path/to/checkout" aria-invalid={checkoutError !== null} aria-describedby="set-checkout-err" />
              <button class="btn secondary sm" type="submit">Set checkout</button>
            </form>
            {#if checkoutError}<p id="set-checkout-err" class="helper error-text"><span aria-hidden="true">✕</span> {checkoutError}</p>{/if}
          {/if}
        {/if}
      </dd>
      <dt>Priority</dt>
      <dd class="mono">{priority(prompt.priority)}</dd>
      <dt>Endpoint</dt>
      <dd>{#if prompt.endpoint}<code>{prompt.endpoint}</code>{:else}<span class="faint">— not set (the prompt decides)</span>{/if}</dd>
      <dt>Reply in</dt>
      <dd>{#if detail.replyLanguage.tag}<code>{detail.replyLanguage.tag}</code> <span class="faint">· {detail.replyLanguage.source}</span>{:else}<span class="faint">the language the person writes in · {detail.replyLanguage.source}</span>{/if}</dd>
      <dt>Batch note</dt>
      <dd class="note">
        {#if detail.batch}
          <span class="faint">batch #{detail.batch.id}{detail.batch.source_name ? ` · ${detail.batch.source_name}` : ""}</span>
          {#if detail.batch.note}<span class="prose">{detail.batch.note}</span>{:else}<span class="faint">No batch note</span>{/if}
        {:else}
          <span class="faint">No batch note</span>
        {/if}
      </dd>
      <dt>Saved</dt>
      <dd><span title={absTime(prompt.created_at)}>{ago(prompt.created_at)}</span></dd>
    </dl>

    {#if unsavedBar}
      <div class="block">
        <Message tone="warn" role="alert">
          <div class="actions">
            <strong>Unsaved changes</strong>
            <button type="button" class="btn primary sm" onclick={() => void save()}>Save</button>
            <button type="button" class="btn danger sm" onclick={discardAndGo}>Discard</button>
            <button type="button" class="btn ghost sm" onclick={() => { unsavedBar = false; pendingNav = null }}>Keep editing</button>
          </div>
        </Message>
      </div>
    {/if}

    <div class="block">
      {#if editing}
        <div class="field titlefield">
          <label for="edit-title">Title</label>
          <input id="edit-title" class="input" bind:value={title} maxlength="512" />
        </div>
      {/if}
      <PromptEditor bind:value={body} readonly={!editing} meta="rev {(versions?.versions.length ?? 0) + 1}" {dirty} invalid={saveError?.field === "body"} describedby={saveError ? "save-error" : undefined} />
      {#if editing}
        <div class="field notefield">
          <label for="edit-note">Why it changed <span class="faint">(optional; stored with the earlier version)</span></label>
          <input id="edit-note" class="input" bind:value={note} />
        </div>
      {/if}
      {#if saveError}<p id="save-error" class="helper error-text" role="alert"><span aria-hidden="true">✕</span> {saveError.message}</p>{/if}
      {#if info}<p class="helper" role="status">{info}</p>{/if}
    </div>

    <div class="actions block">
      {#if editing}
        <button type="button" class="btn primary" onclick={() => void save()} aria-busy={saving} disabled={saving}>{saving ? "Saving…" : "Save revision"} <Kbd combo="mod+s" /></button>
        <button type="button" class="btn secondary" onclick={() => (dirty ? (unsavedBar = true) : cancelEdit())}>Cancel <Kbd combo="escape" /></button>
        <button type="button" class="btn secondary" disabled aria-describedby="launch-disabled">Review launch</button>
        <span id="launch-disabled" class="helper">Save or discard changes before launching: a launch uses a saved revision.</span>
      {:else if archived}
        <button type="button" class="btn primary" onclick={() => void setArchived(false)} aria-busy={busy}>Unarchive <Kbd combo="a" /></button>
        <CopyButton text={promptCommands(prompt, lastLaunch)} label="Copy command" what="Copied launch command" />
        <span class="helper">Archived prompts are read-only and can't be launched until unarchived.</span>
      {:else}
        <a class="btn primary" href={launchHref}>Review launch <Kbd combo="l" /></a>
        <button type="button" class="btn secondary" onclick={startEdit}><Icon name="edit" size={14} />Edit <Kbd combo="e" /></button>
        <CopyButton text={promptCommands(prompt, lastLaunch)} label="Copy command" what="Copied launch command" />
        <InlineConfirm label="Archive" question="Archive #{prompt.id}?" confirmLabel="Archive" combo="a" bind:armed={archiveArmed} {busy} onconfirm={() => void setArchived(true)} />
      {/if}
    </div>

    <div class="side">
      <section aria-labelledby="revisions">
        <h2 id="revisions" tabindex="-1">Revisions <Kbd combo="h" /></h2>
        <ul class="revs">
          <li class="rev cursor"><span class="mono">Rev {(versions?.versions.length ?? 0) + 1}</span> <span class="muted">current</span></li>
          {#each [...(versions?.versions ?? [])].reverse() as v (v.id)}
            <li class="rev">
              <a href="/prompts/{prompt.id}/revisions/{v.version}"><span class="mono">Version {v.version}</span></a>
              <span class="muted">{v.note ?? "edited"}</span>
              <span class="faint small" title={absTime(v.created_at)}>{ago(v.created_at)}</span>
            </li>
          {:else}
            <li class="faint">No earlier versions. Editing keeps the previous text as a version.</li>
          {/each}
        </ul>
      </section>
      <section aria-labelledby="launches-h">
        <h2 id="launches-h">Launches</h2>
        <ul class="revs">
          {#each detail.launches as l (l.id)}
            <li class="rev">
              <a href="/launches/{l.id}" class="mono">#{l.id}</a>
              <ProofLadder cells={ladderFromRow(l)} size="small" />
              <span class="mono faint">{l.tab_id ?? "no tab"}</span>
              <span class="faint small" title={absTime(l.created_at)}>{ago(l.created_at)}</span>
            </li>
          {:else}
            <li class="faint">Not launched yet.</li>
          {/each}
        </ul>
      </section>
    </div>

    <Modal bind:open={compareOpen} title="Compare prompts for {prompt.task_key}" wide>
      <p class="muted">Both are active for the same task. Keep one by archiving the other; archiving is reversible.</p>
      <div class="compare">
        {#each [prompt, ...others] as p (p.id)}
          <section>
            <h3 class="mono">#{p.id} {p.title ?? ""}</h3>
            <pre class="mono body">{p.body}</pre>
            <button type="button" class="btn danger" onclick={() => void setArchived(true, p.id)}>Archive #{p.id}</button>
          </section>
        {/each}
      </div>
      <div class="actions modal-actions"><button type="button" class="btn secondary" onclick={() => (compareOpen = false)}>Keep both for now</button></div>
    </Modal>
  {/if}
</article>

<style>
  .crumbs {
    display: flex;
    align-items: center;
    gap: var(--sp-space-2);
    margin-bottom: var(--sp-space-2);
  }
  .spacer {
    flex: 1;
  }
  .titlerow {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-space-2) var(--sp-space-3);
  }
  .block {
    margin-top: var(--sp-space-5);
  }
  .note {
    flex-direction: column;
    align-items: flex-start;
  }
  .prose {
    max-inline-size: var(--sp-measure-prose);
    white-space: pre-wrap;
  }
  .inline-form {
    display: flex;
    gap: var(--sp-space-2);
    flex: 1 1 16rem;
  }
  .titlefield,
  .notefield {
    max-inline-size: var(--sp-measure-code);
    margin-bottom: var(--sp-space-3);
  }
  .notefield {
    margin-top: var(--sp-space-3);
  }
  .side {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    gap: var(--sp-space-6);
    margin-top: var(--sp-space-8);
    padding-top: var(--sp-space-4);
    border-top: var(--sp-border-width) solid var(--sp-border-subtle);
  }
  .side h2 {
    display: flex;
    gap: var(--sp-space-2);
    align-items: center;
    margin-bottom: var(--sp-space-2);
  }
  .revs {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .rev {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-space-1) var(--sp-space-2);
    min-height: 2.75rem;
    padding: var(--sp-space-1) var(--sp-space-3);
    border-bottom: var(--sp-border-width) solid var(--sp-border-subtle);
  }
  .compare {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
    gap: var(--sp-space-4);
  }
  .compare h3 {
    font-size: var(--sp-text-sm);
    margin-bottom: var(--sp-space-2);
  }
  .body {
    white-space: pre-wrap;
    overflow: auto;
    max-height: 20rem;
    padding: var(--sp-space-2);
    background: var(--sp-bg-raised);
    border-radius: var(--sp-radius-2);
  }
  .modal-actions {
    margin-top: var(--sp-space-4);
  }
</style>
