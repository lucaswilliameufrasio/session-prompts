<script lang="ts">
  import { goto } from "$app/navigation"
  import { page } from "$app/state"
  import { tick } from "svelte"
  import { api } from "#lib/api.ts"
  import Kbd from "#lib/components/Kbd.svelte"
  import ReviewPanel from "#lib/components/ReviewPanel.svelte"
  import Segmented from "#lib/components/Segmented.svelte"
  import WorkspacePicker from "#lib/components/WorkspacePicker.svelte"
  import { ENDPOINTS, HARNESSES } from "#lib/format.ts"
  import { useShortcut } from "#lib/keyboard/registry.svelte.ts"
  import type { ProjectDefaultsRow, ReviewInput } from "#lib/types.ts"

  let taskRef = $state(page.url.searchParams.get("task") ?? "")
  let checkout = $state("")
  let checkoutFromDefault = $state(false)
  let harness = $state("")
  let workspace = $state("")
  let endpoint = $state("local")
  let tracker = $state(false)
  let reply = $state("")
  let taskError = $state<string | null>(null)
  let review = $state<ReviewInput | null>(null)

  async function loadDefaults() {
    const ref = taskRef.trim()
    if (!ref) return
    try {
      const d = await api.get<ProjectDefaultsRow | null>(`/api/defaults?project=${encodeURIComponent(ref)}`)
      if (d) {
        if (!checkout && d.checkout) {
          checkout = d.checkout
          checkoutFromDefault = true
        }
        if (!harness && d.harness) harness = d.harness
        if (!workspace && d.workspace) workspace = d.workspace
      }
    } catch {
      // an invalid ref is reported by the review
    }
  }

  $effect(() => {
    if (taskRef) void loadDefaults()
  })

  function toReview() {
    if (!taskRef.trim()) {
      taskError = "Enter the task reference, for example gh:owner/repo#12."
      void tick().then(() => document.getElementById("st-task")?.focus())
      return
    }
    taskError = null
    review = {
      taskRef: taskRef.trim(),
      checkout: checkout.trim() || undefined,
      harness: harness || undefined,
      workspace: workspace || undefined,
      endpoint,
      trackerUpdates: tracker,
      replyLanguage: reply.trim() || undefined,
    }
  }

  useShortcut("submit", () => {
    if (review) return false
    toReview()
  })
</script>

<div class="page">
  {#if review}
    <ReviewPanel kind="start" heading="Review start · {review.taskRef}" input={review} oncancel={() => (review = null)} />
  {:else}
    <form class="form" novalidate onsubmit={(e) => { e.preventDefault(); toReview() }}>
      <h1 data-focus-heading>Start now</h1>
      <p class="lede">Open a fresh delivery session for a task. Nothing is saved.</p>

      <div class="field">
        <label for="st-task">Task ref</label>
        <input id="st-task" class="input mono" bind:value={taskRef} onblur={() => void loadDefaults()} autocomplete="off" spellcheck="false" aria-invalid={taskError !== null} aria-describedby="st-task-help" />
        {#if taskError}<p id="st-task-help" class="helper error-text"><span aria-hidden="true">✕</span> {taskError}</p>
        {:else}<p id="st-task-help" class="helper">gh:owner/repo#12 · md:path/to/T-1.md · jira:KEY-12</p>{/if}
      </div>
      <div class="field">
        <label for="st-checkout">Checkout</label>
        <input id="st-checkout" class="input mono" bind:value={checkout} oninput={() => (checkoutFromDefault = false)} autocomplete="off" spellcheck="false" aria-describedby="st-checkout-help" />
        <p id="st-checkout-help" class="helper">{checkoutFromDefault ? "from project default · " : ""}Required, never guessed: prefilled only from project defaults or config.</p>
      </div>
      <div class="field">
        <span class="field-label">Harness</span>
        <Segmented label="Harness" options={[{ value: "", label: "default" }, ...HARNESSES.map((h) => ({ value: h }))]} bind:value={harness} />
      </div>
      <div class="field">
        <label for="st-ws">Workspace</label>
        <WorkspacePicker id="st-ws" bind:value={workspace} describedby="st-ws-help" />
        <p id="st-ws-help" class="helper">Required unless the project has a default. Never the focused workspace by accident.</p>
      </div>
      <div class="field">
        <span class="field-label">Endpoint</span>
        <Segmented label="Endpoint" options={ENDPOINTS.map((e) => ({ value: e }))} bind:value={endpoint} describedby="st-ep-help" />
        <p id="st-ep-help" class="helper {['merge', 'release', 'deploy'].includes(endpoint) ? 'warn-text' : ''}">
          {#if endpoint === "merge"}<span aria-hidden="true">◆</span> The agent may merge to the default branch.
          {:else if endpoint === "release"}<span aria-hidden="true">◆</span> The agent may publish a release.
          {:else if endpoint === "deploy"}<span aria-hidden="true">◆</span> The agent may deploy.
          {:else}How far the agent may go. local changes nothing outside the checkout.{/if}
        </p>
      </div>
      <label class="checkbox"><input type="checkbox" bind:checked={tracker} /> Agent may update the task status in the tracker</label>
      <div class="field">
        <label for="st-reply">Reply in</label>
        <input id="st-reply" class="input mono short" bind:value={reply} placeholder="e.g. pt-BR" aria-describedby="st-reply-help" />
        <p id="st-reply-help" class="helper">Optional; otherwise the config default, else the language the person writes in.</p>
      </div>
      <div class="actions">
        <button type="submit" class="btn primary">Review start <Kbd combo="mod+enter" /></button>
        <button type="button" class="btn ghost" onclick={() => history.length > 1 ? history.back() : void goto("/prompts")}>Cancel</button>
      </div>
    </form>
  {/if}
</div>

<style>
  .form {
    max-width: 40rem;
    display: flex;
    flex-direction: column;
    gap: var(--sp-space-4);
  }
  .short {
    max-width: 12rem;
  }
</style>
