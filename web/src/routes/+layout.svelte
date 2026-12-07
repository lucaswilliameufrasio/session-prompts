<script lang="ts">
  import "../app.css"
  import { afterNavigate, goto } from "$app/navigation"
  import { page } from "$app/state"
  import { onMount, tick, type Snippet } from "svelte"
  import { api } from "#lib/api.ts"
  import HelpModal from "#lib/components/HelpModal.svelte"
  import Icon, { type IconName } from "#lib/components/Icon.svelte"
  import Kbd from "#lib/components/Kbd.svelte"
  import Palette from "#lib/components/Palette.svelte"
  import Toasts from "#lib/components/Toasts.svelte"
  import { isStale, shortAge } from "#lib/format.ts"
  import { dispatchKey, useShortcut } from "#lib/keyboard/registry.svelte.ts"
  import { lastProject, refreshHealth, saveProject, ui } from "#lib/state.svelte.ts"
  import type { ProjectSummary } from "#lib/types.ts"

  let { children }: { children: Snippet } = $props()
  let projects = $state<ProjectSummary[]>([])
  let menuOpen = $state(false)
  let projectSelect: HTMLSelectElement | undefined = $state()

  const project = $derived(page.url.searchParams.get("project") ?? "")
  const next = $derived(ui.health.next)
  const readyCount = $derived(next ? next.readyWithPrompts.length + next.readyWithoutPrompts.length : null)
  const promptCount = $derived(projects.reduce((n, p) => n + (project === "" || p.projectKey === project ? p.activePrompts : 0), 0))

  interface NavItem {
    href: string
    label: string
    icon: IconName
    count?: number | null
    combo: string
  }
  const nav = $derived<NavItem[]>([
    { href: "/prompts", label: "Prompts", icon: "list", count: promptCount, combo: "g p" },
    { href: "/ready", label: "Ready work", icon: "ready", count: readyCount, combo: "g r" },
    { href: "/start", label: "Start now", icon: "play", combo: "g s" },
    { href: "/generate", label: "Generate drafts", icon: "sparkle", combo: "g d" },
    { href: "/launches", label: "Launches", icon: "terminal", combo: "g l" },
    { href: "/settings", label: "Settings", icon: "settings", combo: "g ," },
  ])

  function current(href: string): boolean {
    const p = page.url.pathname
    return p === href || p.startsWith(href + "/")
  }

  function withProject(href: string): string {
    return project && (href === "/prompts" || href === "/ready") ? `${href}?project=${encodeURIComponent(project)}` : href
  }

  async function loadProjects() {
    try {
      projects = await api.get<ProjectSummary[]>("/api/projects")
    } catch {
      projects = []
    }
  }

  function chooseProject(value: string) {
    saveProject(value)
    const url = new URL(page.url.href)
    if (value) {
      url.searchParams.set("project", value)
    } else {
      url.searchParams.delete("project")
    }
    if (!url.pathname.startsWith("/prompts") && !url.pathname.startsWith("/ready")) {
      url.pathname = "/prompts"
    }
    void goto(url.pathname + url.search, { reset: false })
  }

  onMount(() => {
    void refreshHealth()
    void loadProjects()
    const saved = lastProject()
    if (saved && !page.url.searchParams.has("project") && page.url.pathname === "/prompts") {
      chooseProject(saved)
    }
  })

  afterNavigate((nav) => {
    menuOpen = false
    void loadProjects()
    if (nav.type !== "enter" && !nav.to?.url.searchParams.has("keepfocus")) {
      void tick().then(() => {
        const heading = document.querySelector<HTMLElement>("[data-focus-heading]") ?? document.querySelector<HTMLElement>("main h1")
        if (heading && !(document.activeElement instanceof HTMLInputElement && document.activeElement.type === "search")) {
          heading.setAttribute("tabindex", "-1")
          heading.focus({ preventScroll: true })
        }
      })
    }
  })

  useShortcut("palette", () => {
    ui.overlay = ui.overlay === "palette" ? "none" : "palette"
  })
  useShortcut("help", () => {
    ui.overlay = "help"
  })
  useShortcut("go-prompts", () => void goto(withProject("/prompts")))
  useShortcut("go-ready", () => void goto(withProject("/ready")))
  useShortcut("go-start", () => void goto("/start"))
  useShortcut("go-launches", () => void goto("/launches"))
  useShortcut("go-settings", () => void goto("/settings"))
  useShortcut("go-new", () => void goto("/prompts/new"))
  useShortcut("go-generate", () => void goto("/generate"))
  useShortcut("start", () => void goto("/start"))
  useShortcut("project", () => {
    if (window.matchMedia("(max-width: 959px)").matches) {
      menuOpen = true
    }
    void tick().then(() => projectSelect?.focus())
  })
  useShortcut("escape", () => {
    if (menuOpen) {
      menuOpen = false
      return
    }
    return false
  })

  const dataAge = $derived(next?.oldestAgeSeconds ?? null)
</script>

<svelte:window onkeydown={dispatchKey} />

<a class="skip" href="#main">Skip to main content</a>

<div class="shell">
  <header class="topbar">
    <button type="button" class="btn ghost icon-btn menu" aria-label="Menu" aria-expanded={menuOpen} aria-controls="sidebar" onclick={() => (menuOpen = !menuOpen)}><Icon name="menu" /></button>
    <a class="wordmark" href="/prompts">session-prompts<span class="cursorblock" aria-hidden="true"></span></a>
    <button type="button" class="btn ghost sm" onclick={() => (ui.overlay = "palette")} aria-label="Command palette"><Kbd combo="mod+k" /></button>
  </header>

  <aside id="sidebar" class="sidebar" class:open={menuOpen}>
    <a class="wordmark side" href="/prompts">session-prompts<span class="cursorblock" aria-hidden="true"></span></a>
    <div class="field project">
      <label for="project-switcher">Project <Kbd combo="p" /></label>
      <select
        id="project-switcher"
        class="input"
        bind:this={projectSelect}
        value={project}
        disabled={projects.length === 0}
        title={projects.length === 0 ? "Projects appear after you save or sync a task" : undefined}
        onchange={(e) => chooseProject((e.currentTarget as HTMLSelectElement).value)}>
        <option value="">All projects</option>
        {#each projects as p (p.projectKey)}<option value={p.projectKey}>{p.projectKey}</option>{/each}
      </select>
      {#if projects.length === 0}<p class="helper">Projects appear after you save or sync a task.</p>{/if}
    </div>
    <nav aria-label="Main">
      <ul>
        {#each nav as item (item.href)}
          <li>
            <a href={withProject(item.href)} class="navitem" class:cursor={current(item.href)} aria-current={current(item.href) ? "page" : undefined} title="{item.label} · {item.combo}">
              <Icon name={item.icon} size={14} />
              <span class="lbl">{item.label}</span>
              {#if item.count !== undefined && item.count !== null}<span class="count">{item.count > 999 ? "999+" : item.count}</span>{/if}
            </a>
          </li>
        {/each}
      </ul>
      <a class="btn secondary newbtn" href="/prompts/new"><Icon name="plus" size={14} />New prompt</a>
    </nav>
    <footer class="health" aria-label="Environment">
      {#if ui.health.herdrReachable === null}
        <p class="muted">Herdr <span aria-hidden="true">…</span> checking</p>
      {:else if ui.health.herdrReachable}
        <p>Herdr <span class="ok-text" aria-hidden="true">●</span> reachable <span class="faint">· {ui.health.workspaces.length} workspaces</span></p>
      {:else}
        <p title={ui.health.herdrError ?? undefined}>Herdr <span class="error-text" aria-hidden="true">✕</span> not reachable · <button type="button" class="link" onclick={() => void refreshHealth()}>Retry</button></p>
      {/if}
      {#if next && dataAge === null}
        <p class="faint">No task data synced</p>
      {:else if dataAge !== null && isStale(dataAge)}
        <p class="warn-text"><span aria-hidden="true">◌</span> Data {shortAge(dataAge)} old · <code>session-prompts sync</code></p>
      {:else if dataAge !== null}
        <p class="faint">Data synced {shortAge(next?.newestAgeSeconds ?? dataAge)} ago</p>
      {/if}
      <p class="faint"><button type="button" class="link quiet" onclick={() => (ui.overlay = "help")}>Shortcuts <Kbd combo="?" /></button></p>
    </footer>
  </aside>

  <main id="main" tabindex="-1">
    {#if ui.health.serverError}
      <div class="unreachable" role="alert">
        <span aria-hidden="true">✕</span> {ui.health.serverError}
        <button type="button" class="link" onclick={() => void refreshHealth()}>Retry</button>
      </div>
    {/if}
    {@render children()}
  </main>
</div>

<Palette />
<HelpModal />
<Toasts />

<style>
  .skip {
    position: absolute;
    left: var(--sp-space-2);
    top: -3rem;
    z-index: var(--sp-z-palette);
    padding: var(--sp-space-2) var(--sp-space-3);
    background: var(--sp-bg-panel);
    border-radius: var(--sp-radius-2);
  }
  .skip:focus {
    top: var(--sp-space-2);
  }
  .shell {
    display: grid;
    grid-template-columns: var(--sp-sidebar-width) minmax(0, 1fr);
    min-height: 100vh;
  }
  .topbar {
    display: none;
  }
  .sidebar {
    position: sticky;
    top: 0;
    height: 100vh;
    display: flex;
    flex-direction: column;
    gap: var(--sp-space-4);
    padding: var(--sp-space-4) var(--sp-space-3);
    background: var(--sp-bg-panel);
    border-right: var(--sp-border-width) solid var(--sp-border);
    overflow-y: auto;
  }
  .wordmark {
    display: inline-flex;
    align-items: center;
    gap: 1px;
    color: var(--sp-text-primary);
    font-family: var(--sp-font-mono);
    font-weight: var(--sp-weight-semibold);
    text-decoration: none;
    padding: 0 var(--sp-space-2);
  }
  .cursorblock {
    display: inline-block;
    width: 3px;
    height: 0.875rem;
    background: var(--sp-accent);
    margin-left: 2px;
  }
  .project label {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  nav ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sp-space-0-5);
  }
  .navitem {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--sp-space-2);
    height: var(--sp-control-height);
    padding: 0 var(--sp-space-2) 0 var(--sp-space-3);
    border-radius: var(--sp-radius-2);
    color: var(--sp-text-secondary);
    font-weight: var(--sp-weight-medium);
    text-decoration: none;
  }
  .navitem:hover {
    background: var(--sp-bg-raised);
    color: var(--sp-text-primary);
  }
  .navitem[aria-current="page"] {
    color: var(--sp-text-primary);
  }
  .navitem:focus-visible {
    outline-offset: calc(-1 * var(--sp-focus-width));
  }
  .lbl {
    flex: 1;
  }
  .count {
    font-size: var(--sp-text-xs);
    color: var(--sp-text-tertiary);
  }
  .newbtn {
    margin-top: var(--sp-space-3);
    width: 100%;
  }
  .health {
    margin-top: auto;
    padding-top: var(--sp-space-3);
    border-top: var(--sp-border-width) solid var(--sp-border-subtle);
    font-size: var(--sp-text-sm);
  }
  .health p {
    margin: 0 0 var(--sp-space-1);
  }
  .quiet {
    color: var(--sp-text-tertiary);
    text-decoration: none;
    display: inline-flex;
    gap: var(--sp-space-1);
    align-items: center;
  }
  main {
    min-width: 0;
    background: var(--sp-bg-canvas);
  }
  main:focus {
    outline: none;
  }
  .unreachable {
    padding: var(--sp-space-2) var(--sp-space-4);
    background: var(--sp-status-danger-subtle);
    color: var(--sp-text-primary);
  }
  @media (max-width: 959px) {
    .shell {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: var(--sp-topbar-height) auto;
    }
    .topbar {
      position: sticky;
      top: 0;
      z-index: var(--sp-z-sticky);
      display: flex;
      align-items: center;
      gap: var(--sp-space-2);
      padding: 0 var(--sp-space-3);
      height: var(--sp-topbar-height);
      background: var(--sp-bg-panel);
      border-bottom: var(--sp-border-width) solid var(--sp-border);
    }
    .topbar .wordmark {
      flex: 1;
    }
    .sidebar {
      display: none;
      position: fixed;
      top: var(--sp-topbar-height);
      left: 0;
      bottom: 0;
      height: auto;
      width: min(18rem, 85vw);
      z-index: var(--sp-z-popover);
      box-shadow: var(--sp-shadow-float);
    }
    .sidebar.open {
      display: flex;
    }
    .wordmark.side {
      display: none;
    }
  }
</style>
