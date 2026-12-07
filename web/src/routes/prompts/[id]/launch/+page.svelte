<script lang="ts">
  import { goto } from "$app/navigation"
  import { page } from "$app/state"
  import { api } from "#lib/api.ts"
  import Message from "#lib/components/Message.svelte"
  import ReviewPanel from "#lib/components/ReviewPanel.svelte"
  import type { PromptDetail } from "#lib/types.ts"

  const id = $derived(Number(page.params.id))
  let detail = $state<PromptDetail | null>(null)
  let error = $state<string | null>(null)
  $effect(() => {
    void api
      .get<PromptDetail>(`/api/prompts/${id}`)
      .then((d) => (detail = d))
      .catch((e: Error) => (error = e.message))
  })
  const params = $derived(page.url.searchParams)
</script>

<div class="page">
  {#if error}
    <Message role="alert">{error} <a href="/prompts">Back to prompts</a></Message>
  {:else if detail}
    {#if detail.prompt.status === "archived"}
      <Message role="alert">Prompt #{id} is archived; unarchive it first. Nothing was created. <a href="/prompts/{id}">Open prompt #{id}</a></Message>
    {:else}
      {#key id}
        <ReviewPanel
          kind="launch"
          heading="Review launch · #{id} {detail.prompt.title ?? ''}"
          input={{ promptId: id, harness: params.get("harness") ?? undefined, workspace: params.get("workspace") ?? undefined }}
          oncancel={() => void goto(`/prompts/${id}`)} />
      {/key}
    {/if}
  {:else}
    <div class="skeleton"><span></span><span></span></div>
  {/if}
</div>
