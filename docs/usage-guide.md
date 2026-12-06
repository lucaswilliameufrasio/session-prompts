# Usage guide

For the person operating the workflow. Follow the steps in order; each one
gives the command, what you should see, and what to check before moving on.
Examples use the synthetic tasks in `examples/` and a throwaway database, so
nothing here touches your real prompts.

Commands are written for `sh`/`bash`/`zsh`. In `fish`, replace
`export NAME=value` with `set -gx NAME value` and `NAME=$(cmd)` with
`set NAME (cmd)`.

Steps marked **(needs real Herdr)** open a tab; they were not run while
writing this guide with a real agent. Everything else was run against the CLI.

## 1. Prerequisites

```sh
TOOLKIT=~/projects/session-prompts          # wherever the toolkit lives
$TOOLKIT/bin/session-prompts doctor
```

Expected (paths differ):

```
python:   3.14.10 (/usr/bin/python3)
herdr:    /home/you/.local/bin/herdr
claude:   /home/you/.local/bin/claude
opencode: /home/you/.opencode/bin/opencode
gh:       /usr/bin/gh
database: /home/you/.local/share/session-prompts/prompts.db (ok)
config:   /home/you/.config/session-prompts/config.toml (absent, defaults used)
herdr:    tasks (w1), review (w2), ...
```

Check before moving on:

- `python` is 3.11 or newer.
- `herdr` and at least one harness (`claude`, `opencode`, `grok` or `agy`) show a path, not `not found`.
- The last `herdr:` line lists your workspaces. If it says `not reachable`,
  start Herdr first.
- `gh` is only needed for GitHub Issues.

Optional: install the command by name with `sh $TOOLKIT/install.sh --skills`
(see [releasing.md](releasing.md)); then `session-prompts --version` prints
`session-prompts vX.Y.Z`. The rest of the guide uses `$SP` so it works either
way:

```sh
SP=$TOOLKIT/bin/session-prompts
```

## 2. Choose the database

By default prompts live in `~/.local/share/session-prompts/prompts.db`, shared
by all projects. For this walkthrough use a throwaway copy:

```sh
DEMO=$(mktemp -d)
export SESSION_PROMPTS_DB=$DEMO/data/prompts.db
$SP paths
```

Expected: the `database:` line shows `$DEMO/data/prompts.db`.

Check: the path is not inside a Git repository. If it is, every command stops
with `refusing to keep the prompt database inside a Git work tree`.

For real use, drop the `export` (or point `SESSION_PROMPTS_DB` / `--db` at a
permanent path outside Git).

## 3. Prepare two synthetic repositories

```sh
cp -r $TOOLKIT/examples/demo-repo-a $TOOLKIT/examples/demo-repo-b $DEMO/
git -C $DEMO/demo-repo-a init -q
git -C $DEMO/demo-repo-b init -q
$SP sync $DEMO/demo-repo-a/tasks $DEMO/demo-repo-b/tasks
```

Expected:

```
cached markdown:local/<DEMO>/demo-repo-a#T-1: ready P1 Add a greeting command
cached markdown:local/<DEMO>/demo-repo-b#T-1: ready P2 Document the config file
2 task(s) cached
```

Check: both tasks have visible id `T-1` but different keys. That is the task
identity: source, instance, project and id.

## 4. See what is ready: `next`

```sh
$SP next
```

Expected:

```
Task data: newest 0s old, oldest 0s old (refresh with `session-prompts sync ...`).

READY (with saved prompts): 0

READY (no saved prompt yet): 1
  P1  markdown:local/<DEMO>/demo-repo-a#T-1  Add a greeting command  [prompts: -; ready; 0s old]

BLOCKED: 1
  P2  markdown:local/<DEMO>/demo-repo-b#T-1  Document the config file  [prompts: -; ready; 0s old]
        blocked by: markdown:local/<DEMO>/demo-repo-b#T-0 (status unknown)
...
```

Check: the age of the data. `next` only knows what the last `sync` read; run
`sync` again when it is old. Unknown status is never listed as ready.

## 5. Path A - prepare for later

### 5.1 Draft prompts in a session: `generate` (needs real Herdr)

Preview first; `--dry-run` resolves the workspace and prints the drafting
prompt, but creates nothing:

```sh
$SP generate md:$DEMO/demo-repo-a/tasks/T-1.md --harness claude --workspace <workspace> --dry-run
```

Expected: `DRY RUN - nothing was created`, the workspace label and id, the
checkout (the demo repo), and a prompt starting with
`# Draft session prompts for review`.

Then open the drafting session for real:

```sh
$SP generate md:$DEMO/demo-repo-a/tasks/T-1.md --harness claude --workspace <workspace>
```

Expected: a launch report (see step 7). In the new tab the agent prints drafts
in the import format and may write them to the drafts folder it names. It does
not save or start anything.

No Herdr? Write the drafts yourself (or ask any agent with the
`task-session-prompt` skill) using `templates/prompt-batch.md`.

### 5.2 Review, then save: `import`

Review and edit the draft file. For this walkthrough, create one:

```sh
cat > $DEMO/drafts.md <<EOF
<!-- batch-note -->
Do demo-repo-a T-1 first; demo-repo-b T-1 waits on T-0.
<!-- /batch-note -->

<!-- session-prompt task="md:$DEMO/demo-repo-a/tasks/T-1.md" checkout="$DEMO/demo-repo-a" title="Add a greeting command" priority="P1" endpoint="local" -->
# T-1 - Add a greeting command
Line with "quotes" and 'apostrophes'.
<!-- /session-prompt -->
EOF
$SP import $DEMO/drafts.md
```

Expected:

```
added prompt #1 for markdown:local/<DEMO>/demo-repo-a#T-1
batch #1: 1 added, 0 skipped (note saved)
```

Import the same file again: `nothing new: 0 added, 1 skipped (no batch
recorded)`. Identical reimports are always skipped.

### 5.3 Browse

```sh
$SP list
$SP show 1
```

Expected: `list` shows `#1 active P1 ... checkout=<DEMO>/demo-repo-a launched=-`;
`show` prints the task, checkout, batch note and the prompt body.

Check: the checkout is right. If `list` says `checkout=UNRESOLVED`, record it:
`$SP set-checkout 1 /path/to/checkout`.

### 5.4 Launch the saved prompt: `launch` (needs real Herdr)

```sh
$SP launch 1 --harness claude --workspace <workspace> --dry-run
$SP launch 1 --harness claude --workspace <workspace>
```

The dry run shows workspace, checkout, harness, tab label and the exact
prompt. The real run opens a fresh tab and prints the launch report.

## 6. Path B - start now: `start` (needs real Herdr)

No saved prompt is needed; the store can be empty.

```sh
$SP start md:$DEMO/demo-repo-a/tasks/T-1.md --cwd $DEMO/demo-repo-a --harness opencode --workspace <workspace> --endpoint local --dry-run
```

Expected: `DRY RUN - nothing was created` and a kickoff prompt beginning
`# Delivery session: demo-repo-a:T-1 - Add a greeting command`, with the
canonical task reference, checkout, endpoint and the verification rules.

Check: `--cwd` is the checkout you want; it is never guessed. `--endpoint` is
how far the agent may go: `local` (default), `commit`, `pr`, `merge`,
`release`, `deploy`. Add `--tracker-updates` only if the agent may change the
tracker status.

Then run it without `--dry-run`.

## 6b. Choose the language the session talks to you in

Kickoff text is always English; each kickoff ends with one line such as
`Reply to the user in Brazilian Portuguese (pt-BR).` Choose it per session, per
saved prompt, or once in your config:

```sh
$SP start md:$DEMO/demo-repo-a/tasks/T-1.md --cwd $DEMO/demo-repo-a --harness claude --workspace <workspace> --reply-language pt-BR --dry-run | grep "Reply to the user"
$SP set-reply-language 1 pt-BR
$SP show 1 | grep "Reply in"
```

Expected:

```
Reply to the user in Brazilian Portuguese (pt-BR). Keep commands, flags, output, paths, IDs, task references and
prompt #1 reply language: pt-BR
  Reply in:  pt-BR (saved prompt)
```

Order used: `--reply-language`, then the saved prompt's language, then
`reply_language` under `[defaults]` in `~/.config/session-prompts/config.toml`,
otherwise `Reply to the user in the language they write in.` The system
locale is never used. Changing the language does not create a new prompt:
re-importing the same text with `--reply-language` only updates it.

## 7. Read the launch report

```
Launch #1
  Workspace:  tasks (w1)
  Tab:        w1:t3
  Pane:       w1:p5
  Checkout:   /home/you/code/app
  Harness:    claude
  Tab created:       yes
  Command submitted: yes
  Startup:           confirmed - claude foreground with exact prompt argv; agent_status=idle
```

Three separate facts:

| Line | Meaning |
| --- | --- |
| Tab created | `herdr tab create` returned a tab and pane in the workspace by id |
| Command submitted | the pane was verified (`herdr tab get` / `herdr pane get`: same workspace, cwd = checkout) and the launch command was typed with `herdr pane run` |
| Startup confirmed | `herdr pane process-info --pane <pane>` shows the harness with the prompt as one identical argument, and `herdr pane get` shows `agent` = harness and `agent_status` not `unknown` |

Exit code: `0` confirmed, `2` nothing created (validation), `4` uncertain,
`5` failed after the tab existed. `$SP history` keeps every attempt.

## 8. Fallbacks without Herdr

Copyable commands for a saved prompt:

```sh
$SP show 1 --command --harness claude --workspace <workspace>
```

Expected:

```
# reply language: the language the person writes in (not set)
session-prompts launch 1 --harness claude --workspace <workspace>
# without Herdr, in the current terminal:
session-prompts exec 1 --harness claude
# if session-prompts is not on PATH: /path/to/toolkit/bin/session-prompts launch 1 ...
```

Run in the current terminal (it replaces the CLI process with the harness,
in the recorded checkout; your shell's own directory and branch are untouched):

```sh
$SP exec 1 --harness claude --dry-run     # prints cwd and argv
$SP exec 1 --harness claude               # starts the session here
```

## 9. Machines without the toolkit

Open `bootstrap/manual-bootstrap-prompt.md`, fill in TASK, CHECKOUT, HARNESS,
WORKSPACE and ENDPOINT, and paste it into any agent session there. It walks the
agent through `herdr workspace list`, `herdr tab create --workspace ... --cwd
...`, the destination checks, `herdr pane run` with `"$(cat <file>)"` for a
multiline prompt, and startup confirmation with `herdr pane process-info
--pane`. (The steps themselves need a real Herdr.)

## 10. Archive

```sh
$SP archive 1
$SP list --all
```

Archiving only affects the prompt store; the task's tracker status is never
changed by this CLI.

## Troubleshooting

### Workspace not found or ambiguous

```
session-prompts: error: no Herdr workspace with id or label 'nope'. Known: tasks (w1), review (w2), ...
session-prompts: error: workspace label 'dup' is ambiguous (ids: w3, w4); pass the workspace id instead
```

Nothing was created. Run `herdr workspace list`, then pass the exact
`workspace_id` (for example `--workspace w3`). The active (focused) workspace is
never used as a fallback.

### Harness missing

```
session-prompts: error: harness 'claude' not found: 'claude' is not an executable on PATH
```

Nothing was created. Install the harness or put it on `PATH`, or set an
absolute path in `[harness]` of the config (`examples/config.toml`). Supported:
`claude`, `opencode`, `grok` and `antigravity` (alias `agy`).

### Tab created but the harness did not start

The report says `Tab created: yes` and `Startup: uncertain` or `failed`, with
the tab and pane IDs. **Do not run the command again and do not open another
tab.** Inspect the existing one:

```sh
herdr pane read <pane> --lines 40
herdr pane process-info --pane <pane>
herdr pane get <pane>
```

- The harness is running and only detection was slow: use the tab as is.
- The shell shows an error (for example the harness exited, a login prompt, a
  bad checkout): fix the cause; then close the tab yourself
  (`herdr tab close <tab>`) before launching again.

### Conflicting prompts for the same task

```
CONFLICT: <task> has several active prompts (#2, #1). Both are kept; archive the one you do not want with `session-prompts archive <id>`.
```

`next` lists it under `CONFLICTS`. Compare with `$SP show 1` and `$SP show 2`,
then `$SP archive <the one you do not want>`. Nothing is archived
automatically.
