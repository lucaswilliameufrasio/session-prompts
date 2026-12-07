<script lang="ts">
  import { argvLine } from "#lib/format.ts"
  import CopyButton from "./CopyButton.svelte"
  let { argv, prompt, heading = "will run" }: { argv: string[]; prompt: string; heading?: string } = $props()
  let full = $state(false)
  const short = $derived("$ " + argvLine(argv, prompt))
  const exact = $derived(argvLine(argv, prompt, true))
</script>

<div class="argv">
  <div class="head">
    <span class="caption">{heading}</span>
    <CopyButton text={exact} label="Copy command" what="Copied command" />
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (scrollable region must be keyboard reachable, WCAG 2.1.1) -->
  <pre class="line" tabindex="0" role="region" aria-label="Command line">{short}</pre>
  <details bind:open={full}>
    <summary>{full ? "Hide full prompt" : "Show full prompt"}</summary>
    <pre class="prompt" dir="auto">{prompt}</pre>
  </details>
</div>

<style>
  .argv {
    border: var(--sp-border-width) solid var(--sp-border);
    border-radius: var(--sp-radius-3);
    background: var(--sp-bg-panel);
    padding: var(--sp-space-2) var(--sp-space-3) var(--sp-space-3);
    min-width: 0;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--sp-space-2);
  }
  .caption {
    font-size: var(--sp-text-xs);
    color: var(--sp-text-tertiary);
  }
  .line {
    margin: var(--sp-space-1) 0 var(--sp-space-2);
    overflow-x: auto;
    white-space: pre;
    padding: var(--sp-space-2);
    background: var(--sp-bg-raised);
    border-radius: var(--sp-radius-2);
  }
  summary {
    cursor: pointer;
    color: var(--sp-accent);
    font-size: var(--sp-text-sm);
    width: fit-content;
  }
  .prompt {
    margin: var(--sp-space-2) 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 24rem;
    overflow: auto;
    padding: var(--sp-space-2);
    background: var(--sp-bg-raised);
    border-radius: var(--sp-radius-2);
  }
</style>
