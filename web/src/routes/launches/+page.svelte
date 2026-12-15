<script lang="ts">
  import { page } from "$app/state"
  import { api } from "#lib/api.ts"
  import Badge from "#lib/components/Badge.svelte"
  import EmptyState from "#lib/components/EmptyState.svelte"
  import Message from "#lib/components/Message.svelte"
  import ProofLadder from "#lib/components/ProofLadder.svelte"
  import { absTime, ago, ladderFromRow, middle, outcomeOf, type Outcome } from "#lib/format.ts"
  import { changes } from "#lib/state.svelte.ts"
  import type { LaunchRow } from "#lib/types.ts"

  let rows = $state<LaunchRow[] | null>(null)
  let error = $state<string | null>(null)
  $effect(() => {
    void changes.stamp
    void api
      .get<LaunchRow[]>("/api/launches?limit=200")
      .then((r) => (rows = r))
      .catch((e: Error) => (error = e.message))
  })
  const filter = $derived((page.url.searchParams.get("outcome") ?? "") as Outcome | "")
  const CHIPS: { key: Outcome; label: string }[] = [
    { key: "confirmed", label: "✓ Confirmed" },
    { key: "uncertain", label: "? Uncertain" },
    { key: "failed", label: "✕ Failed" },
    { key: "nothing", label: "– Nothing created" },
  ]
  const shown = $derived((rows ?? []).filter((r) => !filter || outcomeOf(ladderFromRow(r)) === filter))
  const badge: Record<Outcome, { kind: "ok" | "uncertain" | "failed" | "none"; label: string }> = {
    confirmed: { kind: "ok", label: "confirmed" },
    uncertain: { kind: "uncertain", label: "uncertain" },
    failed: { kind: "failed", label: "failed" },
    nothing: { kind: "none", label: "nothing created" },
    pending: { kind: "none", label: "in progress" },
  }
</script>

<div class="page">
  <header class="page-head">
    <div>
      <h1 data-focus-heading>Launches</h1>
      <p class="lede">Every launch attempt and how far it got. Launch state never changes a task's tracker status.</p>
    </div>
  </header>
  <nav class="chips" aria-label="Outcome filter">
    <a class="chip" href="/launches" aria-current={filter === "" ? "page" : undefined}>All</a>
    {#each CHIPS as c (c.key)}<a class="chip" href="/launches?outcome={c.key}" aria-current={filter === c.key ? "page" : undefined}>{c.label}</a>{/each}
  </nav>
  {#if error}
    <Message role="alert">{error}</Message>
  {:else if rows !== null && rows.length === 0}
    <EmptyState title="No launches yet" icon="terminal">
      Launch a saved prompt from its detail, or start a session for a task with Start now.
      {#snippet actions()}<a class="btn secondary" href="/prompts">Prompts</a><a class="btn secondary" href="/start">Start now</a>{/snippet}
    </EmptyState>
  {:else if rows !== null}
    <div class="tablewrap">
      <table>
        <thead>
          <tr><th>Launch</th><th>Outcome</th><th>Prompt or task</th><th>Harness · model</th><th>Workspace</th><th>Tab</th><th>When</th></tr>
        </thead>
        <tbody>
          {#each shown as r (r.id)}
            {@const cells = ladderFromRow(r)}
            {@const o = outcomeOf(cells)}
            <tr>
              <td><a class="mono" href="/launches/{r.id}">#{r.id}</a></td>
              <td><span class="oc"><ProofLadder {cells} size="small" /><Badge kind={badge[o].kind} label={badge[o].label} /></span></td>
              <td>{#if r.prompt_id !== null}<a href="/prompts/{r.prompt_id}">#{r.prompt_id}</a>{:else}<span class="faint">{r.mode}</span>{/if} {#each JSON.parse(r.task_keys || "[]") as string[] as k (k)}<code class="faint" title={k}>{middle(k, 40)}</code> {/each}</td>
              <td><code>{r.harness}</code>{#if r.model} <code class="faint">{r.model}</code>{/if}</td>
              <td>{#if r.workspace_id}<code>{r.workspace_label} ({r.workspace_id})</code>{:else}<span class="faint">—</span>{/if}</td>
              <td><code>{r.tab_id ?? "—"}</code></td>
              <td><span title={absTime(r.created_at)}>{ago(r.created_at)}</span></td>
            </tr>
          {:else}
            <tr><td colspan="7" class="faint">No launches with this outcome. <a href="/launches">Clear filter</a></td></tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .chips {
    margin-bottom: var(--sp-space-4);
  }
  .tablewrap {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th {
    text-align: left;
    font-size: var(--sp-text-xs);
    font-weight: var(--sp-weight-medium);
    color: var(--sp-text-tertiary);
    padding: var(--sp-space-1) var(--sp-space-3);
    border-bottom: var(--sp-border-width) solid var(--sp-border);
  }
  td {
    padding: var(--sp-space-2) var(--sp-space-3);
    border-bottom: var(--sp-border-width) solid var(--sp-border-subtle);
    vertical-align: middle;
    white-space: nowrap;
  }
  .oc {
    display: inline-flex;
    gap: var(--sp-space-2);
    align-items: center;
  }
</style>
