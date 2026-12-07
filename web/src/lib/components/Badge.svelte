<script lang="ts">
  import { GLYPH } from "#lib/format.ts"
  type Kind = "ready" | "blocked" | "unknown" | "stale" | "conflict" | "archived" | "ok" | "uncertain" | "failed" | "none" | "other"
  let { kind, label, title }: { kind: Kind; label?: string; title?: string } = $props()
  const glyph: Record<Kind, string> = {
    ready: GLYPH.ready,
    blocked: GLYPH.blocked,
    unknown: GLYPH.unknown,
    stale: GLYPH.stale,
    conflict: GLYPH.conflict,
    archived: GLYPH.archived,
    ok: GLYPH.ok,
    uncertain: GLYPH.uncertain,
    failed: GLYPH.failed,
    none: GLYPH.none,
    other: GLYPH.unknown,
  }
  const tone: Record<Kind, string> = {
    ready: "ok",
    ok: "ok",
    blocked: "warn",
    stale: "warn",
    conflict: "warn",
    uncertain: "warn",
    failed: "danger",
    unknown: "neutral",
    archived: "neutral",
    none: "neutral",
    other: "neutral",
  }
</script>

<span class="badge {tone[kind]}" {title}><span class="g" aria-hidden="true">{glyph[kind]}</span>{label ?? kind}</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-space-1);
    height: 1.25rem;
    padding: 0 var(--sp-space-1-5);
    border-radius: var(--sp-radius-1);
    font-size: var(--sp-text-sm);
    font-weight: var(--sp-weight-medium);
    line-height: 1;
    white-space: nowrap;
    flex: none;
  }
  .g {
    font-size: var(--sp-text-xs);
  }
  .ok {
    color: var(--sp-status-ok);
    background: var(--sp-status-ok-subtle);
  }
  .warn {
    color: var(--sp-status-warn);
    background: var(--sp-status-warn-subtle);
  }
  .danger {
    color: var(--sp-status-danger);
    background: var(--sp-status-danger-subtle);
  }
  .neutral {
    color: var(--sp-status-neutral);
    background: var(--sp-status-neutral-subtle);
  }
</style>
