# Manual bootstrap: open a task session in Herdr without the toolkit

Copy everything below the line into an agent session on a machine that does
not have the session-prompts toolkit. Fill in the four values first.

---

Open a fresh interactive agent session for one task in Herdr. Do not do the
task yourself. Values:

- TASK: `<canonical task reference, e.g. github:github.com/owner/repo#12>`
- CHECKOUT: `<absolute path of the checkout to work in>`
- HARNESS: `<claude | opencode | grok | agy>`
- WORKSPACE: `<Herdr workspace id or exact label>`
- ENDPOINT: `<local | commit | pr | merge | release | deploy>` (default `local`)
- REPLY_LANGUAGE: `<language tag such as pt-BR, or leave empty>` - the language the new session
  uses with the person. If empty, the kickoff says "the language they write in". Never fill it
  from the system locale.

Check every Herdr command with `--help` before relying on it. Stop and report
at the first failed step. Once a tab exists, never create another one
automatically.

1. **Validate inputs.** `test -d "<CHECKOUT>"` must succeed, and
   `command -v <HARNESS>` must print a path. Do not create anything if either
   fails.

2. **Resolve the workspace.** Run `herdr workspace list` (JSON). Use the entry
   whose `workspace_id` equals WORKSPACE; otherwise the single entry whose
   `label` equals it. If none or several match, stop and show the list. Never
   use the `focused` workspace as a fallback.

3. **Create the tab** with the resolved id and the checkout:

   ```sh
   herdr tab create --workspace <workspace_id> --cwd "<CHECKOUT>" --label "<task-id> · <short title>" --no-focus
   ```

   Read `result.root_pane.pane_id` and `result.tab.tab_id` from the JSON.
   Report "tab created" with both IDs.

4. **Prove the destination.** `herdr tab get <tab_id>` and
   `herdr pane get <pane_id>` must both report the resolved `workspace_id`, and
   the pane's `cwd` must equal CHECKOUT. If not, report the tab and pane IDs and
   the failing check, and stop.

5. **Write the kickoff prompt to a file outside the checkout**, for example
   `prompt_file=$(mktemp /tmp/kickoff.XXXXXX)`, with this content (fill it in):

   ```text
   Delivery session for TASK. This prompt is self-contained.
   Reply to the user in REPLY_LANGUAGE.   (if empty: Reply to the user in the language they write in.)
   Keep commands, paths, IDs and quoted acceptance criteria verbatim.
   Checkout: CHECKOUT. Authorized endpoint: ENDPOINT (do not go beyond it).
   1. Read the task from its source now; it owns scope, acceptance criteria,
      dependencies, priority and status. Flag missing facts; do not invent them.
   2. Read the repository instructions (AGENTS.md, CLAUDE.md, CONTRIBUTING,
      README) and follow its workflow. Do not switch branches in other terminals.
   3. List the acceptance criteria as observable checks, implement, then verify
      each one with its own evidence at `git rev-parse HEAD`. A green build
      alone is not acceptance.
   4. Advance tracker status only if authorized and only for milestones reached.
   5. Report: SHA, each criterion verified/pending/blocked with evidence, checks
      not run and why, endpoint reached, and a resume point if interrupted.
   ```

6. **Submit the command** in the returned pane. `herdr pane run` types the
   command and Enter into the pane's shell:

   ```sh
   # Claude Code
   herdr pane run <pane_id> 'claude "$(cat /tmp/kickoff.XXXXXX)"'
   # OpenCode
   herdr pane run <pane_id> 'opencode "<CHECKOUT>" --prompt "$(cat /tmp/kickoff.XXXXXX)"'
   # Grok
   herdr pane run <pane_id> 'grok "$(cat /tmp/kickoff.XXXXXX)"'
   # Antigravity
   herdr pane run <pane_id> 'agy --prompt-interactive "$(cat /tmp/kickoff.XXXXXX)"'
   ```

   `"$(cat file)"` keeps the prompt as one argument with its newlines and
   quotes in bash, zsh and fish 3.4+. Report "command submitted".

7. **Confirm startup** (all must hold before reporting "startup confirmed"):
   - `herdr pane process-info --pane <pane_id>` (the `--pane` flag is
     required): the foreground process is the harness, and its `argv` contains
     the prompt as one argument identical to the file's content.
   - `herdr pane get <pane_id>`: `agent` names the harness and `agent_status`
     is no longer `unknown`.
   - Optional: `herdr pane read <pane_id> --lines 40`, or
     `herdr pane wait-output --match "<text>" --timeout 20000 <pane_id>`.

8. **Report** workspace (label and id), tab id, pane id, checkout, harness, and
   the state reached: tab created / command submitted / startup confirmed. If
   a check in steps 4-7 failed, give the tab and pane IDs and the failing check,
   suggest `herdr pane read <pane_id>` and `herdr tab close <tab_id>` if the tab
   is unwanted, and do not open another tab.
