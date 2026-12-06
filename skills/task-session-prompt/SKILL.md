---
name: task-session-prompt
description: >-
  Read one or more task references (GitHub Issue, Jira or other tracker issue,
  or versioned Markdown task) and draft one copyable, self-contained prompt per
  delivery session, with order and conflicts for several tasks. Use when asked
  to prepare, draft or write a session prompt for a task. Drafting never saves
  or launches anything.
---

# Task session prompt

Turn task references into prompts that a fresh agent session can execute
without this conversation. The source task owns scope, acceptance criteria,
dependencies, priority and status; the prompt only points at it and adds the
session's operating context.

## Boundaries

- Draft only. Do not save prompts (`session-prompts import` is a separate,
  human-reviewed step), do not open sessions and do not start delivery.
- Never invent requirements. When a fact is missing or cannot be read, write
  `MISSING: <fact>` in the draft and list it in the batch note.
- Never guess a checkout. Use one supplied by the user, a configured mapping
  (`[checkouts]` in the session-prompts config) or the repository that versions
  a Markdown task. Otherwise write `UNRESOLVED`.

## Language

Talk to the person in the language they explicitly request; otherwise the
language they are writing in; otherwise ask once. The system locale may be
offered only as a suggestion when asking, never used as the answer.
Drafted prompts are reusable artifacts and stay in English. End each draft
with one reply-language line for the session that will run it, for example
`Reply to the user in Brazilian Portuguese (pt-BR).`; when no language was
requested, use `Reply to the user in the language they write in.` and leave
the `reply-language` attribute empty. Your explanation around the drafts
(order, conflicts, questions) is in the person's language. Keep commands,
flags, paths, IDs, task references and acceptance-criteria text quoted from
the source verbatim.

## Read each task

| Source | How to read |
| --- | --- |
| GitHub Issue | `gh issue view <n> --repo <owner/repo> --comments` (set `GH_HOST` for Enterprise) |
| Markdown task | Read the file: front matter (`id`, `title`, `status`, `priority`, `depends_on`, `checkout`) and body |
| Jira / other tracker | Use the access available. If none, use the brief the user supplied and mark every unconfirmed fact |

Identify each task by its canonical reference
`<source>:<instance>/<project>#<id>` (for example
`github:github.com/owner/repo#12`). Identical visible ids in different
repositories or tracker instances are different tasks.

## Each prompt contains

1. Canonical task reference and a link or read command.
2. Goal in one or two sentences, quoting the source rather than paraphrasing
   scope.
3. Checkout (absolute path) or `UNRESOLVED`.
4. Dependencies and whether they are done (state unknown ones as unknown).
5. Constraints: repository instructions to read first (AGENTS.md, CLAUDE.md,
   CONTRIBUTING), branch/worktree rules, things not to touch.
6. Acceptance criteria copied from the source, or a link to them when long.
7. Requested delivery endpoint: `local` (default), `commit`, `pr`, `merge`,
   `release` or `deploy`, and whether tracker status updates are authorized.
8. Verification expectation: reread the source before acting; verify each
   criterion with its own evidence at a named revision; a green build alone is
   not acceptance; finish with a report and a resume point.

The prompt must work even if the receiving agent has none of these skills, so
state the rules in the prompt instead of naming a skill.

## Several tasks

- Recommend an order (dependencies first, then priority).
- Name conflicts: overlapping files or modules, competing changes, shared
  migrations, one task invalidating another.
- Recommend parallel sessions in the same repository only when separate
  checkouts (for example Git worktrees) exist for each; otherwise sequence them.

## Output format

Emit drafts in the format `session-prompts import` reads, so the reviewed text
can be saved unchanged:

```markdown
<!-- batch-note -->
Recommended order, conflicts, MISSING facts and open questions.
<!-- /batch-note -->

<!-- session-prompt task="github:github.com/owner/repo#12" checkout="/abs/path/repo" title="Short title" priority="P1" endpoint="pr" reply-language="pt-BR" -->
...prompt body, in English...

Reply to the user in Brazilian Portuguese (pt-BR).
<!-- /session-prompt -->
```

Attributes: `task` (required), `checkout` (path or `UNRESOLVED`), `title`,
`priority` (`P0`-`P4`, `high`, ...), `endpoint`, `reply-language` (a tag such
as `pt-BR`, stored as metadata; it does not change the prompt's identity). A template lives in
`templates/prompt-batch.md` in the toolkit.

After presenting drafts, stop. Tell the user how to save them after review:
`session-prompts import <file>`.
