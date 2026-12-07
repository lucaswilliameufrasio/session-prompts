<script lang="ts">
  import { SCOPE_LABEL, SHORTCUTS, type Scope } from "#lib/keyboard/registry.svelte.ts"
  import { ui } from "#lib/state.svelte.ts"
  import Kbd from "./Kbd.svelte"
  import Modal from "./Modal.svelte"
  let filter = $state("")
  let open = $state(false)
  $effect(() => {
    open = ui.overlay === "help"
  })
  $effect(() => {
    if (!open && ui.overlay === "help") {
      ui.overlay = "none"
    }
  })
  const scopes: Scope[] = ["global", "lists", "detail", "editor", "forms"]
  const shown = $derived(SHORTCUTS.filter((s) => s.label.toLowerCase().includes(filter.trim().toLowerCase())))
</script>

<Modal bind:open title="Keyboard shortcuts" wide>
  <div class="field">
    <label for="help-filter">Filter shortcuts</label>
    <input id="help-filter" class="input" bind:value={filter} />
  </div>
  <p class="helper note">Single-key shortcuts are ignored while you type in a field, except Esc, Ctrl/⌘+K, Ctrl/⌘+Enter and Ctrl/⌘+S.</p>
  <div class="cols">
    {#each scopes as scope (scope)}
      {@const list = shown.filter((s) => s.scope === scope)}
      {#if list.length > 0}
        <section>
          <h3>{SCOPE_LABEL[scope]}</h3>
          <dl>
            {#each list as s (s.id)}
              <div class="row">
                <dt>{s.label}</dt>
                <dd>{#each s.combos as c, i (c)}{#if i > 0}<span class="or">or</span>{/if}<Kbd combo={c} />{/each}</dd>
              </div>
            {/each}
          </dl>
        </section>
      {/if}
    {/each}
  </div>
</Modal>

<style>
  .note {
    margin: var(--sp-space-2) 0 var(--sp-space-3);
  }
  .cols {
    columns: 2 18rem;
    column-gap: var(--sp-space-6);
  }
  section {
    break-inside: avoid;
    margin-bottom: var(--sp-space-4);
  }
  h3 {
    font-size: var(--sp-text-sm);
    margin-bottom: var(--sp-space-1);
  }
  dl {
    margin: 0;
  }
  .row {
    display: flex;
    justify-content: space-between;
    gap: var(--sp-space-3);
    padding: var(--sp-space-1) 0;
    border-bottom: var(--sp-border-width) solid var(--sp-border-subtle);
  }
  dt {
    color: var(--sp-text-secondary);
  }
  dd {
    margin: 0;
    display: flex;
    gap: var(--sp-space-1);
    align-items: center;
  }
  .or {
    font-size: var(--sp-text-xs);
    color: var(--sp-text-tertiary);
  }
</style>
