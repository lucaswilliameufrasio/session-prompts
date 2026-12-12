<script lang="ts">
  import { page } from "$app/state"
  import { goto } from "$app/navigation"
  import { api, ApiError } from "#lib/api.ts"
  import Badge from "#lib/components/Badge.svelte"
  import Message from "#lib/components/Message.svelte"
  import Segmented from "#lib/components/Segmented.svelte"
  import WorkspacePicker from "#lib/components/WorkspacePicker.svelte"
  import { HARNESSES, ago } from "#lib/format.ts"
  import { toast, refreshHealth } from "#lib/state.svelte.ts"
  import type { DoctorReport, ProjectDefaultsRow, ProjectSummary } from "#lib/types.ts"

  const tab = $derived(page.url.searchParams.get("tab") ?? "projects")
  const selected = $derived(page.url.searchParams.get("project") ?? "")

  let projects = $state<ProjectSummary[]>([])
  let doctor = $state<DoctorReport | null>(null)
  let error = $state<string | null>(null)

  let checkout = $state("")
  let harness = $state("")
  let model = $state("")
  let workspace = $state("")
  let saved = $state<ProjectDefaultsRow | null>(null)
  let fieldErrors = $state<Record<string, string>>({})
  let warnings = $state<string[]>([])
  let saving = $state(false)
  let newProject = $state("")

  async function load() {
    try {
      const [p, d] = await Promise.all([api.get<ProjectSummary[]>("/api/projects"), api.get<DoctorReport>("/api/doctor")])
      projects = p
      doctor = d
    } catch (e) {
      error = (e as Error).message
    }
  }

  $effect(() => {
    void load()
  })

  $effect(() => {
    const key = selected
    fieldErrors = {}
    warnings = []
    if (!key) return
    void api.get<ProjectDefaultsRow | null>(`/api/defaults?project=${encodeURIComponent(key)}`).then((d) => {
      saved = d
      checkout = d?.checkout ?? ""
      harness = d?.harness ?? ""
      model = d?.model ?? ""
      workspace = d?.workspace ?? ""
    }).catch((e: Error) => (error = e.message))
  })

  const problems = $derived(doctor?.projectDefaults.find((p) => p.projectKey === selected)?.problems ?? [])
  const dirty = $derived(selected !== "" && ((saved?.checkout ?? "") !== checkout || (saved?.harness ?? "") !== harness || (saved?.model ?? "") !== model || (saved?.workspace ?? "") !== workspace))

  async function save() {
    saving = true
    fieldErrors = {}
    try {
      const payload: Record<string, string> = { project: selected }
      if (checkout.trim()) payload["checkout"] = checkout.trim()
      if (harness) payload["harness"] = harness
      if (model.trim()) payload["model"] = model.trim()
      if (workspace) payload["workspace"] = workspace
      const r = await api.post<{ defaults: ProjectDefaultsRow | null; warnings: string[] }>("/api/defaults", payload)
      // Fields cleared here are removed explicitly (set never clears a field).
      const drop = (["checkout", "harness", "model", "workspace"] as const).filter((f) => saved?.[f] && !payload[f])
      saved = drop.length > 0 ? (await api.post<{ defaults: ProjectDefaultsRow | null }>("/api/defaults/unset", { project: selected, fields: drop })).defaults : r.defaults
      warnings = r.warnings
      toast(`Defaults saved for ${selected}`)
      await load()
      void refreshHealth()
    } catch (e) {
      const err = e as ApiError
      const field = err.field ?? (err.code.startsWith("workspace") ? "workspace" : err.code.startsWith("harness") ? "harness" : err.code.startsWith("model") ? "model" : err.code.startsWith("checkout") ? "checkout" : "general")
      fieldErrors = { [field]: err.message }
      document.getElementById(field === "general" ? "sd-checkout" : `sd-${field}`)?.focus()
    } finally {
      saving = false
    }
  }

  async function unsetAll() {
    try {
      saved = (await api.post<{ defaults: ProjectDefaultsRow | null }>("/api/defaults/unset", { project: selected })).defaults
      checkout = ""
      harness = ""
      model = ""
      workspace = ""
      toast(`Defaults cleared for ${selected}`)
      await load()
    } catch (e) {
      fieldErrors = { general: (e as Error).message }
    }
  }

  function pick(key: string) {
    void goto(`/settings?tab=projects&project=${encodeURIComponent(key)}`, { reset: false })
  }

  let theme = $state(typeof localStorage !== "undefined" ? (localStorage.getItem("sp-theme") ?? "system") : "system")
  let density = $state(typeof localStorage !== "undefined" ? (localStorage.getItem("sp-density") ?? "comfortable") : "comfortable")
  let stale = $state(typeof localStorage !== "undefined" ? (localStorage.getItem("sp-stale-hours") ?? "24") : "24")
  function applyGeneral() {
    try {
      if (theme === "system") {
        localStorage.removeItem("sp-theme")
        delete document.documentElement.dataset.theme
      } else {
        localStorage.setItem("sp-theme", theme)
        document.documentElement.dataset.theme = theme
      }
      localStorage.setItem("sp-density", density)
      if (density === "compact") document.documentElement.dataset.density = "compact"
      else delete document.documentElement.dataset.density
      const hours = Number(stale)
      if (Number.isFinite(hours) && hours > 0) localStorage.setItem("sp-stale-hours", String(hours))
      toast("Saved in this browser")
      void refreshHealth()
    } catch {
      toast("Couldn't save in this browser")
    }
  }
</script>

<div class="page">
  <h1 data-focus-heading>Settings</h1>
  <nav class="chips tabs" aria-label="Settings sections">
    {#each [["projects", "Projects"], ["general", "General"], ["about", "About"]] as [key, label] (key)}
      <a class="chip" href="/settings?tab={key}" aria-current={tab === key ? "page" : undefined}>{label}</a>
    {/each}
  </nav>

  {#if error}<Message role="alert">{error}</Message>{/if}

  {#if tab === "projects"}
    <div class="split">
      <section aria-labelledby="pl-h">
        <h2 id="pl-h" class="visually-hidden">Projects</h2>
        <ul class="plist">
          {#each projects as p (p.projectKey)}
            <li>
              <button type="button" class="pitem" class:cursor={selected === p.projectKey} aria-current={selected === p.projectKey ? "true" : undefined} onclick={() => pick(p.projectKey)}>
                <code>{p.projectKey}</code>
                <span class="faint small">{p.activePrompts} prompts{p.defaults ? " · defaults" : ""}</span>
              </button>
            </li>
          {:else}
            <li class="faint">Projects appear after you save or sync a task.</li>
          {/each}
        </ul>
        <form class="addp" onsubmit={(e) => { e.preventDefault(); if (newProject.trim()) pick(newProject.trim()) }}>
          <label class="field-label" for="new-project">Other project (key or task ref)</label>
          <div class="row"><input id="new-project" class="input mono" bind:value={newProject} placeholder="gh:owner/repo" /><button type="submit" class="btn secondary sm">Open</button></div>
        </form>
      </section>

      <section aria-labelledby="pd-h" class="pd">
        {#if !selected}
          <p class="muted">Choose a project to set its default checkout, harness and workspace.</p>
        {:else}
          <h2 id="pd-h"><code>{selected}</code></h2>
          {#if !saved}
            <p class="lede">No defaults yet. Launches will ask for checkout, harness and workspace every time.</p>
          {:else}
            <p class="faint small">Saved {ago(saved.updated_at)} · stored in the database, never in tracked files</p>
          {/if}
          {#each problems as p (p)}
            <div class="block"><Message tone="warn" role="alert"><p>{p}</p><p class="muted">Pick a new value below. Launches never fall back to the focused workspace.</p></Message></div>
          {/each}
          {#if fieldErrors["general"]}<div class="block"><Message role="alert">{fieldErrors["general"]}</Message></div>{/if}
          <form class="form block" novalidate onsubmit={(e) => { e.preventDefault(); void save() }}>
            <div class="field">
              <label for="sd-checkout">Default checkout</label>
              <input id="sd-checkout" class="input mono" bind:value={checkout} aria-invalid={!!fieldErrors["checkout"]} aria-describedby="sd-checkout-msg" />
              <p id="sd-checkout-msg" class="helper {fieldErrors['checkout'] ? 'error-text' : ''}">{fieldErrors["checkout"] ?? (saved?.checkout ? "set here" : "not set")}</p>
            </div>
            <div class="field">
              <span class="field-label">Default harness</span>
              <Segmented id="sd-harness" label="Default harness" options={[{ value: "", label: "not set" }, ...HARNESSES.map((h) => ({ value: h }))]} bind:value={harness} describedby="sd-harness-msg" />
              <p id="sd-harness-msg" class="helper {fieldErrors['harness'] ? 'error-text' : ''}">{fieldErrors["harness"] ?? (saved?.harness ? "set here" : "not set")}</p>
            </div>
            <div class="field">
              <label for="sd-model">Default model</label>
              <input id="sd-model" class="input mono" bind:value={model} spellcheck="false" placeholder="harness default" aria-invalid={!!fieldErrors["model"]} aria-describedby="sd-model-msg" />
              <p id="sd-model-msg" class="helper {fieldErrors['model'] ? 'error-text' : ''}">{fieldErrors["model"] ?? (saved?.model ? "set here · only used with the default harness above" : "not set · needs a default harness; not available for opencode")}</p>
            </div>
            <div class="field">
              <label for="sd-workspace">Default workspace</label>
              <WorkspacePicker id="sd-workspace" bind:value={workspace} invalid={!!fieldErrors["workspace"]} describedby="sd-ws-msg" />
              <p id="sd-ws-msg" class="helper {fieldErrors['workspace'] ? 'error-text' : ''}">{fieldErrors["workspace"] ?? (saved?.workspace ? "set here · must resolve to exactly one Herdr workspace" : "not set")}</p>
            </div>
            {#each warnings as w (w)}<Message tone="warn">{w}</Message>{/each}
            <div class="actions">
              <button type="submit" class="btn primary" aria-busy={saving} disabled={saving}>{saving ? "Saving…" : "Save project defaults"}</button>
              {#if saved}<button type="button" class="btn danger" onclick={() => void unsetAll()}>Clear all defaults</button>{/if}
              {#if dirty}<span class="warn-text small"><span aria-hidden="true">●</span> Unsaved changes</span>{/if}
            </div>
          </form>
        {/if}
      </section>
    </div>
  {:else if tab === "general"}
    <form class="form block" onsubmit={(e) => { e.preventDefault(); applyGeneral() }}>
      <div class="field">
        <span class="field-label">Theme</span>
        <Segmented label="Theme" options={[{ value: "system" }, { value: "dark" }, { value: "light" }]} bind:value={theme} />
      </div>
      <div class="field">
        <span class="field-label">Density</span>
        <Segmented label="Density" options={[{ value: "comfortable" }, { value: "compact" }]} bind:value={density} />
      </div>
      <div class="field">
        <label for="stale-h">Stale threshold (hours)</label>
        <input id="stale-h" class="input mono short" type="number" min="1" bind:value={stale} />
        <p class="helper">Task data older than this is labelled stale.</p>
      </div>
      <div class="actions"><button type="submit" class="btn primary">Save</button><span class="helper">Stored in this browser only.</span></div>
    </form>
  {:else if doctor}
    <section class="block">
      <dl class="facts">
        <dt>Version</dt><dd><code>{doctor.version}</code></dd>
        <dt>Database</dt><dd><code>{doctor.database.path}</code>{#if doctor.database.error}<Badge kind="failed" label={doctor.database.error} />{/if}</dd>
        <dt>Config</dt><dd><code>{doctor.config.path}</code> <span class="faint">{doctor.config.present ? "present" : "not present"}</span></dd>
        <dt>Node</dt><dd><code>{doctor.node.version}</code></dd>
        <dt>Herdr</dt>
        <dd>
          {#if doctor.herdr.reachable}<Badge kind="ok" label="reachable" />{:else}<Badge kind="failed" label="not reachable" /> <span class="muted">{doctor.herdr.error}</span>{/if}
          <code>{doctor.herdr.path ?? doctor.herdr.binary}</code>
        </dd>
        <dt>Workspaces</dt>
        <dd>{#each doctor.herdr.workspaces as w (w.id)}<code>{w.label} ({w.id}){w.focused ? " · focused" : ""}</code>{:else}<span class="faint">—</span>{/each}</dd>
        {#each doctor.harnesses as h (h.name)}
          <dt>{h.name}</dt>
          <dd>{#if h.path}<span class="ok-text" aria-hidden="true">✓</span> <code>{h.path}</code>{:else}<span class="error-text" aria-hidden="true">✕</span> not found <code class="faint">{h.candidate}</code>{/if}</dd>
        {/each}
        <dt>gh</dt><dd>{#if doctor.gh.path}<span class="ok-text" aria-hidden="true">✓</span> <code>{doctor.gh.path}</code>{:else}<span class="error-text" aria-hidden="true">✕</span> not found{/if}</dd>
      </dl>
      {#if doctor.problems.length > 0}
        <div class="block"><Message tone="warn">{#each doctor.problems as p (p)}<p>{p}</p>{/each}</Message></div>
      {/if}
    </section>
  {/if}
</div>

<style>
  .tabs {
    margin: var(--sp-space-3) 0 var(--sp-space-5);
  }
  .split {
    display: grid;
    grid-template-columns: minmax(14rem, 18rem) minmax(0, 1fr);
    gap: var(--sp-space-6);
  }
  .plist {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .pitem {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-space-0-5);
    width: 100%;
    padding: var(--sp-space-2) var(--sp-space-3);
    background: transparent;
    border: 0;
    border-bottom: var(--sp-border-width) solid var(--sp-border-subtle);
    color: var(--sp-text-primary);
    font: inherit;
    text-align: left;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .pitem:hover {
    background: var(--sp-bg-raised);
  }
  .pitem[aria-current="true"] {
    background: var(--sp-bg-pressed);
  }
  .pitem:focus-visible {
    outline-offset: calc(-1 * var(--sp-focus-width));
  }
  .addp {
    margin-top: var(--sp-space-4);
  }
  .row {
    display: flex;
    gap: var(--sp-space-2);
    margin-top: var(--sp-space-1);
  }
  .form {
    max-width: 40rem;
    display: flex;
    flex-direction: column;
    gap: var(--sp-space-4);
  }
  .short {
    max-width: 8rem;
  }
  .block {
    margin-top: var(--sp-space-4);
  }
  .pd h2 {
    overflow-wrap: anywhere;
  }
  @media (max-width: 767px) {
    .split {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
