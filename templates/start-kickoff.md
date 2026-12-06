# Delivery session: $task_label

This prompt is self-contained. You do not need any special skills or tools
beyond normal repository access to follow it.

$reply_line Keep commands, flags, output, paths, IDs, task references and
acceptance-criteria text quoted from the source verbatim.

- Task reference (canonical): `$task_key`
- How to read the task: $read_hint
- Checkout (work only here): `$checkout`
- Authorized delivery endpoint: **$endpoint** - $endpoint_meaning
- Tracker status updates: $tracker_policy
$brief_section
## What to do

1. Read the task from its source now. Do not rely on this summary: the source
   owns scope, acceptance criteria, dependencies, priority and status. If the
   source cannot be read, say so and work only from the brief above, flagging
   every fact you could not confirm.
2. Read the repository instructions in the checkout before changing anything
   (for example AGENTS.md, CLAUDE.md, CONTRIBUTING.md, README, docs/) and follow
   that repository's workflow for branches, commits, tests and reviews. Do not
   switch branches in any other terminal; if the repository requires a separate
   branch or worktree, create it the way the repository says.
3. Write the acceptance criteria as a numbered list of observable checks. If
   they are missing, ambiguous or conflicting, stop and ask rather than invent
   requirements. Check that listed dependencies are actually done.
4. Implement against the specification, not against what is easy to test.
5. Verify every criterion with direct evidence (a test that exercises it, a
   command and its output, observed behavior) at a specific revision
   (`git rev-parse HEAD`). Run the repository's full local quality gate. A green
   build or test suite alone does not prove any criterion; a criterion without
   its own evidence stays "pending".
6. Stop at the authorized endpoint ($endpoint). Do not go further (no push,
   PR, merge, release or deploy beyond what is authorized). Advance tracker
   status only for milestones actually reached and only if authorized above.
7. Finish with a report: verified revision (SHA), each criterion as
   verified (with evidence) / pending / blocked, checks run and checks not run
   with the reason, the endpoint reached, and - if interrupted - a resume point
   (what is done, what is next, the exact command to continue).
