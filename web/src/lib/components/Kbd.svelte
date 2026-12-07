<script lang="ts">
  import { displayKeys } from "#lib/keyboard/registry.svelte.ts"
  let { combo }: { combo: string } = $props()
</script>

<span class="kbds">{#each displayKeys(combo) as k, i (i)}<kbd>{k}</kbd>{/each}</span>

<style>
  .kbds {
    display: inline-flex;
    gap: var(--sp-space-0-5);
    flex: none;
  }
  kbd {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.125rem;
    height: 1.125rem;
    padding: 0 var(--sp-space-1);
    font-family: var(--sp-font-mono);
    font-size: var(--sp-text-xs);
    font-weight: var(--sp-weight-medium);
    line-height: 1;
    color: var(--sp-text-secondary);
    background: var(--sp-bg-raised);
    border: var(--sp-border-width) solid var(--sp-border);
    border-radius: var(--sp-radius-1);
  }
</style>
