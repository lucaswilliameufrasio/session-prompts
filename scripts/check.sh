#!/usr/bin/env sh
# Local quality gate: syntax/bytecode check, CLI help, and the end-to-end suite.
# Runs from any directory; the suite itself executes the CLI from a temp dir
# outside the toolkit with fakes for Herdr, gh and the harnesses.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
sh -n "$root/install.sh" "$root"/scripts/*.sh
python3 -m py_compile "$root"/session_prompts/*.py "$root"/bin/session-prompts "$root"/tests/*.py "$root"/tests/fakes/*.py "$root"/tests/fakes/herdr "$root"/tests/fakes/gh
python3 "$root/bin/session-prompts" --help >/dev/null
python3 "$root/tests/test_toolkit.py" "$@"
python3 "$root/tests/test_install.py" "$@"
