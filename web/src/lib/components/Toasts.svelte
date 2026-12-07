<script lang="ts">
  import { ui, dismissToast } from "#lib/state.svelte.ts"
</script>

<div class="toasts" aria-live="polite">
  {#each ui.toasts as t (t.id)}
    <div class="toast">
      <span>{t.text}</span>
      {#if t.action}
        <button type="button" class="link" onclick={() => { t.action?.run(); dismissToast(t.id) }}>{t.action.label}</button>
      {/if}
      <button type="button" class="btn ghost icon-btn" aria-label="Dismiss" onclick={() => dismissToast(t.id)}>✕</button>
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    right: var(--sp-space-4);
    bottom: var(--sp-space-4);
    z-index: var(--sp-z-toast);
    display: flex;
    flex-direction: column;
    gap: var(--sp-space-2);
    max-width: calc(100vw - 2rem);
  }
  .toast {
    display: flex;
    align-items: center;
    gap: var(--sp-space-3);
    padding: var(--sp-space-2) var(--sp-space-2) var(--sp-space-2) var(--sp-space-3);
    background: var(--sp-bg-panel);
    border: var(--sp-border-width) solid var(--sp-border);
    border-radius: var(--sp-radius-3);
    box-shadow: var(--sp-shadow-float);
    animation: enter var(--sp-duration-regular) var(--sp-ease-out);
  }
  @keyframes enter {
    from {
      opacity: 0;
      transform: translateY(var(--sp-shift-enter));
    }
  }
</style>
