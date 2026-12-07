<script lang="ts">
  import type { Snippet } from "svelte"
  let { tone = "danger", children, role }: { tone?: "danger" | "warn" | "ok" | "neutral"; children: Snippet; role?: "alert" | "status" } = $props()
  const glyph = { danger: "✕", warn: "◆", ok: "✓", neutral: "○" }
</script>

<div class="msg {tone}" {role}>
  <span class="g" aria-hidden="true">{glyph[tone]}</span>
  <div class="body">{@render children()}</div>
</div>

<style>
  .msg {
    display: flex;
    gap: var(--sp-space-2);
    align-items: flex-start;
    padding: var(--sp-space-2) var(--sp-space-3);
    border-radius: var(--sp-radius-2);
    color: var(--sp-text-primary);
  }
  .body {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .body :global(p) {
    margin: 0 0 var(--sp-space-1);
  }
  .danger {
    background: var(--sp-status-danger-subtle);
  }
  .danger .g {
    color: var(--sp-status-danger);
  }
  .warn {
    background: var(--sp-status-warn-subtle);
  }
  .warn .g {
    color: var(--sp-status-warn);
  }
  .ok {
    background: var(--sp-status-ok-subtle);
  }
  .ok .g {
    color: var(--sp-status-ok);
  }
  .neutral {
    background: var(--sp-status-neutral-subtle);
  }
  .neutral .g {
    color: var(--sp-status-neutral);
  }
</style>
