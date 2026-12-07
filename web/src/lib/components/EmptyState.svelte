<script lang="ts">
  import type { Snippet } from "svelte"
  import Icon, { type IconName } from "./Icon.svelte"
  let { icon = "list", title, children, actions }: { icon?: IconName; title: string; children?: Snippet; actions?: Snippet } = $props()
</script>

<section class="empty">
  <span class="i"><Icon name={icon} /></span>
  <h2>{title}</h2>
  {#if children}<p>{@render children()}</p>{/if}
  {#if actions}<div class="actions">{@render actions()}</div>{/if}
</section>

<style>
  .empty {
    padding: var(--sp-space-6) var(--sp-space-4);
    max-inline-size: var(--sp-measure-prose);
  }
  .i {
    color: var(--sp-text-tertiary);
  }
  h2 {
    margin: var(--sp-space-2) 0 var(--sp-space-1);
    font-size: var(--sp-text-lg);
    line-height: var(--sp-text-lg-lh);
  }
  p {
    margin: 0 0 var(--sp-space-4);
    color: var(--sp-text-secondary);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-space-2);
  }
</style>
