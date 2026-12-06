# Draft session prompts for review

This prompt is self-contained. If a `task-session-prompt` skill is available,
use it; otherwise follow the rules below. Do NOT start delivery work, do NOT
save prompts into any store and do NOT launch sessions.

$reply_line The drafts themselves stay in English; only your explanation to
the user follows that language.

## Tasks to draft (one prompt per session)

$task_list

## Rules

- Read each task from its source first. The source owns scope, acceptance
  criteria, dependencies, priority and status. Never invent requirements:
  write `MISSING: <fact>` where a fact is unknown.
- Each prompt must be self-contained and copyable, and include: canonical task
  reference, goal, checkout (or `UNRESOLVED` - never guess one), dependencies,
  constraints, acceptance criteria or a link to them, and the requested
  delivery endpoint (default: $endpoint).
- Each prompt must tell the receiving agent to reread the task source and the
  repository instructions before acting, to verify each acceptance criterion
  with direct evidence at a specific revision, and that a green build alone is
  not acceptance.
- With several tasks: recommend an order, point out conflicts (same files,
  dependencies, competing changes), and only suggest parallel work in the same
  repository if separate checkouts (worktrees) are available.
- Write each draft in English and end it with this exact line, so the session
  that runs it talks to the user in the right language:
  `$reply_line`

## Output format

Print the drafts in this exact format so they can be reviewed and then saved
with `session-prompts import <file>` (saving is a separate, human step):

    <!-- batch-note -->
    Recommended order, conflicts and open questions.
    <!-- /batch-note -->

    <!-- session-prompt task="<canonical task reference>" checkout="<absolute path or UNRESOLVED>" title="<short title>" priority="<P0-P4 if known>" endpoint="<endpoint>" reply-language="$reply_attr" -->
    <prompt body>
    <!-- /session-prompt -->

If you can write files, also write the drafts to
`$drafts_file` and say so. Then stop and wait for review.
