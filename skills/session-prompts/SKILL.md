---
name: session-prompts
description: >-
  Save reviewed task prompts, pick the next one and open agent sessions in a
  Herdr workspace with the session-prompts CLI. Use to save, list, prioritize
  or launch task sessions; saving and launching are separate actions.
---

# Session prompts

The `session-prompts` CLI keeps reviewed prompts in a SQLite database outside
Git (shared across projects) and opens sessions in Herdr. The source task owns
scope and status; the store owns saved prompts and launch history. Nothing in
this workflow writes to a tracker.

Run `session-prompts --help` and `session-prompts <command> --help` before
relying on a flag. If the CLI is not on PATH, `session-prompts paths` (or the
toolkit's `bin/session-prompts`) shows where it lives.

## Separate actions - do only what was asked

| Request | Command | Never also |
| --- | --- | --- |
| Save reviewed drafts | `session-prompts import <file>` (or `-` for stdin) | launch |
| Browse | `session-prompts list [--all]`, `show <id>` | archive |
| What next | `session-prompts sync <targets>` then `session-prompts next` | start work |
| Launch a saved prompt | `session-prompts launch <id> --harness <h> --workspace <ws>` | edit the prompt |
| Start without a saved prompt | `session-prompts start <ref> --cwd <checkout> --harness <h> --workspace <ws> [--endpoint <e>]` | save a prompt |
| Draft prompts in a session | `session-prompts generate <ref>... --harness <h> --workspace <ws>` | save or deliver |
| Run here, no Herdr | `session-prompts exec <id> --harness <h>` | open a tab |
| Retire a prompt | `session-prompts archive <id>` / `unarchive <id>` | change the tracker |

Start or launch sessions only when the user asks. Use `--dry-run` to show the
plan and prompt without creating anything.

## Inputs are runtime values

- Harness: `claude`, `opencode`, `grok` or `antigravity` (alias `agy`). Workspace: Herdr workspace id or unique
  label; never fall back to the active workspace. If missing, ask once.
- Checkout: `start` requires `--cwd`; `launch`/`exec` use the checkout recorded
  with the prompt (`set-checkout <id> <path>` if unresolved). Never guess one and
  never switch branches in the user's terminal.

## Reading launch results

The CLI reports three separate facts: tab created, command submitted and
startup (confirmed, uncertain or failed). Startup is confirmed only when the
harness is the pane's foreground process with the exact prompt as one argv
element and Herdr's agent detection reports it. If the result is uncertain or
failed after the tab exists, report the workspace, tab, pane, checkout and
harness, and **do not open another tab**; suggest `herdr pane read <pane>` and,
if unwanted, `herdr tab close <tab>`.

Exit codes: 0 confirmed, 2 validation error (nothing created), 4 uncertain,
5 failed.

## Conflicts

Reimporting an identical prompt is skipped. A different active prompt for the
same task is kept alongside the existing one and reported as a conflict; ask
the user which to archive. Do not archive on your own.

## No toolkit on this machine

Use the manual bootstrap prompt in the toolkit
(`bootstrap/manual-bootstrap-prompt.md`): it explains `herdr workspace list`,
tab creation with an explicit workspace and checkout, and starting the harness
in the returned pane.

## Interfaces

The same store and operations are available as a CLI, a terminal UI
(`session-prompts tui`) and a local web app (`session-prompts web`, loopback
only). Suggest the TUI or web app when the person wants to browse, edit or
review visually; use the CLI yourself (it is scriptable and prints exact
reports). `session-prompts update` updates all three.

## Language

Talk to the person in the language they explicitly request; otherwise the
language they are writing in; otherwise ask once. The system locale may be
offered only as a suggestion when asking, never used as the answer.
Stored artifacts (saved prompts, skills, templates, docs) stay in English.

Every kickoff the CLI sends carries one line telling the receiving session
which language to use with the person. Resolution order: `--reply-language
<tag>`; the language saved with the prompt (`import --reply-language`, the
`reply-language` batch attribute, or `set-reply-language <id> <tag>`);
`[defaults] reply_language` in the local config; otherwise "reply in the
language the person writes in". Pass `--reply-language` with the person's
language when you know it. The reply language is metadata: changing it never
creates a different prompt.

## Teaching or explaining the workflow

When someone asks to learn the workflow or to be taught, use the toolkit's
`docs/usage-guide.md` (operator steps) or `docs/teaching-guide.md` (for a
teacher), delivered in the person's language by the rule above. Translate
explanations only: keep commands, flags, expected output, paths and IDs
verbatim. Do not save translated copies in the repository.
