# Making the skills available

The toolkit ships three skills under `skills/<name>/SKILL.md`:

| Skill | Use |
| --- | --- |
| `task-session-prompt` | Draft one copyable prompt per session from task references |
| `session-prompts` | Save, browse, prioritize and launch prompts with the CLI |
| `task-delivery` | Orchestrate a task from specification to evidence |

`task-delivery` reuses `acceptance-traceability`, `testing-standard`,
`task-completion` and `git-delivery`, which are maintained elsewhere (for
example the public `lucaswilliameufrasio/agent-skills` collection). Install
them the same way if they are not already available; the skill says what to do
when one is missing.

Nothing below is done by the toolkit itself; choose one option. Symlinks keep
the skills up to date with this checkout. Replace `TOOLKIT` with the toolkit
path (`session-prompts paths` prints it).

## Claude Code

Personal (all projects):

```sh
mkdir -p ~/.claude/skills
for s in task-session-prompt session-prompts task-delivery; do
  ln -s "TOOLKIT/skills/$s" ~/.claude/skills/$s
done
```

One project only (run in that project's root; commit or ignore as the project prefers):

```sh
mkdir -p .claude/skills
for s in task-session-prompt session-prompts task-delivery; do
  ln -s "TOOLKIT/skills/$s" .claude/skills/$s
done
```

## OpenCode

OpenCode discovers `SKILL.md` folders in its own skill directories and also in
the Claude-compatible locations above. Personal:

```sh
mkdir -p ~/.config/opencode/skills
for s in task-session-prompt session-prompts task-delivery; do
  ln -s "TOOLKIT/skills/$s" ~/.config/opencode/skills/$s
done
```

One project: use `.opencode/skills/<name>` in the project root the same way.

Check the current OpenCode and Claude Code documentation for the exact
discovery paths of your installed versions before relying on them; restart the
session after adding skills.

## Shared layout used on a multi-agent machine

When several agents share skills, keep one source in `~/.agents/skills` and
link each agent to it (relative links, like the `npx skills` layout):

```sh
for s in task-session-prompt session-prompts task-delivery; do
  ln -s "TOOLKIT/skills/$s" ~/.agents/skills/$s
  ln -s ../../.agents/skills/$s ~/.claude/skills/$s          # Claude Code (OpenCode reads it too)
  ln -s ../../.agents/skills/$s ~/.grok/skills/$s            # Grok
  ln -s ../../../.agents/skills/$s ~/.gemini/config/skills/$s  # Antigravity (agy)
done
```

- Grok reads `~/.grok/`, `~/.agents/`, `~/.claude/` and `~/.cursor/` `skills/`
  and deduplicates by name; check with `grok inspect`.
- Antigravity reads `~/.gemini/config/skills/` globally and `.agents/skills/`
  in workspaces.
- OpenCode reads `~/.config/opencode/skills/` and the Claude-compatible
  `~/.claude/skills/` (unless `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS` is set).

## Without skills

Every prompt produced by `start` and `generate` is self-contained, so a
session works even when none of these skills are installed. On a machine
without the toolkit, use `bootstrap/manual-bootstrap-prompt.md`.
