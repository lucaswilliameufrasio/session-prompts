# Task sources

The source task owns scope, acceptance criteria, dependencies, priority and
status. The prompt store owns saved prompts and launch history. The CLI only
**reads** sources (into a cache used by `next`); it never writes to a tracker.

## Identity

Every task is keyed by source, instance, project and id:

```
<source>:<instance>/<project>#<id>
github:github.com/owner/repo#12
markdown:local/home/me/code/app#T-1      (project = absolute repo path)
jira:acme.atlassian.net/ABC#ABC-12
linear:linear.app/ENG#ENG-7
```

So `T-1` in two repositories, or `#1` in two GitHub repositories, are
different tasks.

Accepted input forms:

| Input | Meaning |
| --- | --- |
| `https://github.com/o/r/issues/12`, `gh:o/r#12`, `o/r#12` | GitHub issue (`gh:host/o/r#12` for Enterprise) |
| `md:path/to/task.md`, `path/to/task.md` | Markdown task (id from front matter `id:` or the file name) |
| `jira:host/ABC-12` | Jira issue |
| `tracker:<kind>:<instance>/<project>#<id>` | Any other tracker |
| any canonical key above | As is |

## Markdown (built in, verified)

```markdown
---
id: T-1
title: Add a greeting command
status: ready          # open/ready/todo are ready; unknown is never ready
priority: P1           # P0-P4, critical/high/medium/low
depends_on: [T-0]      # ids in the same repo, or full references
checkout: ..           # optional; default is the repo that versions the file
---
# Add a greeting command

## Acceptance criteria
- [ ] ...
```

`session-prompts sync <dir>` caches every `*.md` with an `id:` key.

## GitHub Issues (built in, through `gh`)

Uses the documented GitHub CLI: `gh issue view <n> --repo o/r --json ...` and
`gh issue list --repo o/r --state open --json ...`. Closed = done; a `blocked`
label = blocked; priority from labels such as `P1` or `priority:high`;
dependencies from body lines like `Depends on #12` or `Blocked by o/r#3`.
`gh` must be installed and authenticated. Each `sync` makes one API call per
target; do not run it in a loop.

Verification status: exercised with a fake `gh` in the test suite. Run
`session-prompts sync gh:<owner>/<repo>#<n>` once against a repository you own
to verify it with your account.

## Other trackers (integration boundary)

Configure an adapter command that prints one task as JSON:

```toml
[adapters.jira]
command = ["my-jira-export", "{instance}", "{task_id}"]
```

Output fields: `title`, `status`, `priority`, `depends_on` (references),
`acceptance` (list), `body`, `url`. Placeholders: `{key}`, `{source}`,
`{instance}`, `{project}`, `{task_id}`.

Verification status: the boundary is tested with a synthetic adapter. No real
Jira or other tracker instance was configured, so no tracker integration is
claimed as verified.

## Manual path (no integration)

```sh
session-prompts record jira:acme.example/ABC-7 --title "..." --status "To Do" --priority high --brief brief.md
session-prompts start jira:acme.example/ABC-7 --cwd ~/code/abc --harness claude --workspace tasks
```

The brief is included in the kickoff prompt and marked as possibly stale; the
receiving agent is told to read the source if it can.

## Checkout mapping

`[checkouts]` in the config maps `"<instance>/<project>"` to a local path. It is
used for saved prompts without a checkout and for `generate`. `start` always
requires `--cwd`. Nothing is guessed: unresolved checkouts stay `UNRESOLVED`.
