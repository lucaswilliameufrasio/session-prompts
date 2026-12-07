<script lang="ts">
  import { chars, lines } from "#lib/format.ts"
  let {
    value = $bindable(""),
    readonly = false,
    id = "prompt-body",
    label = "Prompt",
    meta = "",
    dirty = false,
    invalid = false,
    describedby,
  }: { value?: string; readonly?: boolean; id?: string; label?: string; meta?: string; dirty?: boolean; invalid?: boolean; describedby?: string } = $props()
  const count = $derived(Math.max(1, value.split("\n").length))
  let gutter: HTMLDivElement | undefined = $state()
  let area: HTMLTextAreaElement | undefined = $state()
  function sync() {
    if (gutter && area) {
      gutter.scrollTop = area.scrollTop
    }
  }
</script>

<div class="editor">
  <div class="strip">
    <label for={id}>{label}</label>
    <span class="meta">{meta}{meta ? " · " : ""}{chars(value)} chars · {lines(value)} lines</span>
    {#if dirty}<span class="dirty"><span aria-hidden="true">●</span> Unsaved changes</span>{/if}
  </div>
  <div class="box" class:invalid class:readonly>
    <div class="gutter mono" aria-hidden="true" bind:this={gutter}>
      {#each { length: count } as _, i (i)}<div>{i + 1}</div>{/each}
    </div>
    <textarea
      {id}
      bind:this={area}
      bind:value
      class="sp-mono"
      {readonly}
      spellcheck="false"
      dir="auto"
      wrap="off"
      rows={Math.min(Math.max(count, 8), 28)}
      aria-invalid={invalid}
      aria-describedby={describedby}
      onscroll={sync}></textarea>
  </div>
</div>

<style>
  .editor {
    max-inline-size: var(--sp-measure-code);
    min-width: 0;
  }
  .strip {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sp-space-2);
    margin-bottom: var(--sp-space-1-5);
  }
  label {
    font-size: var(--sp-text-sm);
    font-weight: var(--sp-weight-medium);
    color: var(--sp-text-secondary);
  }
  .meta {
    font-size: var(--sp-text-xs);
    color: var(--sp-text-tertiary);
  }
  .dirty {
    font-size: var(--sp-text-xs);
    color: var(--sp-status-warn);
  }
  .box {
    display: flex;
    background: var(--sp-bg-panel);
    border: var(--sp-border-width) solid var(--sp-border-control);
    border-radius: var(--sp-radius-3);
    overflow: hidden;
  }
  .box.readonly {
    border-color: var(--sp-border);
  }
  .box.invalid {
    border-color: var(--sp-status-danger);
  }
  .box:focus-within {
    outline: var(--sp-focus-width) solid var(--sp-focus-ring);
    outline-offset: var(--sp-focus-offset);
  }
  .gutter {
    flex: none;
    padding: var(--sp-space-3) var(--sp-space-2) var(--sp-space-3) var(--sp-space-3);
    text-align: right;
    color: var(--sp-text-tertiary);
    font-size: var(--sp-text-xs);
    line-height: var(--sp-text-sm-lh);
    overflow: hidden;
    user-select: none;
    border-right: var(--sp-border-width) solid var(--sp-border-subtle);
    min-width: 2.5rem;
  }
  textarea {
    flex: 1;
    min-width: 0;
    resize: vertical;
    border: 0;
    background: transparent;
    color: var(--sp-text-primary);
    padding: var(--sp-space-3) var(--sp-space-4);
    white-space: pre;
    tab-size: 2;
    max-height: 70vh;
    overflow: auto;
  }
  textarea:focus-visible {
    outline: none;
  }
</style>
