<script lang="ts">
  import { goto } from "$app/navigation"
  import { page } from "$app/state"
  import { api, ApiError } from "#lib/api.ts"
  import EmptyState from "#lib/components/EmptyState.svelte"
  import Icon from "#lib/components/Icon.svelte"
  import Message from "#lib/components/Message.svelte"
  import PromptEditor from "#lib/components/PromptEditor.svelte"
  import { lineDiff } from "#lib/diff.ts"
  import { absTime, ago } from "#lib/format.ts"
  import { useShortcut } from "#lib/keyboard/registry.svelte.ts"
  import { ui } from "#lib/state.svelte.ts"
  import { bump, toast } from "#lib/state.svelte.ts"
  import type { EditResult, VersionList } from "#lib/types.ts"

  const id = $derived(Number(page.params.id))
  const v = $derived(Number(page.params.v))
  let list = $state<VersionList | null>(null)
  let error = $state<string | null>(null)
  let compare = $state(false)
  let restoring = $state(false)

  $effect(() => {
    void api
      .get<VersionList>(`/api/prompts/${id}/versions`)
      .then((x) => (list = x))
      .catch((e: ApiError) => (error = e.message))
  })

  const version = $derived(list?.versions.find((x) => x.version === v) ?? null)
  const diff = $derived(version && list ? lineDiff(version.body, list.current.body) : [])
  let body = $state("")
  $effect(() => {
    body = version?.body ?? ""
  })

  async function restore() {
    restoring = true
    error = null
    try {
      const r = await api.post<EditResult>(`/api/prompts/${id}/restore`, { version: v })
      bump()
      toast(r.changed ? `Version ${v} is current again; the replaced text was kept as version ${r.savedVersion}` : "No changes: this version is already the current text")
      void goto(`/prompts/${id}`)
    } catch (e) {
      error = (e as Error).message
    } finally {
      restoring = false
    }
  }

  useShortcut("escape", () => {
    if (ui.overlay !== "none") {
      return false
    }
    void goto(`/prompts/${id}`)
  })
</script>

<article class="page">
  <nav class="crumbs" aria-label="Revision navigation">
    <a href="/prompts/{id}" class="btn ghost sm"><Icon name="back" size={14} />Prompt #{id}</a>
  </nav>
  {#if error}<Message role="alert">{error}</Message>{/if}
  {#if list && !version}
    <EmptyState title="Prompt #{id} has no version {v}" icon="history">
      {#snippet actions()}<a class="btn secondary" href="/prompts/{id}">Back to prompt</a>{/snippet}
    </EmptyState>
  {:else if version && list}
    <header class="titlerow">
      <h1 data-focus-heading>Version {version.version} <span class="faint">· {version.title ?? "(untitled)"}</span></h1>
    </header>
    <p class="lede">
      Saved <span title={absTime(version.created_at)}>{ago(version.created_at)}</span>{version.note ? ` · ${version.note}` : ""}. Read-only.
      Restoring makes this text current again and keeps the current text as a new version.
    </p>
    <div class="actions block">
      <button type="button" class="btn primary" onclick={() => void restore()} aria-busy={restoring} disabled={restoring}>{restoring ? "Restoring…" : "Restore as new revision"}</button>
      <button type="button" class="btn secondary" aria-pressed={compare} onclick={() => (compare = !compare)}>{compare ? "Show this version" : "Compare with current"}</button>
    </div>
    <div class="block">
      {#if compare}
        <p class="helper">Lines marked + are in the current text only; lines marked − are in version {version.version} only.</p>
        <pre class="diff mono" aria-label="Line diff">{#each diff as d, i (i)}<span class="dl {d.kind}"><span class="gut" aria-hidden="true">{d.kind === "add" ? "+" : d.kind === "del" ? "−" : " "}</span><span class="visually-hidden">{d.kind === "add" ? "added: " : d.kind === "del" ? "removed: " : ""}</span>{d.text}
</span>{/each}</pre>
      {:else}
        <PromptEditor bind:value={body} readonly label="Version {version.version}" id="version-body" />
      {/if}
    </div>
  {:else if !error}
    <div class="skeleton"><span></span><span></span></div>
  {/if}
</article>

<style>
  .crumbs {
    margin-bottom: var(--sp-space-2);
  }
  .block {
    margin-top: var(--sp-space-4);
  }
  .diff {
    margin: var(--sp-space-2) 0 0;
    padding: var(--sp-space-2) 0;
    background: var(--sp-bg-panel);
    border: var(--sp-border-width) solid var(--sp-border);
    border-radius: var(--sp-radius-3);
    overflow: auto;
    max-inline-size: var(--sp-measure-code);
  }
  .dl {
    display: block;
    padding: 0 var(--sp-space-3);
    white-space: pre-wrap;
  }
  .gut {
    display: inline-block;
    width: 1.25rem;
    color: var(--sp-text-tertiary);
  }
  .add {
    background: var(--sp-status-ok-subtle);
  }
  .add .gut {
    color: var(--sp-status-ok);
  }
  .del {
    background: var(--sp-status-danger-subtle);
  }
  .del .gut {
    color: var(--sp-status-danger);
  }
</style>
