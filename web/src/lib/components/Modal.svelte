<script lang="ts">
  import type { Snippet } from "svelte"
  import { ui } from "#lib/state.svelte.ts"
  let { open = $bindable(false), title, children, wide = false }: { open?: boolean; title: string; children: Snippet; wide?: boolean } = $props()
  let dialog: HTMLDialogElement | undefined = $state()
  let trigger: HTMLElement | null = null
  const headingId = `m-${Math.random().toString(36).slice(2)}`

  $effect(() => {
    if (!dialog) {
      return
    }
    if (open && !dialog.open) {
      trigger = document.activeElement as HTMLElement | null
      dialog.showModal()
      ui.overlay = ui.overlay === "none" ? "modal" : ui.overlay
      const first = dialog.querySelector<HTMLElement>("input, textarea, select")
      ;(first ?? dialog.querySelector<HTMLElement>("h2"))?.focus()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  })

  function onclose() {
    open = false
    if (ui.overlay === "modal" || ui.overlay === "help") {
      ui.overlay = "none"
    }
    trigger?.focus()
  }
</script>

<dialog bind:this={dialog} class:wide aria-labelledby={headingId} {onclose}>
  <div class="head">
    <h2 id={headingId} tabindex="-1">{title}</h2>
    <button type="button" class="btn ghost sm" onclick={() => (open = false)}>Close <span class="esc">Esc</span></button>
  </div>
  {@render children()}
</dialog>

<style>
  dialog {
    width: min(35rem, calc(100vw - 2rem));
    max-height: calc(100vh - 4rem);
    overflow: auto;
    padding: var(--sp-space-4) var(--sp-space-5) var(--sp-space-5);
    background: var(--sp-bg-panel);
    color: var(--sp-text-primary);
    border: var(--sp-border-width) solid var(--sp-border);
    border-radius: var(--sp-radius-4);
    box-shadow: var(--sp-shadow-modal);
  }
  dialog.wide {
    width: min(56rem, calc(100vw - 2rem));
  }
  dialog::backdrop {
    background: var(--sp-bg-overlay);
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--sp-space-3);
    margin-bottom: var(--sp-space-3);
  }
  h2 {
    margin: 0;
    font-size: var(--sp-text-lg);
    line-height: var(--sp-text-lg-lh);
  }
  .esc {
    font-size: var(--sp-text-xs);
    color: var(--sp-text-tertiary);
  }
</style>
