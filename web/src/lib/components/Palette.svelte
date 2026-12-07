<script lang="ts">
  import { goto } from "$app/navigation"
  import { tick } from "svelte"
  import { api } from "#lib/api.ts"
  import { SHORTCUTS, isBound, runShortcut } from "#lib/keyboard/registry.svelte.ts"
  import { ui } from "#lib/state.svelte.ts"
  import type { PromptSummary } from "#lib/types.ts"
  import Kbd from "./Kbd.svelte"

  interface Item {
    id: string
    group: "Actions" | "Prompts" | "Navigation" | "Settings"
    label: string
    context?: string
    combo?: string
    run: () => void
  }

  let dialog: HTMLDialogElement | undefined = $state()
  let input: HTMLInputElement | undefined = $state()
  let query = $state("")
  let active = $state(0)
  let prompts = $state<PromptSummary[]>([])
  let trigger: HTMLElement | null = null

  const NAV = new Set(["go-prompts", "go-ready", "go-start", "go-launches", "go-settings", "go-new", "go-generate"])

  function close() {
    ui.overlay = "none"
  }

  function setTheme(value: "system" | "dark" | "light") {
    try {
      if (value === "system") {
        localStorage.removeItem("sp-theme")
        delete document.documentElement.dataset.theme
      } else {
        localStorage.setItem("sp-theme", value)
        document.documentElement.dataset.theme = value
      }
    } catch {
      document.documentElement.dataset.theme = value
    }
  }

  function toggleDensity() {
    const compact = document.documentElement.dataset.density !== "compact"
    if (compact) {
      document.documentElement.dataset.density = "compact"
    } else {
      delete document.documentElement.dataset.density
    }
    try {
      localStorage.setItem("sp-density", compact ? "compact" : "comfortable")
    } catch {
      // ignore
    }
  }

  const items = $derived.by((): Item[] => {
    const out: Item[] = []
    for (const s of SHORTCUTS) {
      if (!s.palette || !isBound(s.id)) {
        continue
      }
      out.push({ id: s.id, group: NAV.has(s.id) ? "Navigation" : "Actions", label: s.label, combo: s.combos[0], run: () => runShortcut(s.id) })
    }
    out.push({ id: "theme-system", group: "Settings", label: "Theme: system", run: () => setTheme("system") })
    out.push({ id: "theme-dark", group: "Settings", label: "Theme: dark", run: () => setTheme("dark") })
    out.push({ id: "theme-light", group: "Settings", label: "Theme: light", run: () => setTheme("light") })
    out.push({ id: "density", group: "Settings", label: "Toggle density", run: toggleDensity })
    for (const p of prompts) {
      out.push({
        id: `prompt-${p.id}`,
        group: "Prompts",
        label: `#${p.id} ${p.title ?? "(untitled)"}`,
        context: p.task_key,
        run: () => void goto(`/prompts/${p.id}`),
      })
    }
    let q = query.trim().toLowerCase()
    let only: Item["group"] | null = null
    if (q.startsWith(">")) {
      only = "Actions"
      q = q.slice(1).trim()
    } else if (q.startsWith("#")) {
      only = "Prompts"
    }
    return out.filter((i) => {
      if (only === "Actions" && i.group === "Prompts") {
        return false
      }
      if (only === "Prompts" && i.group !== "Prompts") {
        return false
      }
      return q === "" || `${i.label} ${i.context ?? ""}`.toLowerCase().includes(q)
    })
  })

  $effect(() => {
    if (!dialog) {
      return
    }
    if (ui.overlay === "palette" && !dialog.open) {
      trigger = document.activeElement as HTMLElement | null
      query = ""
      active = 0
      dialog.showModal()
      void tick().then(() => input?.focus())
      void api
        .get<PromptSummary[]>("/api/prompts")
        .then((list) => (prompts = list))
        .catch(() => (prompts = []))
    } else if (ui.overlay !== "palette" && dialog.open) {
      dialog.close()
    }
  })

  function run(item: Item | undefined) {
    if (!item) {
      return
    }
    close()
    void tick().then(() => item.run())
  }

  function keydown(e: KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      active = Math.min(active + 1, items.length - 1)
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      active = Math.max(active - 1, 0)
    } else if (e.key === "Enter") {
      e.preventDefault()
      if (items.length === 0 && query.trim()) {
        close()
        void goto(`/prompts?q=${encodeURIComponent(query.trim())}`)
      } else {
        run(items[active])
      }
    }
  }

  $effect(() => {
    void query
    active = 0
  })
</script>

<dialog bind:this={dialog} class="palette" aria-label="Command palette" onclose={() => { if (ui.overlay === "palette") ui.overlay = "none"; trigger?.focus() }}>
  <input
    bind:this={input}
    bind:value={query}
    class="q"
    role="combobox"
    aria-expanded="true"
    aria-controls="palette-list"
    aria-activedescendant={items[active] ? `pi-${items[active].id}` : undefined}
    aria-autocomplete="list"
    aria-label="Command"
    placeholder="Type a command, a prompt title, or # for prompts, > for actions"
    onkeydown={keydown} />
  <ul id="palette-list" role="listbox" aria-label="Results">
    {#each items as item, i (item.id)}
      {#if i === 0 || items[i - 1]?.group !== item.group}
        <li class="group" role="presentation">{item.group}</li>
      {/if}
      <li
        id="pi-{item.id}"
        role="option"
        aria-selected={i === active}
        class:active={i === active}
        onclick={() => run(item)}
        onkeydown={() => {}}
        onmousemove={() => (active = i)}>
        <span class="label">{item.label}</span>
        {#if item.context}<span class="ctx mono">{item.context}</span>{/if}
        {#if item.combo}<Kbd combo={item.combo} />{/if}
      </li>
    {:else}
      <li class="none" role="presentation">
        No results for '{query}'.
        {#if query.trim()}<button type="button" class="link" onclick={() => { close(); void goto(`/prompts?q=${encodeURIComponent(query.trim())}`) }}>Search prompts for '{query.trim()}'</button>{/if}
      </li>
    {/each}
  </ul>
</dialog>

<style>
  .palette {
    width: min(40rem, calc(100vw - 2rem));
    margin-top: 4.5rem;
    padding: 0;
    background: var(--sp-bg-panel);
    color: var(--sp-text-primary);
    border: var(--sp-border-width) solid var(--sp-border);
    border-radius: var(--sp-radius-4);
    box-shadow: var(--sp-shadow-modal);
    overflow: hidden;
  }
  .palette::backdrop {
    background: var(--sp-bg-overlay);
  }
  .q {
    width: 100%;
    height: 3rem;
    padding: 0 var(--sp-space-4);
    border: 0;
    border-bottom: var(--sp-border-width) solid var(--sp-border);
    background: transparent;
    color: var(--sp-text-primary);
    font: inherit;
    font-size: var(--sp-text-lg);
  }
  .q:focus-visible {
    outline: none;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: var(--sp-space-2);
    max-height: 22rem;
    overflow: auto;
  }
  .group {
    padding: var(--sp-space-2) var(--sp-space-2) var(--sp-space-1);
    font-size: var(--sp-text-xs);
    color: var(--sp-text-tertiary);
  }
  [role="option"] {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--sp-space-2);
    min-height: var(--sp-row-height);
    padding: 0 var(--sp-space-3);
    border-radius: var(--sp-radius-2);
    cursor: pointer;
  }
  [role="option"].active {
    background: var(--sp-bg-pressed);
  }
  [role="option"].active::before {
    content: "";
    position: absolute;
    left: 0;
    top: 50%;
    width: 3px;
    height: 0.875rem;
    transform: translateY(-50%);
    background: var(--sp-accent);
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ctx {
    color: var(--sp-text-tertiary);
    max-width: 40%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .none {
    padding: var(--sp-space-3);
    color: var(--sp-text-secondary);
  }
</style>
