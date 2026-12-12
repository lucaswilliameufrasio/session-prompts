# session-prompts

A standalone toolkit for turning tasks into agent sessions, in any repository:

- **Prepare for later:** identify a task → draft a session prompt → review and
  save it → launch it later.
- **Start now:** identify a task → open a fresh interactive session in the
  chosen harness and Herdr workspace, without saving a prompt.
- **Deliver:** reread the task → implement against the specification → verify
  acceptance criteria → reach the authorized endpoint or report what blocks it.

It contains a CLI (`bin/session-prompts`, TypeScript on Node.js 24+), a typed
core API shared with the terminal UI and the web app, three agent skills,
reusable templates and a manual bootstrap prompt.

Guides:

- [Usage guide](docs/usage-guide.md) - step by step for the person operating the workflow.
- [Teaching guide](docs/teaching-guide.md) - for someone teaching the workflow to another person.
- [Making the skills available](docs/skills.md) - Claude Code, OpenCode, Grok and Antigravity, per project or personal.
- [Task sources](docs/task-sources.md) - GitHub, Markdown, other trackers and the manual path.
- [Installing and releasing](docs/releasing.md) - installer, versions, release flow.

## Layout

| Path | What |
| --- | --- |
| `bin/session-prompts` | CLI entry point (POSIX sh that runs `src/cli/main.ts` with Node.js); works from any directory, also through a symlink |
| `src/core/` | Core: store, sources, launcher, readiness, and `operations.ts`, the one typed API the CLI, TUI and web app call |
| `src/cli/` | CLI built on `src/core/operations.ts` |
| `src/tui/` | Terminal UI (`session-prompts tui`), drawn with [`tui`](https://www.npmjs.com/package/tui) |
| `src/web/server.ts` | Local web server (`session-prompts web`): serves `web/build` and a JSON API of named core operations |
| `web/` | Web app source (SvelteKit 3 + Svelte 5, static build); design spec in `docs/design/` |
| `skills/task-session-prompt/SKILL.md` | Draft one prompt per session from task references |
| `skills/session-prompts/SKILL.md` | Save, browse, prioritize and launch prompts |
| `skills/task-delivery/SKILL.md` | Orchestrate a task from specification to evidence |
| `templates/` | Kickoff prompts used by `start`/`generate`, prompt batch template |
| `bootstrap/manual-bootstrap-prompt.md` | Copyable prompt for machines without the toolkit |
| `examples/` | Synthetic tasks, config sample and evidence ledger |
| `install.sh` | Version-aware installer (`~/.local/bin`, optional skill links) |
| `scripts/` | `check.sh` (local gate), `prepare-release.sh`, `package-release.sh`, `publish-release.sh`, remote installer |
| `tests/` | `node:test` suites: end-to-end (simulated Herdr, gh and harnesses), new features, installer/release; fakes in `tests/fakes/` |

## Runtime

Node.js 24 or newer (the TypeScript sources run directly with Node's built-in
type stripping; no build step, no Python). SQLite comes from `node:sqlite`; the
only runtime npm dependency is `tui`, for the terminal UI. The web app is built
once into static files (`npm run build:web`); releases ship them prebuilt. `bin/session-prompts`
refuses to start with a clear message when `node` is missing or older than 24.
Development: `npm ci`, then `sh scripts/check.sh`.

## Install

```sh
sh install.sh --skills          # from this checkout or an extracted release archive
session-prompts --version
session-prompts doctor
```

Installs a versioned copy under `~/.local/share/session-prompts/releases/`,
links `~/.local/bin/session-prompts`, and with `--skills` links the bundled
skills for Claude Code, OpenCode, Grok and Antigravity. Same version: no-op;
older: refused without `--allow-downgrade`. Published releases also ship a
`curl | sh` installer. Details, uninstall and the release flow
(`prepare-release.sh` → `package-release.sh` → `publish-release.sh`) are in
[docs/releasing.md](docs/releasing.md).

Storage: one SQLite database outside Git, shared across projects. Default
`$XDG_DATA_HOME/session-prompts/prompts.db` (`~/.local/share/...`). Override with
`--db <path>` or `SESSION_PROMPTS_DB`. A database inside a Git work tree is
refused. Databases created by v0.1/v0.2 are upgraded in place (new tables
only; existing rows and their deduplication hashes are unchanged). Optional
configuration lives in `~/.config/session-prompts/config.toml` (see
`examples/config.toml`): default harness, checkout mappings, tracker adapters.
Per-project defaults (checkout, harness, workspace) live in the database, not in
any tracked file: see `defaults` below.

## Commands

| Command | Purpose |
| --- | --- |
| `import [file\|-]` / `add` | Save reviewed prompts (batches with notes). Identical reimports are skipped; a different active prompt for the same task is kept and reported as a conflict |
| `list`, `show <id>`, `show <id> --command` | Browse (`list --query`, `--project`, `--archived`, `--all`, `--json`); print a copyable launch/exec command |
| `edit <id> [--file F\|-] [--title T] [--note N]` | Change a saved prompt; with no file and no title it opens `$VISUAL`/`$EDITOR`. The previous text is kept as a version. Editing to the exact text of another active prompt of the same task is refused |
| `versions <id> [--show N]`, `restore-version <id> <n>` | Earlier versions of a prompt; restoring is itself recorded as a new version |
| `archive <id>...`, `unarchive <id>...` | Retire/restore prompts; never touches the tracker |
| `conflicts` | Tasks with several active prompts; resolved only by archiving the one you do not keep |
| `projects` | Projects with prompts, cached tasks or defaults |
| `defaults list\|set\|unset` | Per-project defaults: `defaults set <task-ref-or-project-key> [--checkout P] [--harness H [--model ID]] [--workspace W]`, `defaults unset <key> [--field F]` (the saved model only applies to its own harness) |
| `set-checkout <id> <path>` | Record the checkout of a saved prompt |
| `set-reply-language <id> <tag\|none>` | Record the language a session uses with the person (metadata, not deduplicated text) |
| `sync <ref\|dir\|gh:owner/repo>...` | Read task status from sources into a local cache |
| `record <ref> --status ... --brief <file>` | Manual path for trackers without an integration |
| `next` | Ready work by priority, blockers, ready tasks without prompts, data age; unknown status is never ready |
| `generate <ref>... --harness [--model ID] --workspace` | Open a session that drafts prompts for review (saves nothing) |
| `launch <id> --harness [--model ID] --workspace` | Open a saved prompt in a fresh Herdr tab |
| `start <ref> --cwd --harness [--model ID] --workspace [--endpoint]` | Open a fresh delivery session without a saved prompt |
| `exec <id> --harness [--model ID]` | Run a saved prompt in the current terminal, no Herdr |
| `history`, `verify-report <ledger.json>`, `paths` | Launch history, evidence check, locations |
| `doctor [--json]` | Read-only check: database (path, schema, counts), config, harness binaries, Herdr reachability and workspaces, `gh` presence, stale project defaults |
| `update [--check] [--version vX.Y.Z] [--repo owner/name]` | Update an installed toolkit (CLI, TUI and web) to the newest release; refused from a Git checkout |
| `tui` | Interactive terminal UI over the same database and operations |
| `web [--port N]` | Start the local web app on `127.0.0.1` (default port 4780) and print its URL |

`generate`, `launch` and `start` accept `--dry-run` (validate and print the plan
and prompt, create nothing), `--focus` and `--confirm-timeout`.

## Terminal UI and web app

Both are views over the same database, configuration and core operations as
the CLI: a prompt saved in one appears in the others, and launches follow the
same validation and three-state report. Neither changes tracker status.

```sh
session-prompts tui                 # from any directory; needs an interactive terminal
session-prompts web                 # prints http://127.0.0.1:4780/ ; Ctrl+C stops it
session-prompts web --port 0        # pick a free port
```

TUI keys (also on screen; `?` shows them all):

| Where | Keys |
| --- | --- |
| Everywhere | `1`-`5` Prompts / Ready / Start / Launches / Settings, `?` help, `r` reload, `q` quit |
| Lists | `j`/`k` or arrows, `g`/`G`, `↵` open |
| Prompts | `/` search, `p` project filter, `s` active/archived/all, `N` new prompt, `l` review launch, `a` archive/restore (asks `y/N`) |
| Prompt | `e` edit (prior text kept as a version), `v` versions (`R` restores), `l` launch, `a` archive/restore |
| Forms | `Tab` next field, `Shift+Enter`/`Ctrl+J` new line, `Ctrl+S` save, `Esc` cancel |
| Launch review | `j`/`k` rows, `←`/`→` harness or workspace, `e` edit checkout / reply language / model, `↵` launch |
| Start | type task refs, `↵` review, `Ctrl+G` start now / generate drafts |

Web keys: `Ctrl/⌘+K` command palette, `?` shortcuts, `/` search, `j`/`k`
move, `l` review launch, `n` new prompt, `e` edit, `Ctrl/⌘+S` save,
`Ctrl/⌘+↵` launch from a review.

Nothing opens a session until you submit a review that shows the exact task,
checkout, harness, Herdr workspace (label and id) and command. The web server
binds loopback only, accepts writes only from its own page (Origin check plus
a per-process token), and never launches from a GET. If Herdr is not reachable
from the server, the web app shows the equivalent `session-prompts launch` /
`exec` command to copy.

Configuration: `~/.config/session-prompts/config.toml` (`$XDG_CONFIG_HOME`),
database `~/.local/share/session-prompts/prompts.db` (`$XDG_DATA_HOME`,
`SESSION_PROMPTS_DB`, `--db`). Per-project defaults are stored in the database,
editable from `defaults`, the TUI Settings tab or the web Settings page.

**Where launch settings come from.** For `launch`, `start`, `exec` and
`generate`, each of checkout, harness and workspace is taken from the explicit
option (`--cwd`, `--harness`, `--workspace`), else the saved prompt's own
checkout, else the project's saved defaults (`defaults set`), else the config
(`[checkouts]`, `[defaults]`). A saved workspace that no longer resolves to
exactly one Herdr workspace is an error that names it; the focused workspace
is never a fallback. The project key is the task key without `#<id>`, e.g.
`github:github.com/owner/repo` or `markdown:local/<repo path>`.

**Updating.** `session-prompts update --check` reports the running version and
the newest release, found from the redirect of
`https://github.com/<repo>/releases/latest` (no GitHub API call).
`session-prompts update` downloads that release's
`session-prompts-installer.sh` and runs it with `sh` (adding `--skills` when the
skills are linked); the installer verifies the archive checksum.

**Reply language.** Kickoff text stays in English; every kickoff adds one line
such as `Reply to the user in Brazilian Portuguese (pt-BR).` The language comes
from `--reply-language <tag>` (on `start`, `launch`, `exec`, `generate`,
`show --command`), else the saved prompt's metadata, else
`[defaults] reply_language` in the local config, else "the language the person
writes in". The system locale is never used.

### Examples

```sh
# Prepare for later
session-prompts generate gh:owner/repo#12 --harness claude --workspace tasks
session-prompts import ~/.local/share/session-prompts/drafts/drafts-YYYYMMDD-HHMMSS.md
session-prompts next
session-prompts launch 3 --harness claude --workspace tasks

# Start now (empty prompt store is fine)
session-prompts start gh:owner/repo#12 --cwd ~/code/repo --harness opencode --workspace tasks --endpoint pr
```

## How a launch works

1. Validate the checkout and the harness binary - nothing is created on failure.
2. Resolve the workspace from `herdr workspace list` by exact `workspace_id`,
   else a unique exact `label`. Missing or ambiguous stops; the focused
   workspace is never a fallback.
3. `herdr tab create --workspace <id> --cwd <checkout> --label "<task> · <title>"`
   → **tab created**.
4. Prove the destination: `herdr tab get` and `herdr pane get` must report the
   resolved workspace and the pane cwd must equal the checkout.
5. `herdr pane run <pane> "sh '<data dir>/launches/launch-<n>.sh'"`
   → **command submitted**. The runner is a mode-600 POSIX sh script that
   records its status, `cd`s to the checkout and `exec`s the harness with an
   exact argv (prompt as one argument, every argument single-quoted), so
   spaces, quotes, `$`, backticks and newlines arrive unchanged whatever the
   pane's shell is (fish, zsh, bash). The script deletes itself when it starts;
   the prompt stays in the database.
6. **Startup confirmed** only when `herdr pane process-info --pane` shows the
   harness in the foreground with the prompt as one identical argv element and
   `herdr pane get` reports `agent` = harness with `agent_status` not `unknown`.
   Otherwise the result is *uncertain* or *failed*, the existing tab and pane
   are reported, and no other tab is opened.

Harnesses (`--harness`) and their documented interactive entry points:

| `--harness` | Command | Herdr agent |
| --- | --- | --- |
| `claude` | `claude [--model <id>] [--name <title>] <prompt>` | `claude` |
| `opencode` | `opencode <checkout> --prompt <prompt>` | `opencode` |
| `grok` | `grok [--model <id>] <prompt>` | `grok` |
| `antigravity` (alias `agy`) | `agy [--model <id>] --prompt-interactive <prompt>` | `agy` |

`--model <id>` picks the model of one session (`start`, `launch`, `exec`, `generate`; the review panels of the TUI and
web app have a Model field, and `Settings` / the TUI defaults form save one per project). The id is passed unchanged to
the harness's own `--model` (`agy models` and `grok models` list ids). It is launch metadata: it is recorded in the
launch history (`history`, `show`, `history --json`) and never changes the saved prompt text or its deduplication.
`opencode` has no model flag in its interactive mode (only the non-interactive `opencode run -m` has one), so
`--model` with it is refused with exit `2` and nothing is created. A project's saved model only applies when the
launch uses the harness it was saved with. `--dry-run` shows the exact command (`exec --dry-run` prints the argv).

Exit codes: `0` ok/confirmed, `2` validation error (nothing created),
`3` `verify-report --strict` not accepted, `4` startup uncertain, `5` failed
after the tab existed.

## Verification

```sh
npm ci
sh scripts/check.sh
```

Runs shell syntax checks, `tsc --noEmit`, a `--help` smoke test and every
`node:test` suite from a temporary directory outside the toolkit, against
synthetic Git repositories and a temporary SQLite database. Herdr,
`gh` and the harnesses are **fakes** in that suite (simulated launcher tests).
Real Herdr verification is separate and recorded in
[docs/verification.md](docs/verification.md).

## License

MIT. See [LICENSE](LICENSE).
