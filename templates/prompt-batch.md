<!-- batch-note -->
Recommended order: <first>, then <second> (reason).
Conflicts: <files or modules both tasks touch, or "none known">.
MISSING: <facts that could not be confirmed from the sources>.
<!-- /batch-note -->

<!-- session-prompt task="<canonical task reference>" checkout="<absolute checkout path or UNRESOLVED>" title="<short title>" priority="<P0-P4>" endpoint="<local|commit|pr|merge|release|deploy>" reply-language="<language tag, e.g. pt-BR, or empty>" -->
# <task id> - <short title>

Task: `<canonical task reference>` (<link or read command>)
Checkout: `<absolute path or UNRESOLVED>`
Delivery endpoint: <endpoint>. Tracker status updates: <authorized or not authorized>.

Goal: <one or two sentences quoted from the source>.

Dependencies: <refs and whether they are done, or "none">.
Constraints: read the repository instructions (AGENTS.md, CLAUDE.md,
CONTRIBUTING) first and follow its workflow; <other constraints>.

Acceptance criteria (the source wins if it differs):
1. <criterion>
2. <criterion>

Before acting, reread the task source. Verify each criterion with its own
evidence at `git rev-parse HEAD`; a green build alone is not acceptance. Stop at
the endpoint. Finish with: SHA, each criterion verified/pending/blocked with
evidence, checks not run and why, endpoint reached, and a resume point.

Reply to the user in <language> (<tag>).   <- or: Reply to the user in the language they write in.
<!-- /session-prompt -->
