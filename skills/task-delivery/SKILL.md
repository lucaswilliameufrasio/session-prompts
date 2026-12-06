---
name: task-delivery
description: >-
  Orchestrate one task from its specification to evidence: reread the source,
  follow the target repository's workflow, implement, verify every acceptance
  criterion, and stop at the authorized delivery endpoint (local validation,
  commit, PR, merge, release or deploy) or report what blocks it. Use when a
  session is asked to deliver, implement or finish a tracked task.
---

# Task delivery

This skill sequences the work; the policies belong to other skills. Load and
apply them instead of restating them:

| Concern | Owner |
| --- | --- |
| Turn the spec into observable criteria, trace each to evidence | `acceptance-traceability` |
| Choose tests, run the repository's full quality gate | `testing-standard` |
| Carry authorized work to an honest complete / partial / blocked handoff | `task-completion` |
| Branch, commit, push, PR, CI, review comments | `git-delivery` |

If one of them is not available, follow the target repository's instructions
and the minimum rules below; say which skill was missing.

## Language

Talk to the person in the language they explicitly request; otherwise the
language they are writing in; otherwise ask once. The system locale may be
offered only as a suggestion when asking, never used as the answer.
If the kickoff prompt has a line such as `Reply to the user in <language>.`,
that is the person's explicit request. Delivery reports, status updates and
questions follow that language. Commands, flags, output, paths, IDs, task
references and acceptance-criteria text quoted from the source stay verbatim.

## Sequence

1. **Reread the task source** before acting, even if a prompt summarized it.
   The source owns scope, acceptance criteria, dependencies, priority and
   status. Record its canonical reference (`<source>:<instance>/<project>#<id>`).
   If it cannot be read, work from the supplied brief and flag every
   unconfirmed fact.
2. **Read the repository's instructions** (AGENTS.md, CLAUDE.md, CONTRIBUTING,
   README, docs) and follow its workflow. Work only in the given checkout;
   create branches or worktrees only as the repository prescribes; never switch
   branches in another terminal.
3. **Establish the endpoint.** Use the endpoint the user or prompt authorized.
   If publication was not requested, the endpoint is `local` (local
   validation). Never go beyond it.
4. **Acceptance map** (`acceptance-traceability`): number the criteria as
   observable checks. Missing or ambiguous criteria are questions, not
   invention. Check that dependencies are actually done.
5. **Implement** against the specification.
6. **Verify** (`testing-standard`): run the full local quality gate and, for
   each criterion, collect direct evidence at the current revision
   (`git rev-parse HEAD`). A green build or test run alone verifies no
   criterion. Checks that cannot run locally are reported as "not run" with
   the reason.
7. **Deliver up to the endpoint** (`git-delivery`): commit, PR, merge, release
   or deploy only as authorized, following the repository's process.
8. **Tracker status**: advance it only for milestones actually reached and
   only when authorized; otherwise state the status you would set.
9. **Report** (`task-completion`): verified revision SHA; each criterion as
   verified (with evidence), pending, failed or blocked; checks run and not
   run; endpoint reached; and, if interrupted, a resume point (done, next,
   exact command to continue).

## Optional ledger check

The session-prompts toolkit can evaluate an evidence ledger so a passing gate
cannot be mistaken for acceptance:

```sh
session-prompts verify-report ledger.json --strict
```

See `examples/ledger.json` in the toolkit for the format. A criterion is
verified only by its own passing evidence recorded at the reported revision.
