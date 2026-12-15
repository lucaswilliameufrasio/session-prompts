<script lang="ts">
  import { goto } from "$app/navigation"
  import { page } from "$app/state"
  import { tick } from "svelte"
  import { api } from "#lib/api.ts"
  import ArgvLine from "#lib/components/ArgvLine.svelte"
  import Kbd from "#lib/components/Kbd.svelte"
  import Message from "#lib/components/Message.svelte"
  import Segmented from "#lib/components/Segmented.svelte"
  import WorkspacePicker from "#lib/components/WorkspacePicker.svelte"
  import { ENDPOINTS, HARNESSES, sourceLabel } from "#lib/format.ts"
  import { useShortcut } from "#lib/keyboard/registry.svelte.ts"
  import { bump, rememberReport } from "#lib/state.svelte.ts"
  import type { ApiErrorBody, LaunchPlan, LaunchReport, PlanFail } from "#lib/types.ts"

  let refs = $state(page.url.searchParams.get("refs") ?? "")
  let harness = $state("")
  let model = $state("")
  let workspace = $state("")
  let cwd = $state("")
  let endpoint = $state("local")
  let reply = $state("")
  let plan = $state<LaunchPlan | null>(null)
  let errors = $state<ApiErrorBody[]>([])
  let busy = $state(false)
  let starting = $state(false)

  function body() {
    return {
      taskRefs: refs.split(/[\n,]/u).map((s) => s.trim()).filter(Boolean),
      harness: harness || null,
      model: model.trim() || null,
      workspace: workspace || null,
      cwd: cwd.trim() || null,
      endpoint,
      replyLanguage: reply.trim() || null,
    }
  }

  async function review() {
    if (body().taskRefs.length === 0) {
      errors = [{ code: "invalid_input", message: "Enter at least one task reference.", field: "taskRefs" }]
      void tick().then(() => document.getElementById("gen-refs")?.focus())
      return
    }
    busy = true
    try {
      const r = await api.plan<{ ok: true; plan: LaunchPlan } | PlanFail>("/api/generate/plan", body())
      if (r.ok) {
        plan = r.plan
        errors = []
        void tick().then(() => document.getElementById("gen-review")?.focus())
      } else {
        plan = null
        errors = r.errors
      }
    } catch (e) {
      errors = [{ code: "error", message: (e as Error).message }]
    } finally {
      busy = false
    }
  }

  async function start() {
    if (!plan || starting) return
    starting = true
    try {
      const r = await api.plan<{ ok: true; plan: LaunchPlan; report: LaunchReport } | PlanFail>("/api/generate", body())
      if (r.ok) {
        rememberReport(r.report.launchId, { report: r.report, plan: r.plan })
        bump()
        void goto(`/launches/${r.report.launchId}`)
      } else {
        plan = null
        errors = r.errors
      }
    } catch (e) {
      errors = [{ code: "error", message: `${(e as Error).message} Check Launches before trying again: a tab may exist.` }]
    } finally {
      starting = false
    }
  }

  useShortcut("submit", () => void (plan ? start() : review()))
  useShortcut("escape", () => {
    if (plan && !starting) {
      plan = null
      return
    }
    return false
  })
</script>

<div class="page">
  <header>
    <h1 data-focus-heading>Generate drafts</h1>
    <p class="lede">
      Open a session that drafts prompts for these tasks. It never saves or launches anything: review the drafts file it writes, then paste it into
      <a href="/prompts/new?mode=batch">Import batch</a>.
    </p>
  </header>

  {#each errors as e (e.message)}<div class="block"><Message role="alert">{e.message}</Message></div>{/each}

  {#if !plan}
    <form class="form block" novalidate onsubmit={(e) => { e.preventDefault(); void review() }}>
      <div class="field">
        <label for="gen-refs">Task refs</label>
        <textarea id="gen-refs" class="input mono" rows="4" bind:value={refs} spellcheck="false" aria-describedby="gen-refs-help"></textarea>
        <p id="gen-refs-help" class="helper">One per line: gh:owner/repo#12 · md:path/to/T-1.md · jira:KEY-12</p>
      </div>
      <div class="field">
        <span class="field-label">Harness</span>
        <Segmented label="Harness" options={[{ value: "", label: "default" }, ...HARNESSES.map((h) => ({ value: h }))]} bind:value={harness} />
      </div>
      <div class="field">
        <label for="gen-model">Model</label>
        <input id="gen-model" class="input mono" bind:value={model} spellcheck="false" placeholder="harness default" aria-describedby="gen-model-help" />
        <p id="gen-model-help" class="helper">Passed as the harness's own --model (claude, grok, antigravity). Not available for opencode.</p>
      </div>
      <div class="field">
        <label for="gen-ws">Workspace</label>
        <WorkspacePicker id="gen-ws" bind:value={workspace} />
      </div>
      <div class="field">
        <label for="gen-cwd">Directory</label>
        <input id="gen-cwd" class="input mono" bind:value={cwd} aria-describedby="gen-cwd-help" />
        <p id="gen-cwd-help" class="helper">Optional: default is the tasks' one shared checkout, else the drafts directory.</p>
      </div>
      <div class="field">
        <span class="field-label">Endpoint requested in drafts</span>
        <Segmented label="Endpoint" options={ENDPOINTS.map((e) => ({ value: e }))} bind:value={endpoint} />
      </div>
      <div class="field">
        <label for="gen-reply">Reply in</label>
        <input id="gen-reply" class="input mono short" bind:value={reply} placeholder="e.g. pt-BR" />
      </div>
      <div class="actions">
        <button type="submit" class="btn primary" aria-busy={busy}>{busy ? "Resolving…" : "Review"} <Kbd combo="mod+enter" /></button>
      </div>
    </form>
  {:else}
    <section class="block review" aria-labelledby="gen-review">
      <h2 id="gen-review" tabindex="-1">Review drafting session</h2>
      <dl class="facts block">
        <dt>Tasks</dt><dd>{#each plan.taskKeys as k (k)}<code>{k}</code>{/each}</dd>
        <dt>Directory</dt><dd><code>{plan.checkout}</code> <span class="faint">· {sourceLabel(plan.checkoutSource)}</span></dd>
        <dt>Harness</dt><dd><code>{plan.harness.name}</code> <span class="faint">· {sourceLabel(plan.harnessSource)}</span></dd>
        <dt>Model</dt><dd>{#if plan.model}<code>{plan.model}</code> <span class="faint">· {sourceLabel(plan.modelSource)}</span>{:else}<span class="faint">harness default</span>{/if}</dd>
        <dt>Workspace</dt><dd><code>{plan.workspace?.label} ({plan.workspace?.id})</code> <span class="faint">· {sourceLabel(plan.workspaceSource)}</span></dd>
        <dt>Tab label</dt><dd><code>{plan.title}</code></dd>
      </dl>
      <div class="block"><ArgvLine argv={plan.argv} prompt={plan.prompt} /></div>
      <div class="actions block">
        <button type="button" class="btn primary" onclick={() => void start()} aria-busy={starting}>{starting ? "Starting…" : "Start drafting session"} <Kbd combo="mod+enter" /></button>
        <button type="button" class="btn secondary" onclick={() => (plan = null)} disabled={starting}>Change</button>
        {#if starting}<span class="helper">Waiting for Herdr to report the tab, the command and the startup…</span>{/if}
      </div>
    </section>
  {/if}
</div>

<style>
  .form {
    max-width: 40rem;
    display: flex;
    flex-direction: column;
    gap: var(--sp-space-4);
  }
  .review {
    max-width: 52rem;
  }
  .block {
    margin-top: var(--sp-space-4);
  }
  .short {
    max-width: 12rem;
  }
</style>
