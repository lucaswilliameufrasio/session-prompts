<script lang="ts">
  import { GLYPH, type Cell } from "#lib/format.ts"
  let { cells, size = "large" }: { cells: Cell[]; size?: "large" | "small" } = $props()
  const glyph = (c: Cell) =>
    c.state === "done" ? GLYPH.ok : c.state === "failed" ? GLYPH.failed : c.state === "uncertain" ? GLYPH.uncertain : c.state === "pending" ? GLYPH.progress : GLYPH.none
  const spoken = $derived(cells.map((c) => `${c.label}: ${c.value}`).join(", "))
</script>

{#if size === "small"}
  <span class="small" role="img" aria-label={spoken} title={spoken}>
    {#each cells as c (c.key)}<span class="s {c.state}" aria-hidden="true">{glyph(c)}</span>{/each}
  </span>
{:else}
  <ol class="ladder" aria-label="Launch progress">
    {#each cells as c, i (c.key)}
      {#if i > 0}<li class="sep" aria-hidden="true">▸</li>{/if}
      <li class="cell {c.state}">
        <span class="glyph" aria-hidden="true">{glyph(c)}</span>
        <span class="words">
          <span class="label">{c.label}</span>
          <span class="value mono">{c.value}</span>
        </span>
        {#if c.state === "pending"}<span class="visually-hidden" aria-live="polite">Waiting for {c.label.toLowerCase()}…</span>{/if}
      </li>
    {/each}
  </ol>
{/if}

<style>
  .ladder {
    display: flex;
    flex-wrap: wrap;
    align-items: stretch;
    gap: var(--sp-space-2);
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .sep {
    align-self: center;
    color: var(--sp-text-tertiary);
  }
  .cell {
    display: flex;
    gap: var(--sp-space-2);
    align-items: flex-start;
    min-width: 10rem;
    flex: 1 1 10rem;
    padding: var(--sp-space-2) var(--sp-space-3);
    background: var(--sp-bg-panel);
    border: var(--sp-border-width) solid var(--sp-border);
    border-radius: var(--sp-radius-1);
  }
  .words {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .label {
    font-weight: var(--sp-weight-medium);
    color: var(--sp-text-primary);
  }
  .value {
    color: var(--sp-text-secondary);
    overflow-wrap: anywhere;
  }
  .glyph {
    font-weight: var(--sp-weight-semibold);
  }
  .cell.done {
    border-color: var(--sp-status-ok);
  }
  .cell.done .glyph {
    color: var(--sp-status-ok);
  }
  .cell.failed {
    border-color: var(--sp-status-danger);
  }
  .cell.failed .glyph {
    color: var(--sp-status-danger);
  }
  .cell.uncertain {
    border-color: var(--sp-status-warn);
  }
  .cell.uncertain .glyph {
    color: var(--sp-status-warn);
  }
  .cell.none {
    border-style: dashed;
    border-color: var(--sp-status-neutral);
  }
  .cell.none .glyph,
  .cell.pending .glyph {
    color: var(--sp-status-neutral);
  }
  .small {
    display: inline-flex;
    gap: var(--sp-space-0-5);
    font-size: var(--sp-text-xs);
  }
  .s {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 0.875rem;
    height: 0.875rem;
    border-radius: var(--sp-radius-1);
  }
  .s.done {
    color: var(--sp-status-ok);
  }
  .s.failed {
    color: var(--sp-status-danger);
  }
  .s.uncertain {
    color: var(--sp-status-warn);
  }
  .s.none,
  .s.pending {
    color: var(--sp-status-neutral);
  }
</style>
