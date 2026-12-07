<script lang="ts">
  import { tick } from "svelte"
  import Kbd from "./Kbd.svelte"
  let {
    label,
    question,
    confirmLabel,
    onconfirm,
    danger = true,
    combo,
    armed = $bindable(false),
    busy = false,
  }: { label: string; question: string; confirmLabel: string; onconfirm: () => void; danger?: boolean; combo?: string; armed?: boolean; busy?: boolean } = $props()
  let cancelBtn: HTMLButtonElement | undefined = $state()
  let timer: ReturnType<typeof setTimeout> | undefined

  $effect(() => {
    if (armed) {
      void tick().then(() => cancelBtn?.focus())
      timer = setTimeout(() => (armed = false), 8000)
      return () => clearTimeout(timer)
    }
  })
</script>

{#if armed}
  <span class="confirm" role="group" aria-label={question}>
    <span class="q">{question}</span>
    <button type="button" class="btn {danger ? 'danger' : 'secondary'}" onclick={() => { armed = false; onconfirm() }} aria-busy={busy}>{confirmLabel}</button>
    <button type="button" class="btn ghost" bind:this={cancelBtn} onclick={() => (armed = false)}>Cancel</button>
  </span>
{:else}
  <button type="button" class="btn secondary" onclick={() => (armed = true)} aria-busy={busy}>{label}{#if combo}<Kbd {combo} />{/if}</button>
{/if}

<style>
  .confirm {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-space-2);
  }
  .q {
    font-weight: var(--sp-weight-medium);
  }
</style>
