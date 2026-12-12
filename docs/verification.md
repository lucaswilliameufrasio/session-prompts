# Verification record

## TypeScript rewrite (branch `feat/typescript-rewrite`, uncommitted on top of `e531580`)

Node.js 26.13.1, TypeScript 7.0.2 (`tsc --noEmit`), Linux, 2026-12-06. Not yet
run on Node 24 or macOS locally; CI covers ubuntu/macos x node 24/26 once it runs.

`scripts/check.sh` passed: `sh -n` on every shell script, `tsc --noEmit -p .`,
`bin/session-prompts --help`, and `node --test tests/*.test.ts`: **35 tests,
all passing** (`toolkit.test.ts` 20 ported from `test_toolkit.py`,
`install.test.ts` 6 = the 5 from `test_install.py` plus a Node < 24 refusal,
`features.test.ts` 9 new). `toolkit.test.ts` also passed with
`FAKE_HERDR_NO_PROC=1` (the macOS path of the fake Herdr). The fakes
(`tests/fakes/herdr`, `fake-harness`, `gh`, `tracker-adapter`) are Node
scripts; Python is no longer needed. `actionlint` (1.7.12) and `shellcheck`
(0.11.0) passed.

| Requirement | Test |
| --- | --- |
| All v0.2.0 behaviour (identity, dedup, conflicts, launch states, exact argv through the sh runner, reply language, readiness, sources, acceptance) | the 20 tests in `tests/toolkit.test.ts` |
| Edit keeps versions; restore recorded as a new version; `$EDITOR` path | `edit keeps earlier versions; restore is recorded as a new version` |
| Editing to another active prompt's text is refused; conflicts resolve only by archive | `editing to another active prompt's text is refused; ...` |
| Project defaults: option > prompt checkout > project default > config; `start` without `--cwd` | `project defaults resolution order` |
| A stored workspace that became ambiguous or vanished is an error, no tab, never the focused one | `a stored workspace that no longer resolves is an error, ...` |
| `doctor`: missing harness, unreachable/missing Herdr, does not create the DB | `doctor reports missing harness and unreachable herdr ...` |
| v0.1 and v0.2 databases migrated in place; v0.2 body hash reproduced | `v0.1 and v0.2 databases are migrated in place ...` |
| `update --check` from the releases/latest redirect (local fake server); refused from a Git checkout | `update --check reads the latest release from the redirect ...` |
| `update` downloads and runs the newer installer with `--skills` | `update downloads and runs the newer release installer ...` |
| Typed operations API: structured errors, JSON-serialisable plan, launch report | `operations API returns structured validation errors and plain data` |

Migration and parity against real data (copies only; the real database's
SHA-256 was the same before and after):

- A database written by the Python v0.2.0 CLI (`sync`, `import` with a batch
  note and `reply-language`, a conflicting `add`, `record`, `exec`, `archive`)
  and a copy of the real `~/.local/share/session-prompts/prompts.db` were read
  by both CLIs. `list --all`, `list --all --json`, `show <id>`,
  `show <id> --body`, `history` and `next` printed byte-identical output; the
  only differences were the toolkit path in `show --command` and the age of
  the task snapshot in `next`.
- The TS CLI added `prompt_versions` and `project_defaults` and set
  `schema_version` 2; the Python v0.2.0 CLI still reads the upgraded copy.
  Re-importing the same texts (also with different trailing whitespace) was
  skipped as identical, so body hashes match.
- `update --check` was run once against github.com (a HEAD on
  `releases/latest`, not the API): `latest: v0.2.0`, `up to date`.

Not verified in this round: a real Herdr launch with the new sh runner (only
the fake Herdr, which runs the submitted command with `sh -c`; real Herdr types
it into the pane shell), a real `update` of an installed copy from GitHub,
Node 24, macOS, and the TUI/web front ends (built separately on
`src/core/operations.ts`).

## v0.2.0 and earlier (Python implementation)

Revision verified: `5a46e7adbc180521dcaf48f9f4a6c555e6c925ce` (2026-12-05), Linux,
Python 3.14.10, Herdr 0.9.3.

### Simulated (automated suite: `scripts/check.sh`, 16 tests, all passing)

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

### Real Herdr (manual, once, no agent session)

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

### Not verified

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

### Installer and release (v0.1.0)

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

### Harnesses, macOS CI and reply language (after v0.1.0)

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

## TypeScript rewrite, terminal UI and web app (branch feat/typescript-rewrite, 2026-12-06)

All launches below are SIMULATED (fake Herdr and fake harnesses from
`tests/fakes/`); no real Herdr tab or agent session was opened.

- `sh scripts/check.sh`: shell syntax, `tsc --noEmit` (TypeScript 7.0.2),
  `--help`, 49 `node:test` tests (toolkit 20, install 6, features 9, TUI 5,
  web 9) and `svelte-check` (0 errors, 0 warnings).
- Data parity with v0.2.0: outputs of `list`, `show`, `history`, `next` were
  byte-identical between the Python v0.2.0 CLI and the TypeScript CLI on a
  v0.2.0 database; migration adds `prompt_versions` and `project_defaults`;
  the real database was not written (checksum unchanged).
- TUI in a real PTY (Python `pty` driver): alternate screen entered and left
  (terminal restored), list, detail, multiline edit saved as a new version,
  resize to 64x18 and 40x10 ("Terminal too small"), exit code 0.
- Web app in Chromium (Playwright 1.65.2) against the built app: create, edit,
  version compare and restore, archive/unarchive, launch review choosing a
  non-focused workspace, launch, direct start, failure after tab creation,
  ambiguous workspace, missing harness, Herdr unavailable with CLI fallback,
  keyboard-only navigation; screenshots at 1440, 1024 and 390 px reviewed.
- Cross-interface flow on one temporary database: a multiline prompt saved in
  the web app (browser) was read by the CLI, edited in the TUI (real PTY),
  seen edited by the CLI and the web app, archived in the TUI and seen as
  archived by the CLI and the web app; version 1 stayed recoverable
  (`versions 1 --json` and the web history link).

Real Herdr, v0.3.0 installed (2026-12-07): `launch` of a saved multiline
prompt (single and double quotes, `$HOME`, backticks, backslash) to a
workspace chosen by id that was not the focused one, with a FAKE harness named
`claude` (records argv and cwd, then sleeps; not an agent session). Report:
tab created, command submitted, startup confirmed (exit 0); the harness got
the exact prompt and the checkout as cwd; focus did not move; the tab was
closed afterwards. `update --check` reported v0.3.0 up to date. CI passed on
ubuntu and macOS with Node 24 and 26.

Not verified: `update` replacing an installed copy with a newer release
(possible only once a release newer than v0.3.0 exists); a launch into a real
agent harness (deliberately not opened for testing).

## Keyboard traps (2026-12-10, after a report that the TUI Start tab trapped keys)

- TUI: new test `every tab and every view can reach the other tabs with the
  keyboard only` (all 25 tab-to-tab moves; Start field; search; detail;
  versions; help; clean and changed forms; launch review). Real PTY: Esc leaves
  the Start field, digits switch tabs again, Alt+4 switches from inside the
  field, terminal restored.
- Web, Chromium (Playwright): exploratory pass over 10 pages and every visible
  text field (40): typing `g l` in a field never navigates; Escape leaves the
  field and `g s` then navigates; Tab never traps focus; Ctrl+K and `?` open
  and Escape closes them. 0 problems after the fixes. Console shows only the
  expected 422 plan errors (no Herdr in that run).
