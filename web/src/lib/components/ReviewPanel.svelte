<script lang="ts">
  import { goto } from "$app/navigation"
  import { onMount, tick } from "svelte"
  import { api, ApiError } from "#lib/api.ts"
  import { ENDPOINTS, HARNESSES, isStale, ladderFromRow, shortAge, sourceLabel, taskIndex, type Cell } from "#lib/format.ts"
  import { useShortcut } from "#lib/keyboard/registry.svelte.ts"
  import { bump, refreshHealth, rememberReport, ui } from "#lib/state.svelte.ts"
  import type { ApiErrorBody, DoctorReport, ReviewInput, LaunchPlan, LaunchReport, LaunchRow, PlanFail, PlanOk } from "#lib/types.ts"
  import ArgvLine from "./ArgvLine.svelte"
  import Badge from "./Badge.svelte"
  import CopyButton from "./CopyButton.svelte"
  import Kbd from "./Kbd.svelte"
  import Message from "./Message.svelte"
  import ProofLadder from "./ProofLadder.svelte"
  import Segmented from "./Segmented.svelte"
  import WorkspacePicker from "./WorkspacePicker.svelte"


  let {
    kind,
    input,
    heading,
    oncancel,
  }: { kind: "launch" | "start"; input: ReviewInput; heading: string; oncancel: () => void } = $props()

  // Overrides chosen here (empty = use what the server resolves from defaults).
  let harness = $state("")
  let model = $state("")
  let workspace = $state("")
  let checkout = $state("")
  let reply = $state("")
  let endpoint = $state("local")
  let tracker = $state(false)
  let editCheckout = $state(false)
  let editReply = $state(false)

  let plan = $state<LaunchPlan | null>(null)
  let digest = $state<string | null>(null)
  let errors = $state<ApiErrorBody[]>([])
  let herdrDown = $state(false)
  let fallback = $state<string[]>([])
  let resolving = $state(false)
  let dryRun = $state(false)
  let ack = $state(false)
  let launching = $state(false)
  let live = $state<Cell[] | null>(null)
  let failure = $state<string | null>(null)
  let missing = $state<Record<string, string | null>>({})
  let headingEl: HTMLHeadingElement | undefined = $state()

  $effect.pre(() => {
    harness = input.harness ?? ""
    model = input.model ?? ""
    workspace = input.workspace ?? ""
    checkout = input.checkout ?? ""
    reply = input.replyLanguage ?? ""
    endpoint = input.endpoint ?? "local"
    tracker = input.trackerUpdates ?? false
  })

  function body(): Record<string, unknown> {
    const b: Record<string, unknown> = {}
    if (kind === "launch") b["promptId"] = input.promptId
    else {
      b["taskRef"] = input.taskRef
      b["endpoint"] = endpoint
      b["trackerUpdates"] = tracker
      if (input.title) b["title"] = input.title
    }
    if (harness) b["harness"] = harness
    if (model.trim()) b["model"] = model.trim()
    if (workspace) b["workspace"] = workspace
    if (checkout.trim()) b["checkout"] = checkout.trim()
    if (reply.trim()) b["replyLanguage"] = reply.trim()
    return b
  }

  let seq = 0
  async function resolve() {
    const mine = ++seq
    resolving = true
    try {
      const r = await api.plan<PlanOk | PlanFail>("/api/plan", body())
      if (mine !== seq) return
      if (r.ok) {
        plan = r.plan
        digest = r.planDigest ?? null
        errors = []
        herdrDown = false
        fallback = r.fallback ?? []
      } else {
        plan = null
        digest = null
        errors = r.errors
        herdrDown = r.herdrUnavailable
        fallback = r.fallback
      }
    } catch (e) {
      if (mine !== seq) return
      plan = null
      errors = [{ code: (e as ApiError).code, message: (e as Error).message }]
    } finally {
      if (mine === seq) resolving = false
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  $effect(() => {
    void [harness, workspace, endpoint, tracker]  // model is applied on change, like the checkout
    clearTimeout(timer)
    timer = setTimeout(() => void resolve(), 60)
  })

  onMount(() => {
    void tick().then(() => headingEl?.focus())
    void api.get<DoctorReport>("/api/doctor").then((d) => {
      const m: Record<string, string | null> = {}
      for (const h of d.harnesses) m[h.name] = h.path === null ? `${h.candidate}: not on PATH` : null
      missing = m
    }).catch(() => {})
  })

  function errorFor(field: "harness" | "model" | "workspace" | "checkout" | "replyLanguage" | "endpoint"): ApiErrorBody[] {
    return errors.filter((e) => {
      if (e.field === field) return true
      if (field === "harness") return e.code.startsWith("harness_")
      if (field === "model") return e.code.startsWith("model_")
      if (field === "workspace") return e.code.startsWith("workspace_") || e.code.startsWith("herdr_")
      if (field === "checkout") return e.code.startsWith("checkout_")
      if (field === "replyLanguage") return e.code === "invalid_reply_language"
      if (field === "endpoint") return e.code === "invalid_endpoint"
      return false
    })
  }
  const general = $derived(errors.filter((e) => !["harness", "model", "workspace", "checkout", "replyLanguage", "endpoint"].some((f) => errorFor(f as "harness").includes(e))))

  const taskKey = $derived(plan?.taskKeys[0] ?? null)
  const facts = $derived(taskKey ? taskIndex(ui.health.next).get(taskKey) : undefined)
  const warnings = $derived.by(() => {
    const w: string[] = []
    if (!plan) return w
    if (!facts || facts.state === "unknown") w.push("Task status is unknown: it was never synced or its status isn't recognised.")
    else if (facts.state === "blocked") w.push(`Task is blocked${facts.item.blockers.length ? ` by ${facts.item.blockers.join(", ")}` : ""}.`)
    else if (facts.state === "other") w.push(`Task status is ${facts.status}.`)
    if (facts && isStale(facts.ageSeconds)) w.push(`Task data is ${shortAge(facts.ageSeconds)} old. Status may have changed.`)
    return w
  })
  const ackLabel = $derived(
    !facts || facts.state === "unknown" ? "Launch anyway; task status is unknown" : facts && isStale(facts.ageSeconds) && facts.state === "ready" ? `Launch anyway with ${shortAge(facts.ageSeconds)}-old data` : "Launch anyway",
  )
  const blockedReason = $derived(
    launching ? null : resolving && !plan ? "Resolving…" : !plan ? "Fix the errors above first; nothing will be created." : warnings.length > 0 && !ack ? "Tick the warning acknowledgement first." : null,
  )

  async function submit() {
    if (!plan || !digest || launching || blockedReason) return
    launching = true
    failure = null
    live = [
      { key: "tab", label: "Tab created", state: "pending", value: "waiting" },
      { key: "command", label: "Command submitted", state: "none", value: "not reached" },
      { key: "startup", label: "Startup", state: "none", value: "not reached" },
    ]
    let before = 0
    try {
      before = (await api.get<LaunchRow[]>("/api/launches?limit=1"))[0]?.id ?? 0
    } catch {
      before = 0
    }
    let polling = true
    const poll = async () => {
      while (polling) {
        await new Promise((r) => setTimeout(r, 500))
        if (!polling) break
        try {
          const row = (await api.get<LaunchRow[]>("/api/launches?limit=1"))[0]
          if (polling && row && row.id > before) live = ladderFromRow(row)
        } catch {
          // keep the last reported facts
        }
      }
    }
    void poll()
    try {
      const r = await api.plan<{ ok: true; plan: LaunchPlan; report: LaunchReport } | (PlanFail & { error?: ApiErrorBody; plan?: LaunchPlan; planDigest?: string })>(`/api/${kind}`, { ...body(), planDigest: digest })
      polling = false
      if (r.ok) {
        rememberReport(r.report.launchId, { report: r.report, plan: r.plan })
        bump()
        void goto(`/launches/${r.report.launchId}`)
        return
      }
      live = null
      if ("error" in r && r.error?.code === "plan_changed") {
        failure = r.error.message
        await resolve()
      } else {
        errors = r.errors ?? []
        herdrDown = r.herdrUnavailable ?? false
        fallback = r.fallback ?? []
        plan = null
        failure = "Nothing was created."
      }
    } catch (e) {
      polling = false
      live = null
      failure = `${(e as Error).message} Check Launches before trying again: a tab may exist.`
    } finally {
      launching = false
    }
  }

  useShortcut("submit", () => void submit())
  useShortcut("escape", () => {
    if (ui.overlay !== "none" || launching) return false
    oncancel()
  })

  const harnessOptions = $derived(HARNESSES.map((h) => ({ value: h, disabled: missing[h] ?? null })))
</script>

<section class="review" aria-labelledby="review-h">
  <header class="head">
    <h1 id="review-h" bind:this={headingEl} tabindex="-1" data-focus-heading>{heading}</h1>
    <button type="button" class="btn ghost sm" onclick={oncancel} disabled={launching}>Cancel <Kbd combo="escape" /></button>
  </header>

  <dl class="facts" aria-busy={resolving}>
    <dt>Task</dt>
    <dd>
      <code>{plan?.taskKeys[0] ?? input.taskRef ?? `prompt #${input.promptId}`}</code>
      {#if plan}
        {#if facts?.state === "ready"}<Badge kind="ready" />{:else if facts?.state === "blocked"}<Badge kind="blocked" />{:else if facts?.state === "other"}<Badge kind="other" label={facts.status} />{:else}<Badge kind="unknown" />{/if}
        {#if facts && isStale(facts.ageSeconds)}<Badge kind="stale" label="stale · {shortAge(facts.ageSeconds)}" />{:else if facts?.ageSeconds != null}<span class="faint small">synced {shortAge(facts.ageSeconds)} ago</span>{/if}
      {/if}
    </dd>

    <dt><label for="rv-checkout">Checkout</label></dt>
    <dd class="col">
      {#if editCheckout || (!plan && errorFor("checkout").length > 0) || kind === "start"}
        <input id="rv-checkout" class="input mono" bind:value={checkout} onchange={() => void resolve()} disabled={launching} placeholder={plan?.checkout ?? "/path/to/checkout (never guessed)"} aria-invalid={errorFor("checkout").length > 0} aria-describedby="rv-checkout-msg" />
      {:else}
        <span class="row"><code id="rv-checkout">{plan?.checkout ?? "—"}</code><button type="button" class="link small" onclick={() => (editCheckout = true)} disabled={launching}>Change</button></span>
      {/if}
      <span id="rv-checkout-msg">
        {#each errorFor("checkout") as e (e.message)}<span class="helper error-text"><span aria-hidden="true">✕</span> {e.message}</span>{/each}
        {#if plan && errorFor("checkout").length === 0}<span class="helper"><span class="ok-text" aria-hidden="true">✓</span> exists · {sourceLabel(plan.checkoutSource)}</span>{/if}
      </span>
    </dd>

    <dt id="rv-harness-l">Harness</dt>
    <dd class="col">
      <Segmented label="Harness" id="rv-harness" options={harnessOptions} bind:value={() => harness || plan?.harness.name || "", (v) => (harness = v)} disabled={launching} describedby="rv-harness-msg" />
      <span id="rv-harness-msg">
        {#each errorFor("harness") as e (e.message)}<span class="helper error-text"><span aria-hidden="true">✕</span> {e.message}</span>{/each}
        {#if plan}<span class="helper"><code>{plan.harness.binary}</code> · {sourceLabel(plan.harnessSource)}</span>{/if}
        {#each Object.entries(missing).filter(([, v]) => v) as [, v] (v)}<span class="helper">{v}</span>{/each}
      </span>
    </dd>

    <dt><label for="rv-model">Model</label></dt>
    <dd class="col">
      <input id="rv-model" class="input mono" bind:value={model} onchange={() => void resolve()} disabled={launching} placeholder={plan?.model ?? "harness default"} spellcheck="false" aria-invalid={errorFor("model").length > 0} aria-describedby="rv-model-msg" />
      <span id="rv-model-msg">
        {#each errorFor("model") as e (e.message)}<span class="helper error-text"><span aria-hidden="true">✕</span> {e.message}</span>{/each}
        {#if plan && errorFor("model").length === 0}<span class="helper">{plan.model ? `--model ${plan.model} · ${sourceLabel(plan.modelSource)}` : "the harness picks its own model"} · not available for opencode</span>{/if}
      </span>
    </dd>

    <dt><label for="rv-workspace">Workspace</label></dt>
    <dd class="col">
      <WorkspacePicker id="rv-workspace" bind:value={() => workspace || plan?.workspace?.id || "", (v) => (workspace = v)} invalid={errorFor("workspace").length > 0} describedby="rv-ws-msg" disabled={launching} />
      <span id="rv-ws-msg">
        {#each errorFor("workspace") as e (e.message)}<span class="helper error-text"><span aria-hidden="true">✕</span> {e.message}</span>{/each}
        {#if plan?.workspace}<span class="helper">Resolved to <code>{plan.workspace.label} ({plan.workspace.id})</code> · {sourceLabel(plan.workspaceSource)}{plan.workspace.focused ? "" : " · not the focused workspace; routed by id"}</span>{/if}
        {#if !plan && errorFor("workspace").length === 0 && !workspace}<span class="helper">Required. There is no fallback to the focused workspace.</span>{/if}
      </span>
    </dd>

    {#if kind === "start"}
      <dt id="rv-endpoint-l">Endpoint</dt>
      <dd class="col">
        <Segmented label="Endpoint" options={ENDPOINTS.map((e) => ({ value: e }))} bind:value={endpoint} disabled={launching} />
        {#each errorFor("endpoint") as e (e.message)}<span class="helper error-text"><span aria-hidden="true">✕</span> {e.message}</span>{/each}
        {#if ["merge", "release", "deploy"].includes(endpoint)}<span class="helper warn-text"><span aria-hidden="true">◆</span> The agent may {endpoint === "merge" ? "merge to the default branch" : endpoint === "release" ? "publish a release" : "deploy"}.</span>{/if}
        <label class="checkbox"><input type="checkbox" bind:checked={tracker} disabled={launching} /> Agent may update the task status in the tracker</label>
      </dd>
    {/if}

    <dt><label for="rv-reply">Reply in</label></dt>
    <dd class="col">
      {#if editReply}
        <input id="rv-reply" class="input mono short" bind:value={reply} onchange={() => void resolve()} placeholder="e.g. pt-BR" disabled={launching} aria-invalid={errorFor("replyLanguage").length > 0} />
      {:else}
        <span class="row"><span id="rv-reply">{#if plan?.replyLanguage.tag}<code>{plan.replyLanguage.tag}</code>{:else}<span class="muted">the language the person writes in</span>{/if} <span class="faint">· {plan?.replyLanguage.source ?? "…"}</span></span><button type="button" class="link small" onclick={() => (editReply = true)} disabled={launching}>Change</button></span>
      {/if}
      {#each errorFor("replyLanguage") as e (e.message)}<span class="helper error-text"><span aria-hidden="true">✕</span> {e.message}</span>{/each}
    </dd>

    {#if plan}
      <dt>Tab label</dt>
      <dd><code>{plan.title}</code></dd>
    {/if}
  </dl>

  {#each general as e (e.message)}
    <div class="block"><Message role="alert">{e.message}</Message></div>
  {/each}

  {#if herdrDown}
    <div class="block">
      <Message tone="warn" role="alert">
        <p><strong>Herdr isn't reachable from the session-prompts server.</strong> Nothing was created. Run one of these in a terminal where Herdr works:</p>
        {#each fallback as cmd (cmd)}
          <div class="cmd"><pre class="mono">$ {cmd}</pre><CopyButton text={cmd} iconOnly label="Copy command" /></div>
        {/each}
        <button type="button" class="link" onclick={() => { void refreshHealth(); void resolve() }}>Retry</button>
      </Message>
    </div>
  {/if}

  {#if plan}
    <div class="block">
      {#if dryRun}
        <section class="dry" aria-label="Dry run">
          <h2>Dry run · nothing was created</h2>
          <dl class="facts">
            <dt>Workspace</dt><dd><code>{plan.workspace?.label} ({plan.workspace?.id})</code></dd>
            <dt>Checkout</dt><dd><code>{plan.checkout}</code></dd>
            <dt>Tab label</dt><dd><code>{plan.title}</code></dd>
            <dt>Harness</dt><dd><code>{plan.harness.name}</code> <span class="faint">{plan.harness.binary}</span></dd>
            <dt>Model</dt><dd>{#if plan.model}<code>{plan.model}</code>{:else}<span class="faint">harness default</span>{/if}</dd>
          </dl>
          <pre class="mono fullprompt" dir="auto">{plan.prompt}</pre>
        </section>
      {:else}
        <ArgvLine argv={plan.argv} prompt={plan.prompt} />
      {/if}
    </div>
  {/if}

  {#if warnings.length > 0}
    <div class="block">
      <Message tone="warn">
        {#each warnings as w (w)}<p>{w}</p>{/each}
        <label class="checkbox"><input type="checkbox" bind:checked={ack} disabled={launching} /> {ackLabel}</label>
      </Message>
    </div>
  {/if}

  {#if live}
    <div class="block" aria-live="polite">
      <ProofLadder cells={live} />
    </div>
  {/if}

  {#if failure}
    <div class="block"><Message role="alert">{failure}</Message></div>
  {/if}

  <div class="actions block">
    <button type="button" class="btn primary" onclick={() => void submit()} aria-disabled={blockedReason !== null} aria-busy={launching} aria-describedby="rv-reason">
      {launching ? (kind === "start" ? "Starting…" : "Launching…") : kind === "start" ? "Start session" : "Launch"} <Kbd combo="mod+enter" />
    </button>
    <button type="button" class="btn secondary" aria-pressed={dryRun} onclick={() => (dryRun = !dryRun)} disabled={!plan || launching}>{dryRun ? "Show command" : "Dry run"}</button>
    <button type="button" class="btn ghost" onclick={oncancel} disabled={launching}>Cancel</button>
    {#if blockedReason}<span id="rv-reason" class="helper">{blockedReason}</span>{/if}
    {#if launching}<span class="helper">Waiting for Herdr to report the tab, the command and the startup…</span>{/if}
  </div>
</section>

<style>
  .review {
    max-width: 52rem;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--sp-space-3);
    margin-bottom: var(--sp-space-4);
  }
  .col {
    flex-direction: column;
    align-items: flex-start !important;
  }
  .col > span:not(.row) {
    display: flex;
    flex-direction: column;
    gap: var(--sp-space-0-5);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-space-2);
    align-items: center;
  }
  .short {
    max-width: 12rem;
  }
  .block {
    margin-top: var(--sp-space-4);
  }
  .cmd {
    display: flex;
    align-items: center;
    gap: var(--sp-space-2);
  }
  .cmd pre {
    margin: var(--sp-space-1) 0;
    overflow-x: auto;
    flex: 1;
    min-width: 0;
  }
  .dry {
    padding: var(--sp-space-3) var(--sp-space-4);
    border: var(--sp-border-width) solid var(--sp-border);
    border-radius: var(--sp-radius-3);
    background: var(--sp-bg-panel);
  }
  .dry h2 {
    font-size: var(--sp-text-md);
    margin-bottom: var(--sp-space-2);
  }
  .fullprompt {
    margin: var(--sp-space-3) 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 24rem;
    overflow: auto;
    padding: var(--sp-space-2);
    background: var(--sp-bg-raised);
    border-radius: var(--sp-radius-2);
  }
</style>
