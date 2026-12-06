# session-prompts

A standalone toolkit for turning tasks into agent sessions, in any repository:

- **Prepare for later:** identify a task → draft a session prompt → review and
  save it → launch it later.
- **Start now:** identify a task → open a fresh interactive session in the
  chosen harness and Herdr workspace, without saving a prompt.
- **Deliver:** reread the task → implement against the specification → verify
  acceptance criteria → reach the authorized endpoint or report what blocks it.

It contains a CLI (`bin/session-prompts`, Python 3.11+ standard library only),
three agent skills, reusable templates and a manual bootstrap prompt.

Guides:

- [Usage guide](docs/usage-guide.md) - step by step for the person operating the workflow.
- [Teaching guide](docs/teaching-guide.md) - for someone teaching the workflow to another person.
- [Making the skills available](docs/skills.md) - Claude Code, OpenCode, Grok and Antigravity, per project or personal.
- [Task sources](docs/task-sources.md) - GitHub, Markdown, other trackers and the manual path.
- [Installing and releasing](docs/releasing.md) - installer, versions, release flow.

## Layout

| Path | What |
| --- | --- |
| `bin/session-prompts` | CLI entry point; runs from any directory, also through a symlink |
| `session_prompts/` | CLI implementation |
| `skills/task-session-prompt/SKILL.md` | Draft one prompt per session from task references |
| `skills/session-prompts/SKILL.md` | Save, browse, prioritize and launch prompts |
| `skills/task-delivery/SKILL.md` | Orchestrate a task from specification to evidence |
| `templates/` | Kickoff prompts used by `start`/`generate`, prompt batch template |
| `bootstrap/manual-bootstrap-prompt.md` | Copyable prompt for machines without the toolkit |
| `examples/` | Synthetic tasks, config sample and evidence ledger |
| `install.sh` | Version-aware installer (`~/.local/bin`, optional skill links) |
| `scripts/` | `check.sh` (local gate), `prepare-release.sh`, `package-release.sh`, `publish-release.sh`, remote installer |
| `tests/` | End-to-end suite (simulated Herdr, gh and harnesses) and installer/release tests |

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
refused. Optional configuration lives in `~/.config/session-prompts/config.toml`
(see `examples/config.toml`): default harness, checkout mappings, tracker
adapters.

## Commands

| Command | Purpose |
| --- | --- |
| `import [file\|-]` / `add` | Save reviewed prompts (batches with notes). Identical reimports are skipped; a different active prompt for the same task is kept and reported as a conflict |
| `list`, `show <id>`, `show <id> --command` | Browse; print a copyable launch/exec command |
| `archive <id>...`, `unarchive <id>...` | Retire/restore prompts; never touches the tracker |
| `set-checkout <id> <path>` | Record the checkout of a saved prompt |
| `set-reply-language <id> <tag\|none>` | Record the language a session uses with the person (metadata, not deduplicated text) |
| `sync <ref\|dir\|gh:owner/repo>...` | Read task status from sources into a local cache |
| `record <ref> --status ... --brief <file>` | Manual path for trackers without an integration |
| `next` | Ready work by priority, blockers, ready tasks without prompts, data age; unknown status is never ready |
| `generate <ref>... --harness --workspace` | Open a session that drafts prompts for review (saves nothing) |
| `launch <id> --harness --workspace` | Open a saved prompt in a fresh Herdr tab |
| `start <ref> --cwd --harness --workspace [--endpoint]` | Open a fresh delivery session without a saved prompt |
| `exec <id> --harness` | Run a saved prompt in the current terminal, no Herdr |
| `history`, `verify-report <ledger.json>`, `paths`, `doctor` | Launch history, evidence check, locations, prerequisites |

`generate`, `launch` and `start` accept `--dry-run` (validate and print the plan
and prompt, create nothing), `--focus` and `--confirm-timeout`.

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
5. `herdr pane run <pane> '<python> <toolkit>/bin/session-prompts _run-spec <file>'`
   → **command submitted**. The runner `exec`s the harness with an exact argv
   (prompt as one argument), so spaces, quotes and newlines never pass through
   shell quoting. The spec file is deleted once read; the prompt stays in the
   database.
6. **Startup confirmed** only when `herdr pane process-info --pane` shows the
   harness in the foreground with the prompt as one identical argv element and
   `herdr pane get` reports `agent` = harness with `agent_status` not `unknown`.
   Otherwise the result is *uncertain* or *failed*, the existing tab and pane
   are reported, and no other tab is opened.

Harnesses (`--harness`) and their documented interactive entry points:

| `--harness` | Command | Herdr agent |
| --- | --- | --- |
| `claude` | `claude [--name <title>] <prompt>` | `claude` |
| `opencode` | `opencode <checkout> --prompt <prompt>` | `opencode` |
| `grok` | `grok <prompt>` | `grok` |
| `antigravity` (alias `agy`) | `agy --prompt-interactive <prompt>` | `agy` |

Exit codes: `0` ok/confirmed, `2` validation error (nothing created),
`3` `verify-report --strict` not accepted, `4` startup uncertain, `5` failed
after the tab existed.

## Verification

```sh
~/projects/session-prompts/scripts/check.sh
```

Runs the end-to-end suite from a temporary directory outside the toolkit,
against two synthetic Git repositories and a temporary SQLite database. Herdr,
`gh` and the harnesses are **fakes** in that suite (simulated launcher tests).
Real Herdr verification is separate and recorded in
[docs/verification.md](docs/verification.md).

## License

MIT. See [LICENSE](LICENSE).
