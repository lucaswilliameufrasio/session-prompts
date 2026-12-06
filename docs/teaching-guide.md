# Teaching guide

For someone teaching the session-prompts workflow to another person. It does
not repeat the usage guide: the learner follows
[usage-guide.md](usage-guide.md) for exact commands; this guide is about what
to explain, in what order, how to practise and how to tell the learner is
ready.

Plan about 60-90 minutes: 15 for concepts, 10 for the demo, 30-45 for the
exercise, 15 for the final check.

## Learning objectives

By the end the learner can, without help:

1. Explain the difference between a task source and a saved prompt, and which
   one owns scope and status.
2. Take a task from reference to a saved, reviewed prompt and launch it later.
3. Start a delivery session directly for a task, in a named Herdr workspace
   and an explicit checkout.
4. Read a launch report and act correctly when startup is uncertain.
5. State the authorized delivery endpoint for a session and explain why a
   green build is not acceptance.

## Concepts to explain first, and why

Explain these before touching a terminal. Each one prevents a specific,
costly mistake.

1. **Task source vs. saved prompt snapshot.** The tracker or Markdown file owns
   scope, acceptance criteria, dependencies, priority and status. A saved
   prompt is a reviewed snapshot that points at the task and adds operating
   context (checkout, endpoint, constraints). *Why first:* learners otherwise
   edit the prompt to change requirements, or trust a stale prompt over the
   source. Every session rereads the source.
2. **Task identity.** Source + instance + project + id. *Why:* `T-1` exists in
   many repositories; mixing them launches work in the wrong place.
3. **Saving vs. launching.** `import` stores; `launch`/`start` open a session.
   They are never combined, and `generate` only drafts. *Why:* a reviewed
   prompt is the safety step; launching unreviewed text skips it.
4. **Workspace resolution.** Exact id, else unique label, never the focused
   workspace. *Why:* the learner's active workspace is usually the one they
   are typing in, not where the work belongs; silent fallback scatters
   sessions.
5. **Delivery endpoint and evidence.** The endpoint (`local`, `commit`, `pr`,
   `merge`, `release`, `deploy`) is how far the agent may go; `local` is the
   default. A criterion is met only by its own evidence at a named revision.
   *Why:* "tests pass" is the most common false claim of done.

6. **Reply language.** Saved prompts and kickoffs stay in English; one line
   tells the new session which language to use with the person
   (`--reply-language`, the prompt's saved language, the config default, else
   the language the person writes in). *Why:* learners otherwise translate the
   prompt itself, creating duplicates, or expect the CLI to guess from the
   system locale, which it never does.

Ask the learner to restate each concept in one sentence before moving on.

## Live demo (about 10 minutes)

Use the usage guide's setup (steps 2-3) on your machine with a throwaway
database, sharing your screen. Narrate *why* at each step, not just *what*:

1. `sync` the two demo repositories; point at the two `T-1` keys (concept 2).
2. `next`; point at the data age and at the blocked task (unknown dependency
   is a blocker, not "probably fine").
3. Import the demo draft twice; show the skip (concept 3).
4. `launch 1 ... --dry-run` against a workspace that is **not** the focused
   one; show that the plan names that workspace's id (concept 4).
5. `start ... --dry-run`; read the kickoff prompt aloud, stopping at the
   endpoint line and the "green build alone" line (concept 5).
6. `verify-report examples/ledger.json`; show `Accepted: no` even though all
   gates passed.

Keep the demo on `--dry-run` so nothing is opened while you talk.

## Hands-on exercise

Setup (learner does this, using the usage guide):

- A temporary database: `export SESSION_PROMPTS_DB=$(mktemp -d)/prompts.db`.
- A synthetic task: copy `examples/demo-repo-a` to a temporary directory and
  `git init` it. Optionally add a second task file `tasks/T-2.md` with
  `depends_on: [T-1]`.
- A throwaway Herdr workspace created for the exercise, so tabs opened during
  practice are easy to find and close:
  `herdr workspace create --label sp-practice --cwd <demo dir>` (check
  `herdr workspace create --help` first). Close it at the end with
  `herdr workspace close <workspace_id>`.

Tasks for the learner:

1. Sync the synthetic tasks and explain the `next` output.
2. Write a draft for T-1 using `templates/prompt-batch.md` (or `generate` in the
   throwaway workspace), review it, and import it.
3. Edit the draft slightly and import again. Explain the conflict and resolve
   it by archiving one prompt.
4. Launch the saved prompt in the throwaway workspace while another workspace
   is focused.
5. Start a session for T-2 directly with `start`, choosing an endpoint and
   justifying it.
6. Close the tabs and the throwaway workspace.

If you do not want real agent sessions during practice, keep steps 4-5 on
`--dry-run` and do one real launch at the end.

## Checkpoints

The learner must show or explain, before continuing:

| After | Learner shows or explains |
| --- | --- |
| Exercise 1 | Why the two `T-1` tasks are different, and why T-2 is blocked |
| Exercise 2 | Which parts of the prompt come from the source and which are operating context |
| Exercise 3 | Why both prompts were kept, and that archiving does not touch the tracker |
| Exercise 4 | The workspace id in the report, and the three lines: tab created, command submitted, startup |
| Exercise 5 | The endpoint chosen and what the agent must not do beyond it; the reply-language line in the kickoff and where it came from |
| Any time | What they would do if startup were `uncertain` (inspect the existing tab; never open another) |

## Common mistakes and corrections

| Mistake | Correction |
| --- | --- |
| Editing the saved prompt to change requirements | Change the source task; regenerate or re-review the prompt |
| Passing the label of a workspace that has duplicates | Use the `workspace_id` from `herdr workspace list` |
| Relying on the focused workspace | Always pass `--workspace`; the CLI never falls back |
| Omitting or guessing `--cwd` | Use the checkout where the work belongs; `start` requires it |
| Re-running `launch` after `Startup: uncertain` | Read the existing pane first; close it deliberately before retrying |
| Treating `next` as live | Look at the data age; `sync` again |
| Reporting "tests pass" as done | Map each criterion to its own evidence at a SHA; try `verify-report` |
| Choosing `pr` or `merge` "to save time" | Default to `local`; go further only when publication was requested |
| Translating a saved prompt to get replies in another language | Keep the prompt in English; use `--reply-language` or `set-reply-language` |
| Expecting the system locale to pick the reply language | Set `reply_language` in the config or pass `--reply-language` |

## Final check

The learner completes both paths alone, on a fresh temporary database, in the
throwaway workspace. The teacher only observes: no hints, no typing.

1. Prepare for later: sync a synthetic task, draft and review a prompt, import
   it, check `next`, launch it in a non-focused workspace by id.
2. Start now: start a session for a second synthetic task with an explicit
   checkout, endpoint and reply language.
3. Report: for each launch, the workspace, tab, pane, checkout, harness and
   startup state; and what they would do if startup were uncertain.

Pass when both paths succeed, the right workspace and checkout were used, no
extra tabs were opened, and the learner can explain the endpoint and evidence
rule in their own words. Otherwise note which concept failed and repeat that
part only.

## Language when teaching

These guides are canonical in English. When someone asks to learn or to be
taught, deliver them in the person's language, chosen in this order: the
language they explicitly request; otherwise the language they are writing in;
otherwise ask once (the system locale may be offered as a suggestion, never
used as the answer). Translate explanations only; keep commands, flags,
expected output, paths and IDs verbatim. Do not store translated copies in the
repository.
