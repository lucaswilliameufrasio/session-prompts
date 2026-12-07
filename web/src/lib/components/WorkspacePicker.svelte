<script lang="ts">
  import { ui, refreshHealth } from "#lib/state.svelte.ts"
  let {
    value = $bindable(""),
    id,
    describedby,
    invalid = false,
    disabled = false,
  }: { value?: string; id: string; describedby?: string; invalid?: boolean; disabled?: boolean } = $props()
  const spaces = $derived(ui.health.workspaces)
  const counts = $derived(spaces.reduce((m, w) => m.set(w.label, (m.get(w.label) ?? 0) + 1), new Map<string, number>()))
  const chosen = $derived(spaces.find((w) => w.workspaceId === value))
  const known = $derived(value === "" || chosen !== undefined)
  let retrying = $state(false)
  async function retry() {
    retrying = true
    await refreshHealth()
    retrying = false
  }
</script>

{#if ui.health.herdrReachable === false}
  <input {id} class="input mono" bind:value placeholder="workspace id, e.g. w1" aria-describedby={describedby} aria-invalid={invalid} {disabled} />
  <p class="helper warn-text">
    <span aria-hidden="true">✕</span> Herdr not reachable from the server: workspaces can't be listed.
    <button type="button" class="link" onclick={retry} aria-busy={retrying}>{retrying ? "Retrying…" : "Retry"}</button>
  </p>
{:else}
  <select {id} class="input mono" bind:value aria-describedby={describedby} aria-invalid={invalid} {disabled}>
    <option value="">Choose a workspace…</option>
    {#if !known}<option value={value}>{value} (saved; not found now)</option>{/if}
    {#each spaces as w (w.workspaceId)}
      <option value={w.workspaceId}>{w.label} ({w.workspaceId}){w.focused ? " · focused" : ""}</option>
    {/each}
  </select>
  {#if chosen && (counts.get(chosen.label) ?? 0) > 1}
    <p class="helper warn-text"><span aria-hidden="true">◆</span> {counts.get(chosen.label)} workspaces share the label "{chosen.label}"; picked by id {chosen.workspaceId}.</p>
  {/if}
{/if}
