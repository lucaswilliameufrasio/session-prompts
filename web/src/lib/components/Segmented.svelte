<script lang="ts">
  interface Option {
    value: string
    label?: string
    disabled?: string | null
  }
  let {
    options,
    value = $bindable(""),
    label,
    id,
    disabled = false,
    describedby,
  }: { options: Option[]; value?: string; label: string; id?: string; disabled?: boolean; describedby?: string } = $props()
  let group: HTMLDivElement | undefined = $state()

  function move(e: KeyboardEvent) {
    const enabled = options.filter((o) => !o.disabled)
    const at = enabled.findIndex((o) => o.value === value)
    let next = -1
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      next = (at + 1) % enabled.length
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      next = (at - 1 + enabled.length) % enabled.length
    } else {
      return
    }
    e.preventDefault()
    const opt = enabled[next]
    if (opt && !disabled) {
      value = opt.value
      queueMicrotask(() => group?.querySelector<HTMLButtonElement>(`[data-value="${CSS.escape(opt.value)}"]`)?.focus())
    }
  }
</script>

<div class="seg" role="radiogroup" aria-label={label} {id} bind:this={group} onkeydown={move} tabindex="-1" aria-describedby={describedby}>
  {#each options as o (o.value)}
    <button
      type="button"
      role="radio"
      data-value={o.value}
      aria-checked={value === o.value}
      tabindex={value === o.value || (!value && o === options.find((x) => !x.disabled)) ? 0 : -1}
      disabled={disabled || !!o.disabled}
      title={o.disabled ?? undefined}
      onclick={() => (value = o.value)}
      ><span class="check" aria-hidden="true">{value === o.value ? "✓" : ""}</span>{o.label ?? o.value}{#if o.disabled}<span aria-hidden="true"> ⌀</span>{/if}</button>
  {/each}
</div>

<style>
  .seg {
    display: inline-flex;
    flex-wrap: wrap;
    border: var(--sp-border-width) solid var(--sp-border-control);
    border-radius: var(--sp-radius-2);
    overflow: hidden;
    max-width: 100%;
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-space-1);
    height: var(--sp-control-height);
    padding: 0 var(--sp-space-3);
    border: 0;
    border-right: var(--sp-border-width) solid var(--sp-border);
    background: transparent;
    color: var(--sp-text-secondary);
    font: inherit;
    font-weight: var(--sp-weight-medium);
    cursor: pointer;
  }
  button:last-child {
    border-right: 0;
  }
  button:hover:not(:disabled) {
    background: var(--sp-bg-raised);
  }
  button[aria-checked="true"] {
    background: var(--sp-bg-pressed);
    color: var(--sp-text-primary);
  }
  button:disabled {
    cursor: not-allowed;
    color: var(--sp-text-tertiary);
  }
  button:focus-visible {
    outline-offset: calc(-1 * var(--sp-focus-width));
  }
  .check {
    color: var(--sp-status-ok);
    min-width: 0.5rem;
  }
</style>
