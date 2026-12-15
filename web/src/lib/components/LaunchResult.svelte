<script lang="ts">
  import { absTime, ago, ladderFromReport, ladderFromRow, outcomeOf } from "#lib/format.ts"
  import type { LaunchPlan, LaunchReport, LaunchRow } from "#lib/types.ts"
  import CopyButton from "./CopyButton.svelte"
  import ProofLadder from "./ProofLadder.svelte"

  let { row, report = null, plan = null }: { row: LaunchRow; report?: LaunchReport | null; plan?: LaunchPlan | null } = $props()

  const cells = $derived(report ? ladderFromReport(report) : ladderFromRow(row))
  const outcome = $derived(outcomeOf(cells))
  const tab = $derived(report?.tabId ?? row.tab_id)
  const pane = $derived(report?.paneId ?? row.pane_id)
  const detail = $derived(report?.detail ?? row.detail ?? "")
  const harness = $derived(report?.harness ?? row.harness)
  const wsId = $derived(report?.workspaceId ?? row.workspace_id)
  const wsLabel = $derived(report?.workspaceLabel ?? row.workspace_label)
  const checkout = $derived(report?.checkout ?? row.checkout)
  const taskKeys = $derived((JSON.parse(row.task_keys || "[]") as string[]))
  let closed = $state(false)

  const headline = $derived(
    outcome === "confirmed"
      ? "✓ Session started"
      : outcome === "uncertain"
        ? "? Startup not confirmed"
        : outcome === "failed"
          ? "✕ Failed after the tab was created"
          : outcome === "pending"
            ? "◔ Launch in progress"
            : "– Nothing was created",
  )
  const inspect = $derived(pane ? [`herdr pane read ${pane} --lines 40`, `herdr pane process-info --pane ${pane}`, `herdr pane get ${pane}`] : [])
  const againHref = $derived(row.prompt_id !== null ? `/prompts/${row.prompt_id}/launch` : `/start?task=${encodeURIComponent(taskKeys[0] ?? "")}`)
</script>

<section class="result" aria-labelledby="outcome">
  <div role={outcome === "confirmed" || outcome === "pending" ? "status" : "alert"}>
    <h1 id="outcome" class="headline {outcome}" data-focus-heading tabindex="-1">{headline}</h1>
    <p class="lede">
      {#if outcome === "confirmed"}
        <code>{harness}</code> is running in <code>{wsLabel} ({wsId})</code>, tab <code>{tab}</code>, with the exact prompt.
      {:else if outcome === "uncertain"}
        The tab exists and the command was submitted, but the harness was not seen in the foreground with the exact prompt in time.
      {:else if outcome === "failed"}
        Tab <code>{tab}</code> exists. {detail}
      {:else if outcome === "pending"}
        This launch has not reported its last fact yet.
      {:else}
        No tab was created. {detail}
      {/if}
    </p>
  </div>

  <div class="block"><ProofLadder {cells} /></div>

  <dl class="facts block">
    <dt>Workspace</dt>
    <dd>{#if wsId}<code>{wsLabel} ({wsId})</code>{:else}<span class="faint">—</span>{/if}</dd>
    <dt>Tab</dt>
    <dd>{#if tab}<code>{tab}</code><CopyButton text={tab} iconOnly label="Copy tab ID" />{:else}<span class="faint">no tab</span>{/if}</dd>
    <dt>Pane</dt>
    <dd>{#if pane}<code>{pane}</code><CopyButton text={pane} iconOnly label="Copy pane ID" />{:else}<span class="faint">—</span>{/if}</dd>
    <dt>Checkout</dt>
    <dd><code>{checkout ?? "—"}</code></dd>
    <dt>Harness</dt>
    <dd><code>{harness}</code></dd>
    <dt>Model</dt>
    <dd>{#if row.model}<code>{row.model}</code>{:else}<span class="faint">harness default</span>{/if}</dd>
    <dt>Task</dt>
    <dd>{#each taskKeys as k (k)}<code>{k}</code>{/each}{#if row.prompt_id !== null}<a href="/prompts/{row.prompt_id}">prompt #{row.prompt_id}</a>{:else}<span class="faint">{row.mode} · no saved prompt</span>{/if}</dd>
    <dt>Detail</dt>
    <dd><span class="mono detail">{detail || "—"}</span></dd>
    {#if report?.notes.length}
      <dt>Notes</dt>
      <dd>{#each report.notes as n (n)}<span class="muted">{n}</span>{/each}</dd>
    {/if}
    <dt>Started</dt>
    <dd>{absTime(row.created_at)} <span class="faint">({ago(row.created_at)})</span></dd>
  </dl>

  {#if outcome === "uncertain" || outcome === "failed"}
    <section class="block" aria-labelledby="inspect-h">
      <h2 id="inspect-h">Inspect the existing tab. Do not launch again yet.</h2>
      <div class="cmds">
        {#each inspect as cmd (cmd)}
          <div class="cmd"><pre class="mono">$ {cmd}</pre><CopyButton text={cmd} iconOnly label="Copy command" /></div>
        {/each}
      </div>
      <p class="lede">
        If the harness is running, use the tab as is. If the shell shows an error, fix the cause and close tab <code>{tab}</code> yourself before launching again.
        No other tab was created.
      </p>
    </section>
  {/if}

  <div class="actions block">
    <a class="btn primary" href="/prompts">Back to prompts</a>
    {#if outcome === "confirmed" && pane}
      <CopyButton text={pane} label="Copy pane ID" what="Copied pane ID" />
    {/if}
    {#if outcome === "failed"}
      <label class="checkbox"><input type="checkbox" bind:checked={closed} /> I closed tab <code>{tab}</code></label>
      {#if closed}
        <a class="btn secondary" href={againHref}>Review again</a>
      {:else}
        <button type="button" class="btn secondary" disabled aria-describedby="again-reason">Review again</button>
        <span id="again-reason" class="helper">After closing tab {tab} yourself, you can launch again.</span>
      {/if}
    {/if}
    {#if outcome === "nothing"}
      <a class="btn secondary" href={againHref}>Fix and review again</a>
    {/if}
    {#if row.prompt_id !== null}<a class="btn ghost" href="/prompts/{row.prompt_id}">Prompt #{row.prompt_id}</a>{/if}
  </div>
</section>

<style>
  .result {
    max-width: 52rem;
  }
  .headline {
    font-size: var(--sp-text-2xl);
    line-height: var(--sp-text-2xl-lh);
    letter-spacing: var(--sp-tracking-tight);
  }
  .headline.confirmed {
    color: var(--sp-status-ok);
  }
  .headline.uncertain {
    color: var(--sp-status-warn);
  }
  .headline.failed {
    color: var(--sp-status-danger);
  }
  .headline.nothing,
  .headline.pending {
    color: var(--sp-status-neutral);
  }
  .block {
    margin-top: var(--sp-space-5);
  }
  .detail {
    white-space: pre-wrap;
  }
  .cmds {
    margin-top: var(--sp-space-2);
    padding: var(--sp-space-2) var(--sp-space-3);
    border: var(--sp-border-width) solid var(--sp-border);
    border-radius: var(--sp-radius-3);
    background: var(--sp-bg-panel);
  }
  .cmd {
    display: flex;
    align-items: center;
    gap: var(--sp-space-2);
  }
  .cmd pre {
    flex: 1;
    min-width: 0;
    margin: var(--sp-space-1) 0;
    overflow-x: auto;
  }
  h2 {
    font-size: var(--sp-text-lg);
  }
</style>
