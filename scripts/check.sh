#!/usr/bin/env sh
# Local quality gate: shell syntax, typecheck, CLI help, and the end-to-end suites.
# Runs from any directory; the suites execute the CLI from temp dirs outside the
# toolkit with fakes for Herdr, gh and the harnesses. Needs `npm ci` first.
# Extra arguments go to `node --test` (e.g. --test-name-pattern=defaults).
# The web app check (svelte-check) runs when web/node_modules exists (`npm run build:web`);
# without it the web check is skipped with a message, so this gate needs no network.
set -eu
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
sh -n "$root/install.sh" "$root"/scripts/*.sh "$root/bin/session-prompts"
(cd "$root" && npx --no-install tsc --noEmit -p .)
"$root/bin/session-prompts" --help >/dev/null
node --test "$@" "$root"/tests/*.test.ts
if [ -d "$root/web/node_modules" ]; then
  npm --prefix "$root/web" run --silent check
else
  echo "check.sh: skipping the web app check (web/node_modules missing; run \`npm run build:web\` to enable it)"
fi
