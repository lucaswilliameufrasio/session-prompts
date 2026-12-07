<script lang="ts">
  import { goto } from "$app/navigation"
  import { page } from "$app/state"
  import { tick } from "svelte"
  import Badge from "#lib/components/Badge.svelte"
  import EmptyState from "#lib/components/EmptyState.svelte"
  import Kbd from "#lib/components/Kbd.svelte"
  import { isStale, priority, shortAge, taskIndex } from "#lib/format.ts"
  import { useShortcut } from "#lib/keyboard/registry.svelte.ts"
  import { refreshHealth, ui } from "#lib/state.svelte.ts"
  import type { NextItem } from "#lib/types.ts"

  $effect(() => {
    void refreshHealth()
  })

  const project = $derived(page.url.searchParams.get("project") ?? "")
  const next = $derived(ui.health.next)
  const index = $derived(taskIndex(next))
  const inProject = (i: NextItem) => !project || i.taskKey.startsWith(project + "#")
  const byFresh = (a: NextItem, b: NextItem) => Number(isStale(a.ageSeconds)) - Number(isStale(b.ageSeconds))

  const groups = $derived(
    next
      ? [
          { key: "ready", title: "Ready with a saved prompt", items: next.readyWithPrompts.filter(inProject).sort(byFresh) },
          { key: "noprompt", title: "Ready, no saved prompt", items: next.readyWithoutPrompts.filter(inProject).sort(byFresh) },
          { key: "blocked", title: "Blocked", items: next.blocked.filter(inProject) },
          { key: "unknown", title: "Unknown status", items: next.unknown.filter(inProject) },
          { key: "other", title: "Other statuses", items: next.other.filter(inProject) },
        ]
      : [],
  )
  const flat = $derived(groups.flatMap((g) => g.items))
  const conflictCount = $derived(next ? Object.keys(next.conflicts).length : 0)
  const readyTotal = $derived((groups[0]?.items.length ?? 0) + (groups[1]?.items.length ?? 0))
  let cursor = $state(-1)
  let listEl: HTMLDivElement | undefined = $state()

  function focusRow(i: number) {
    if (flat.length === 0) return
    cursor = Math.max(0, Math.min(i, flat.length - 1))
    void tick().then(() => listEl?.querySelectorAll<HTMLElement>("[data-row]")[cursor]?.focus())
  }

  function primaryHref(i: NextItem): string {
    return i.promptIds.length > 0 && i.status === "ready" ? `/prompts/${i.promptIds[0]}/launch` : i.promptIds.length > 0 ? `/prompts/${i.promptIds[0]}` : `/start?task=${encodeURIComponent(i.taskKey)}`
  }

  useShortcut("down", () => focusRow(cursor + 1))
  useShortcut("up", () => focusRow(cursor - 1))
  useShortcut("open", () => {
    const i = flat[cursor]
    if (!i) return false
    void goto(primaryHref(i))
  })
  useShortcut("launch", () => {
    const i = flat[cursor]
    if (!i || i.promptIds.length === 0 || i.status !== "ready") return false
    void goto(`/prompts/${i.promptIds[0]}/launch`)
  })
  useShortcut("start", () => {
    const i = flat[cursor]
    void goto(i ? `/start?task=${encodeURIComponent(i.taskKey)}` : "/start")
  })
</script>

<div class="page">
  <header class="page-head">
    <div>
      <h1 data-focus-heading>Ready work</h1>
      {#if next}
        <p class="lede">
          {#if next.oldestAgeSeconds === null}
            Task data: nothing synced yet.
          {:else}
            Task data: newest {shortAge(next.newestAgeSeconds)} old, oldest {shortAge(next.oldestAgeSeconds)} old
            {#if isStale(next.oldestAgeSeconds)}<Badge kind="stale" label="stale" />{/if}
          {/if}
          · refresh with <code>session-prompts sync &lt;ref|dir|gh:owner/repo&gt;</code>
        </p>
      {/if}
    </div>
  </header>

  {#if next === null}
    <div aria-busy="true">{#each { length: 4 } as _, i (i)}<div class="skeleton"><span></span><span></span></div>{/each}</div>
  {:else if flat.length === 0 && next.oldestAgeSeconds === null}
    <EmptyState title="No task data yet" icon="ready">
      Ready work comes from synced sources: GitHub issues, Markdown task folders, or recorded statuses. Sync with <code>session-prompts sync</code>, or save prompts first.
      {#snippet actions()}<a class="btn secondary" href="/settings">Settings</a><a class="btn secondary" href="/start">Start now</a>{/snippet}
    </EmptyState>
  {:else}
    {#if readyTotal === 0}
      <EmptyState title="Nothing is ready right now" icon="ready">
        {groups[2]?.items.length ?? 0} tasks are blocked and {groups[3]?.items.length ?? 0} have unknown status. Sync to refresh, or review the blockers.
      </EmptyState>
    {/if}
    <div bind:this={listEl}>
      {#each groups as g (g.key)}
        {#if g.items.length > 0}
          <section class="group" aria-labelledby="g-{g.key}">
            <h2 id="g-{g.key}" class="gh">{g.title} <span class="faint">{g.items.length}</span></h2>
            <ul>
              {#each g.items as item (item.taskKey)}
                {@const at = flat.indexOf(item)}
                <li class="row" class:cursor={cursor === at} data-row tabindex="-1" onfocus={() => (cursor = at)}>
                  <span class="pri mono">{priority(item.priority)}</span>
                  {#if g.key === "ready" || g.key === "noprompt"}<Badge kind="ready" />{:else if g.key === "blocked"}<Badge kind="blocked" />{:else if g.key === "unknown"}<Badge kind="unknown" />{:else}<Badge kind="other" label={item.status} />{/if}
                  {#if isStale(item.ageSeconds)}<Badge kind="stale" label="stale · {shortAge(item.ageSeconds)}" />{:else}<span class="faint small">{item.ageSeconds === null ? "never synced" : shortAge(item.ageSeconds)}</span>{/if}
                  <code class="ref" title={item.taskKey}>{item.taskKey}</code>
                  <span class="t">{item.title ?? ""}</span>
                  <span class="ids mono">{#each item.promptIds as id (id)}<a href="/prompts/{id}">#{id}</a> {/each}{#if item.promptIds.length === 0}<span class="faint">—</span>{/if}</span>
                  <span class="acts">
                    {#if g.key === "ready"}
                      <a class="btn secondary sm" href="/prompts/{item.promptIds[0]}/launch">Review <Kbd combo="l" /></a>
                    {:else if g.key === "noprompt"}
                      <a class="btn secondary sm" href="/start?task={encodeURIComponent(item.taskKey)}">Start now <Kbd combo="n" /></a>
                      <a class="btn ghost sm" href="/generate?refs={encodeURIComponent(item.taskKey)}">Generate prompt</a>
                    {/if}
                  </span>
                  {#if item.blockers.length > 0}
                    <span class="blockers">
                      {g.key === "blocked" ? "blocked by" : "why"}
                      {#each item.blockers as b (b)}
                        {@const bf = index.get(b)}
                        {#if bf}
                          <code>{b}</code>
                          {#if bf.state === "ready"}<Badge kind="ready" />{:else if bf.state === "blocked"}<Badge kind="blocked" />{:else if bf.state === "other"}<Badge kind="other" label={bf.status} />{:else}<Badge kind="unknown" label="status unknown" />{/if}
                        {:else}
                          <code>{b}</code>
                        {/if}
                      {/each}
                    </span>
                  {/if}
                </li>
              {/each}
            </ul>
          </section>
        {/if}
      {/each}
    </div>
    {#if conflictCount > 0}
      <p class="block"><Badge kind="conflict" label="{conflictCount} task{conflictCount === 1 ? '' : 's'} with competing prompts" /> <a href="/prompts?f=conflict">Open in Prompts</a></p>
    {/if}
  {/if}
</div>

<style>
  .group {
    margin-top: var(--sp-space-5);
  }
  .gh {
    font-size: var(--sp-text-sm);
    padding-bottom: var(--sp-space-1);
    border-bottom: var(--sp-border-width) solid var(--sp-border-subtle);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-space-1) var(--sp-space-2);
    min-height: var(--sp-row-height);
    padding: var(--sp-space-1) var(--sp-space-3);
    border-bottom: var(--sp-border-width) solid var(--sp-border-subtle);
  }
  .row:focus-visible {
    outline-offset: calc(-1 * var(--sp-focus-width));
  }
  .row.cursor {
    background: var(--sp-bg-pressed);
  }
  .pri {
    font-size: var(--sp-text-xs);
    color: var(--sp-text-secondary);
    min-width: 1.5rem;
  }
  .ref {
    color: var(--sp-text-secondary);
    max-width: 22rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .t {
    flex: 1 1 10rem;
    min-width: 0;
    font-weight: var(--sp-weight-medium);
  }
  .acts {
    display: flex;
    gap: var(--sp-space-2);
  }
  .blockers {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-space-1) var(--sp-space-2);
    align-items: center;
    padding-left: var(--sp-space-8);
    font-size: var(--sp-text-sm);
    color: var(--sp-text-secondary);
  }
  .block {
    margin-top: var(--sp-space-5);
  }
</style>
