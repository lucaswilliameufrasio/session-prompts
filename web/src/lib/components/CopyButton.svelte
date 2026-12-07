<script lang="ts">
  import { copyText } from "#lib/state.svelte.ts"
  import Icon from "./Icon.svelte"
  let { text, label = "Copy", what, iconOnly = false }: { text: string; label?: string; what?: string; iconOnly?: boolean } = $props()
  let done = $state(false)
  async function copy() {
    if (await copyText(text, what ?? "Copied")) {
      done = true
      setTimeout(() => (done = false), 1500)
    }
  }
</script>

{#if iconOnly}
  <button type="button" class="btn ghost icon-btn" aria-label={label} title={label} onclick={copy}><Icon name={done ? "ready" : "copy"} size={14} /></button>
{:else}
  <button type="button" class="btn ghost sm" onclick={copy}><Icon name={done ? "ready" : "copy"} size={14} />{done ? "Copied" : label}</button>
{/if}
