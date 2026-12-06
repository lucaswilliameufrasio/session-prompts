# Verification record

Revision verified: `5a46e7adbc180521dcaf48f9f4a6c555e6c925ce` (2026-12-05), Linux,
Python 3.14.10, Herdr 0.9.3.

## Simulated (automated suite: `scripts/check.sh`, 16 tests, all passing)

Runs the CLI as a subprocess from a temporary directory outside the toolkit,
against two synthetic Git repositories and a temporary SQLite database. Herdr,
`gh`, Claude Code and OpenCode are **fakes** (`tests/fakes/`). The fake Herdr
spawns the submitted command as a real process and reports its real `/proc`
argv, so the runner and argv preservation are exercised end to end.

| Requirement | Test |
| --- | --- |
| Identical visible ids stay distinct (Markdown `T-1` in two repos, `#1` in two GitHub repos) | `test_identical_visible_ids_stay_distinct` |
| Reimports deduplicate; batch notes kept | `test_reimport_is_deduplicated_and_batch_note_kept` |
| Conflicting prompts kept until one is archived; archive/unarchive | `test_conflicting_prompts_are_kept_until_archived` |
| Retrieve prompts; `show --body`, `show --command` | `test_show_body_and_command` |
| `start` with an empty store; routed to a non-focused workspace by id | `test_start_with_empty_store_routes_to_selected_workspace` |
| Multiline prompt with spaces, quotes, `$`, backslash, leading `--` preserved exactly | `test_launch_by_workspace_id_preserves_multiline_prompt`, `test_exec_runs_in_current_terminal_without_herdr` |
| Ambiguous and missing workspace labels create no tab | `test_ambiguous_and_missing_workspace_create_no_tab` |
| Missing harness / checkout / unsupported harness fail before any Herdr call | `test_missing_harness_and_checkout_fail_before_any_tab` |
| Startup failure after tab creation reports the existing tab, no second tab | `test_startup_failure_after_tab_reports_existing_tab_only` |
| Submission failure, wrong cwd, wrong workspace detected after tab creation | `test_command_submission_and_destination_failures` |
| `generate` drafts only, saves nothing, unresolved checkout stays `UNRESOLVED` | `test_generate_opens_drafting_session_without_saving` |
| `next`: priority order, blockers, unknown status never ready, data age | `test_next_ranks_ready_work_and_never_treats_unknown_as_ready` |
| GitHub via `gh` (fake), manual `record`, adapter boundary (synthetic) | `test_github_source_via_gh_and_manual_and_adapter_paths` |
| A passing build does not mark an unverified criterion complete | `test_passing_build_does_not_accept_unverified_criterion` |
| Database inside Git refused | `test_database_inside_git_is_refused` |

## Real Herdr (manual, once, no agent session)

Against the real Herdr server, with a **fake harness** installed as `claude`
(a script that sleeps; no agent was started), from a temporary database:

- `launch` resolved a workspace by its label to its id while a different
  workspace was focused, created a tab and its root pane there, and reported
  `Startup: confirmed`.
- `herdr tab get` and `herdr pane get` reported the resolved `workspace_id` and the
  pane cwd equal to the synthetic checkout.
- The confirmation required the prompt (three lines with double spaces,
  quotes, `$HOME`, a backslash and a leading `--`) to appear as one identical
  argv element in `herdr pane process-info --pane`; it did.
- The tab was closed afterwards with `herdr tab close <tab_id>`.
- `doctor`, `--dry-run` for `generate`/`launch`/`start`, and the missing
  workspace error were also run against the real `herdr workspace list`.

Observed: environment variables of the calling shell do not reach the pane
(the pane shell inherits the Herdr server's environment). The launcher does
not depend on them; the spec file carries everything.

Observed: Herdr's agent detection reported `agent: claude` for the fake
script named `claude`, so detection is a weak signal on its own. The launcher
therefore also requires the exact-prompt argv match.

## Not verified

- A real Claude Code, OpenCode, Grok or Antigravity session started through `launch`, `start` or
  `generate` (not opened, by request). Their entry points come from their
  `--help`: `claude [--name] <prompt>`, `opencode <dir> --prompt <prompt>`.
- GitHub Issues against the real API (only the fake `gh`).
- Any real Jira or other tracker; only the adapter boundary and manual path.
- The manual bootstrap prompt executed end to end by an agent.
- Skill discovery inside Claude Code / OpenCode (installation is documented,
  not performed).
- macOS; fish/zsh/bash pane shells beyond the one in use (the submitted
  command uses only quoting valid in all three).

## Installer and release (v0.1.0)

- `scripts/check.sh` now also runs `tests/test_install.py` (5 tests, temporary
  HOME): fresh install, same-version no-op, update, refused and allowed
  downgrade, unknown install needing `--force`, command running from any
  directory, skill links that never overwrite real directories or foreign
  links, deterministic package with checksums, offline remote installer, and a
  tampered archive refused. `publish-release.sh` refuses `LOCAL-ONLY` assets.
- v0.1.0 prepared locally (annotated tag `v0.1.0`), packaged with the gate
  passing at the tagged commit (recorded in the release notes), and installed on the development
  machine with `session-prompts-installer.sh --from-dir ... --skills`.
- Published as https://github.com/lucaswilliameufrasio/session-prompts/releases/tag/v0.1.0
  with `scripts/publish-release.sh`. The real `curl | sh` installer
  (`releases/latest/download/session-prompts-installer.sh`) was then run once in
  a temporary HOME: it downloaded, verified the checksum, installed v0.1.0 and
  linked the skills.
- Not verified: macOS.

## Harnesses, macOS CI and reply language (after v0.1.0)

- Grok (`grok <prompt>`) and Antigravity (`agy --prompt-interactive <prompt>`)
  are covered by the simulated suite (exact argv, confirmed startup through
  Herdr agent names `grok` and `agy`, which real Herdr reports for those
  agents). No real Grok or Antigravity session was opened.
- `.github/workflows/ci.yml` runs `scripts/check.sh` on Ubuntu and macOS with
  Python 3.11 and the latest 3.x. The fake Herdr falls back from `/proc` to the
  argv recorded by the fake harness on macOS. `actionlint` passed locally.
  Action refs were resolved with `git ls-remote` on 2026-12-06 (the GitHub API
  was rate-limited, so release notes and advisories were not read).
- Reply language: tests cover `--reply-language`, the config default, the
  fallback line when neither is set (with a foreign `LANG`/`LC_ALL` that must be
  ignored), a saved prompt whose reply language changes without a duplicate,
  replacement of a drafted reply line, and a source scan proving no code reads
  the locale.
