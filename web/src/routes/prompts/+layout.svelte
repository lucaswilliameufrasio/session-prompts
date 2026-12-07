<script lang="ts">
  import { goto } from "$app/navigation"
  import { page } from "$app/state"
  import { tick, type Snippet } from "svelte"
  import { api, ApiError } from "#lib/api.ts"
  import Badge from "#lib/components/Badge.svelte"
  import EmptyState from "#lib/components/EmptyState.svelte"
  import Icon from "#lib/components/Icon.svelte"
  import Kbd from "#lib/components/Kbd.svelte"
  import Message from "#lib/components/Message.svelte"
  import { ago, isStale, middle, priority, shortAge, taskIndex, type TaskFacts } from "#lib/format.ts"
  import { useShortcut } from "#lib/keyboard/registry.svelte.ts"
  import { changes, ui } from "#lib/state.svelte.ts"
  import type { PromptSummary } from "#lib/types.ts"

  let { children }: { children: Snippet } = $props()

  type Chip = "ready" | "blocked" | "unknown" | "stale" | "conflict"
  const CHIPS: { key: Chip; label: string; glyph: string }[] = [
    { key: "ready", label: "Ready", glyph: "●" },
    { key: "blocked", label: "Blocked", glyph: "◆" },
    { key: "unknown", label: "Unknown", glyph: "○" },
    { key: "stale", label: "Stale", glyph: "◌" },
    { key: "conflict", label: "Conflicts", glyph: "⇄" },
  ]

  const params = $derived(page.url.searchParams)
  const project = $derived(params.get("project") ?? "")
  const status = $derived((params.get("status") ?? "active") as "active" | "archived" | "all")
  const chips = $derived(new Set((params.get("f") ?? "").split(",").filter(Boolean) as Chip[]))
  const urlQuery = $derived(params.get("q") ?? "")
  const selectedId = $derived(page.params.id ? Number(page.params.id) : null)
  const onList = $derived(page.url.pathname === "/prompts" || page.url.pathname === "/prompts/")

  let query = $state("")
  let rows = $state<PromptSummary[] | null>(null)
  let error = $state<string | null>(null)
  let showSkeleton = $state(false)
  let slow = $state(false)
  let search: HTMLInputElement | undefined = $state()
  let listEl: HTMLUListElement | undefined = $state()
  let cursor = $state(-1)

  $effect(() => {
    query = urlQuery
  })

  const tasks = $derived(taskIndex(ui.health.next))

  function facts(p: PromptSummary): TaskFacts | undefined {
    return tasks.get(p.task_key)
  }

  async function load() {
    const qs = new URLSearchParams()
    if (urlQuery) qs.set("q", urlQuery)
    if (project) qs.set("project", project)
    qs.set("status", status)
    error = null
    const skeletonTimer = setTimeout(() => (showSkeleton = true), 200)
    const slowTimer = setTimeout(() => (slow = true), 5000)
    try {
      rows = await api.get<PromptSummary[]>(`/api/prompts?${qs}`)
    } catch (e) {
      error = (e as ApiError).message
    } finally {
      clearTimeout(skeletonTimer)
      clearTimeout(slowTimer)
      showSkeleton = false
      slow = false
    }
  }

  $effect(() => {
    void [urlQuery, project, status, changes.stamp]
    void load()
  })

  function rank(p: PromptSummary): number {
    if (p.in_conflict) return 0
    const f = facts(p)
    if (f?.state === "ready") return isStale(f.ageSeconds) ? 2 : 1
    if (f?.state === "blocked") return 3
    if (f?.state === "other") return 5
    return 4
  }

  function matches(p: PromptSummary): boolean {
    if (chips.size === 0) return true
    const f = facts(p)
    const statusChips = [...chips].filter((c) => c === "ready" || c === "blocked" || c === "unknown")
    if (statusChips.length > 0) {
      const s = f?.state ?? "unknown"
      if (!statusChips.includes(s === "other" ? "unknown" : s)) return false
    }
    if (chips.has("stale") && !isStale(f?.ageSeconds ?? null)) return false
    if (chips.has("conflict") && !p.in_conflict) return false
    return true
  }

  const visible = $derived(
    (rows ?? []).filter(matches).sort((a, b) => rank(a) - rank(b) || (a.priority ?? 9) - (b.priority ?? 9) || a.id - b.id),
  )
  const conflicted = $derived(visible.filter((p) => p.in_conflict))
  const others = $derived(visible.filter((p) => !p.in_conflict))
  const ordered = $derived([...conflicted, ...others])
  const chipCount = (c: Chip) => (rows ?? []).filter((p) => {
    const f = facts(p)
    if (c === "conflict") return p.in_conflict
    if (c === "stale") return isStale(f?.ageSeconds ?? null)
    const s = f?.state ?? "unknown"
    return (s === "other" ? "unknown" : s) === c
  }).length

  function setParam(key: string, value: string | null) {
    const url = new URL(page.url.href)
    url.pathname = page.url.pathname
    if (value === null || value === "") url.searchParams.delete(key)
    else url.searchParams.set(key, value)
    void goto(url.pathname + url.search, { replace: true, reset: false })
  }

  let debounce: ReturnType<typeof setTimeout> | undefined
  function onSearch() {
    clearTimeout(debounce)
    debounce = setTimeout(() => setParam("q", query.trim() || null), 120)
  }

  function toggleChip(c: Chip) {
    const next = new Set(chips)
    if (next.has(c)) next.delete(c)
    else next.add(c)
    setParam("f", [...next].join(",") || null)
  }

  function clearAll() {
    setParam("f", null)
  }

  function rowHref(p: PromptSummary): string {
    return `/prompts/${p.id}${page.url.search}`
  }

  function focusRow(i: number) {
    if (ordered.length === 0) return
    cursor = Math.max(0, Math.min(i, ordered.length - 1))
    void tick().then(() => listEl?.querySelectorAll<HTMLAnchorElement>("a.row")[cursor]?.focus())
  }

  function currentIndex(): number {
    const el = document.activeElement
    const links = listEl ? [...listEl.querySelectorAll("a.row")] : []
    const at = links.indexOf(el as Element)
    if (at >= 0) return at
    if (selectedId !== null) return ordered.findIndex((p) => p.id === selectedId)
    return cursor
  }

  const listVisible = () => onList || window.matchMedia("(min-width: 1280px)").matches

  useShortcut("search", () => {
    if (!listVisible()) return false
    search?.focus()
  })
  useShortcut("down", () => {
    if (!listVisible()) return false
    focusRow(currentIndex() + 1)
  })
  useShortcut("up", () => {
    if (!listVisible()) return false
    focusRow(currentIndex() - 1)
  })
  useShortcut("open", () => {
    const p = ordered[currentIndex()]
    if (!p || !listVisible()) return false
    void goto(rowHref(p))
  })
  useShortcut("launch", () => {
    const p = ordered[currentIndex()]
    if (!p || !onList) return false
    void goto(`/prompts/${p.id}/launch${page.url.search}`)
  })
  useShortcut("escape", () => {
    if (document.activeElement === search) {
      if (query) {
        query = ""
        setParam("q", null)
      } else {
        search?.blur()
        focusRow(Math.max(cursor, 0))
      }
      return
    }
    return false
  })
</script>

<div class="prompts" class:detail-open={!onList}>
  <section class="list" aria-labelledby="prompts-h">
    <div class="head">
      <div class="title">
        <h1 id="prompts-h" data-focus-heading={onList ? "" : undefined}>Prompts</h1>
        <span class="faint">{rows === null ? "" : ordered.length === 1 ? "1 prompt" : `${ordered.length} prompts`}</span>
      </div>
      <div class="actions">
        <a class="btn secondary sm" href="/prompts/new"><Icon name="plus" size={14} />New</a>
        <a class="btn secondary sm" href="/prompts/new?mode=batch">Import batch</a>
        <button type="button" class="btn ghost sm wide-only" onclick={() => (ui.overlay = "palette")} aria-label="Command palette"><Kbd combo="mod+k" /></button>
        <button type="button" class="btn ghost sm wide-only" onclick={() => (ui.overlay = "help")} aria-label="Keyboard shortcuts"><Kbd combo="?" /></button>
      </div>
    </div>
    <div class="searchbox">
      <span class="si" aria-hidden="true"><Icon name="search" size={14} /></span>
      <label class="visually-hidden" for="prompt-search">Search prompts</label>
      <input
        id="prompt-search"
        type="search"
        class="input"
        placeholder="Search title, task ref, prompt…"
        bind:this={search}
        bind:value={query}
        oninput={onSearch} />
      {#if query}
        <button type="button" class="btn ghost icon-btn clear" aria-label="Clear search" onclick={() => { query = ""; setParam("q", null); search?.focus() }}><Icon name="x" size={14} /></button>
      {:else}
        <span class="hint"><Kbd combo="/" /></span>
      {/if}
    </div>
    <div class="filters">
      <div class="chips" role="group" aria-label="Status filter">
        {#each [["active", "Active"], ["archived", "▫ Archived"], ["all", "All"]] as [value, label] (value)}
          <a class="chip" href="?{new URLSearchParams({ ...Object.fromEntries(params), status: value })}" aria-current={status === value ? "page" : undefined} data-sveltekit-replacestate data-sveltekit-reset="false">{label}</a>
        {/each}
      </div>
      <div class="chips" role="group" aria-label="Task filters">
        {#each CHIPS as c (c.key)}
          <button type="button" class="chip" aria-pressed={chips.has(c.key)} onclick={() => toggleChip(c.key)}>
            {#if chips.has(c.key)}<span aria-hidden="true">{c.glyph}</span>{/if}{c.label}<span class="count">{chipCount(c.key)}</span>
          </button>
        {/each}
        {#if chips.size > 0}<button type="button" class="link clearall" onclick={clearAll}>Clear all</button>{/if}
      </div>
    </div>

    {#if error}
      <div class="pad"><Message role="alert">{error} <button type="button" class="link" onclick={() => void load()}>Retry</button></Message></div>
    {:else if rows === null}
      {#if showSkeleton}
        <div aria-busy="true" aria-label="Loading prompts">{#each { length: 6 } as _, i (i)}<div class="skeleton"><span></span><span></span></div>{/each}</div>
        {#if slow}<p class="pad muted">Still loading… The local server may be busy. <button type="button" class="link" onclick={() => void load()}>Retry</button></p>{/if}
      {/if}
    {:else if rows.length === 0 && !urlQuery && status === "active" && !project}
      <EmptyState title="No saved prompts yet" icon="file">
        Prompts are reviewed instructions for one task. Draft them with Generate, then import the reviewed batch, or start a session now without saving one.
        {#snippet actions()}
          <a class="btn primary" href="/prompts/new?mode=batch">Import batch</a>
          <a class="btn secondary" href="/prompts/new">New prompt</a>
          <a class="btn secondary" href="/start">Start now</a>
        {/snippet}
      </EmptyState>
    {:else if ordered.length === 0}
      <EmptyState title={urlQuery ? `No prompts match '${urlQuery}'` : "No prompts match these filters"} icon="search">
        {status === "archived" ? "Showing archived prompts only." : status === "all" ? "Showing active and archived prompts." : "Archived prompts are hidden; choose All to include them."}
        {#snippet actions()}
          {#if urlQuery}<button type="button" class="btn secondary" onclick={() => { query = ""; setParam("q", null) }}>Clear search</button>{/if}
          {#if chips.size > 0}<button type="button" class="btn secondary" onclick={clearAll}>Clear filters</button>{/if}
        {/snippet}
      </EmptyState>
    {:else}
      <ul class="rows" bind:this={listEl} aria-label="Prompts">
        {#each ordered as p, i (p.id)}
          {#if i === 0 && conflicted.length > 0}
            <li class="group" role="presentation">Conflicts <span class="faint">{conflicted.length}</span></li>
          {/if}
          {#if i === conflicted.length}
            <li class="group" role="presentation">{status === "archived" ? "Archived" : "All prompts"} <span class="faint">{others.length}</span></li>
          {/if}
          {@const f = facts(p)}
          <li>
            <a
              class="row"
              class:cursor={selectedId === p.id}
              class:archived={p.status === "archived"}
              href={rowHref(p)}
              aria-current={selectedId === p.id ? "page" : undefined}
             
              onfocus={() => (cursor = i)}>
              <span class="l1">
                {#if p.status === "archived"}
                  <Badge kind="archived" />
                {:else if f?.state === "ready"}
                  <Badge kind="ready" />
                {:else if f?.state === "blocked"}
                  <Badge kind="blocked" />
                {:else if f?.state === "other"}
                  <Badge kind="other" label={f.status} />
                {:else}
                  <Badge kind="unknown" />
                {/if}
                {#if f && isStale(f.ageSeconds)}<Badge kind="stale" label="stale · {shortAge(f.ageSeconds)}" />{/if}
                <span class="id mono">#{p.id}</span>
                <span class="t">{p.title ?? "(untitled)"}</span>
                {#if p.priority !== null}<span class="pri mono">{priority(p.priority)}</span>{/if}
                {#if p.launched_at}<span class="when">launched {ago(p.launched_at)}</span>{/if}
              </span>
              <span class="l2">
                <span class="ref mono" title={p.task_key}>{middle(p.task_key, 44)}</span>
                <span class="faint" aria-hidden="true">·</span>
                {#if p.checkout}
                  <span class="co mono" title={p.checkout}>{middle(p.checkout, 36)}</span>
                {:else}
                  <Badge kind="blocked" label="checkout unresolved" />
                {/if}
                {#if p.in_conflict}<Badge kind="conflict" label="conflict" />{/if}
              </span>
            </a>
          </li>
        {/each}
      </ul>
      <p class="keyhint" aria-hidden="true">
        <Kbd combo="j" /><Kbd combo="k" /> move <Kbd combo="enter" /> open <Kbd combo="l" /> launch <Kbd combo="/" /> search <Kbd combo="?" /> help
      </p>
    {/if}
  </section>
  <div class="detail">
    {@render children()}
  </div>
</div>

<style>
  .prompts {
    display: grid;
    grid-template-columns: minmax(26.25rem, 1fr) minmax(var(--sp-detail-min), 50%);
    min-height: 100vh;
  }
  .list {
    min-width: 0;
    border-right: var(--sp-border-width) solid var(--sp-border);
    display: flex;
    flex-direction: column;
  }
  .detail {
    min-width: 0;
    background: var(--sp-bg-panel);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: var(--sp-space-2);
    padding: var(--sp-space-4) var(--sp-space-4) var(--sp-space-3);
  }
  .title {
    display: flex;
    align-items: baseline;
    gap: var(--sp-space-2);
  }
  .searchbox {
    position: relative;
    margin: 0 var(--sp-space-4);
  }
  .searchbox .input {
    padding-left: var(--sp-space-8);
    padding-right: var(--sp-space-8);
  }
  .si {
    position: absolute;
    left: var(--sp-space-3);
    top: 50%;
    transform: translateY(-50%);
    color: var(--sp-text-tertiary);
    display: flex;
  }
  .hint,
  .clear {
    position: absolute;
    right: var(--sp-space-1-5);
    top: 50%;
    transform: translateY(-50%);
  }
  .filters {
    display: flex;
    flex-direction: column;
    gap: var(--sp-space-2);
    padding: var(--sp-space-3) var(--sp-space-4);
    border-bottom: var(--sp-border-width) solid var(--sp-border-subtle);
  }
  .clearall {
    font-size: var(--sp-text-sm);
    flex: none;
  }
  .pad {
    padding: var(--sp-space-3) var(--sp-space-4);
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    flex: 1;
  }
  .group {
    position: sticky;
    top: 0;
    z-index: var(--sp-z-sticky);
    display: flex;
    align-items: center;
    gap: var(--sp-space-2);
    height: 1.75rem;
    padding: 0 var(--sp-space-4);
    background: var(--sp-bg-canvas);
    font-size: var(--sp-text-sm);
    font-weight: var(--sp-weight-semibold);
    border-bottom: var(--sp-border-width) solid var(--sp-border-subtle);
  }
  .row {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: var(--sp-space-0-5);
    min-height: 3.25rem;
    padding: var(--sp-space-1) var(--sp-space-4);
    color: var(--sp-text-primary);
    text-decoration: none;
    border-bottom: var(--sp-border-width) solid var(--sp-border-subtle);
    scroll-margin-block: 1.75rem;
  }
  .row:hover {
    background: var(--sp-bg-raised);
    color: var(--sp-text-primary);
  }
  .row[aria-current="page"] {
    background: var(--sp-bg-pressed);
  }
  .row:focus-visible {
    outline-offset: calc(-1 * var(--sp-focus-width));
  }
  .l1,
  .l2 {
    display: flex;
    align-items: center;
    gap: var(--sp-space-2);
    min-width: 0;
  }
  .id {
    color: var(--sp-text-tertiary);
    flex: none;
  }
  .t {
    flex: 1;
    min-width: 0;
    font-weight: var(--sp-weight-medium);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .archived .t {
    color: var(--sp-text-secondary);
  }
  .pri {
    font-size: var(--sp-text-xs);
    color: var(--sp-text-secondary);
    flex: none;
  }
  .when {
    font-size: var(--sp-text-xs);
    color: var(--sp-text-tertiary);
    flex: none;
  }
  .l2 {
    padding-left: 0;
  }
  .ref {
    color: var(--sp-text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .co {
    color: var(--sp-text-tertiary);
    white-space: nowrap;
    overflow: hidden;
    min-width: 0;
  }
  .keyhint {
    position: sticky;
    bottom: 0;
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-space-1);
    align-items: center;
    margin: 0;
    padding: var(--sp-space-2) var(--sp-space-4);
    background: var(--sp-bg-canvas);
    border-top: var(--sp-border-width) solid var(--sp-border-subtle);
    font-size: var(--sp-text-xs);
    color: var(--sp-text-tertiary);
  }
  @media (max-width: 1279px) {
    .prompts {
      grid-template-columns: minmax(0, 1fr);
    }
    .detail {
      display: none;
    }
    .detail-open .list {
      display: none;
    }
    .detail-open .detail {
      display: block;
    }
    .list {
      border-right: 0;
    }
  }
  @media (max-width: 959px) {
    .wide-only {
      display: none;
    }
    .keyhint {
      display: none;
    }
    .prompts {
      min-height: calc(100vh - var(--sp-topbar-height));
    }
  }
  @media (max-width: 639px) {
    .when,
    .pri {
      display: none;
    }
  }
</style>
