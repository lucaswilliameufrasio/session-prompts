<script lang="ts">
  import { page } from "$app/state"
  import { api, ApiError } from "#lib/api.ts"
  import EmptyState from "#lib/components/EmptyState.svelte"
  import Icon from "#lib/components/Icon.svelte"
  import LaunchResult from "#lib/components/LaunchResult.svelte"
  import Message from "#lib/components/Message.svelte"
  import { recallReport } from "#lib/state.svelte.ts"
  import type { LaunchPlan, LaunchReport, LaunchRow } from "#lib/types.ts"

  const id = $derived(Number(page.params.id))
  let row = $state<LaunchRow | null>(null)
  let missing = $state(false)
  let error = $state<string | null>(null)
  const saved = $derived(recallReport<{ report: LaunchReport; plan: LaunchPlan }>(id))

  $effect(() => {
    missing = false
    void api
      .get<LaunchRow>(`/api/launches/${id}`)
      .then((r) => (row = r))
      .catch((e: ApiError) => {
        if (e.status === 404) missing = true
        else error = e.message
      })
  })
</script>

<div class="page">
  <nav class="crumbs" aria-label="Launch navigation">
    <a class="btn ghost sm" href={row?.prompt_id ? `/prompts/${row.prompt_id}` : "/launches"}><Icon name="back" size={14} />{row?.prompt_id ? `Prompt #${row.prompt_id}` : "Launches"}</a>
    <span class="mono faint">Launch #{id}</span>
  </nav>
  {#if missing}
    <EmptyState title="Launch #{id} doesn't exist in this database" icon="terminal">
      {#snippet actions()}<a class="btn secondary" href="/launches">All launches</a>{/snippet}
    </EmptyState>
  {:else if error}
    <Message role="alert">{error}</Message>
  {:else if row}
    <LaunchResult {row} report={saved?.report ?? null} plan={saved?.plan ?? null} />
  {:else}
    <div class="skeleton"><span></span><span></span></div>
  {/if}
</div>

<style>
  .crumbs {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: var(--sp-space-3);
  }
</style>
