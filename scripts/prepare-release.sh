#!/bin/sh
# Prepare release X.Y.Z locally: bump the version, regenerate CHANGELOG.md with git-cliff,
# run the local quality gate, commit "chore(release): vX.Y.Z" and create an annotated tag.
# Nothing is pushed or published.
#   sh scripts/prepare-release.sh X.Y.Z
set -eu

if [ "$#" -ne 1 ]; then
  echo "Usage: sh scripts/prepare-release.sh X.Y.Z" >&2
  exit 2
fi
version=${1#v}
tag="v$version"
if ! printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'; then
  echo "Invalid version: $1 (expected X.Y.Z)." >&2
  exit 2
fi
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
if [ -n "$(git status --porcelain)" ]; then
  echo "Working tree has changes; commit or stash them first." >&2
  exit 1
fi
if git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
  echo "Tag $tag already exists." >&2
  exit 1
fi
if ! command -v git-cliff >/dev/null 2>&1; then
  echo "git-cliff is required to generate CHANGELOG.md." >&2
  exit 1
fi
current=$(python3 -c 'import re,sys; print(re.search(r"__version__ = \"([^\"]+)\"", open("session_prompts/__init__.py").read()).group(1))')
latest_tag=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || true)
python3 - "$version" "$current" "${latest_tag#v}" <<'PY'
import sys
new, current, latest = sys.argv[1], sys.argv[2], sys.argv[3]
key = lambda v: tuple(int(p) for p in v.split("."))
floor = latest or None
if floor and key(new) <= key(floor):
    sys.exit(f"{new} must be newer than the last release {floor}")
if not floor and key(new) < key(current):
    sys.exit(f"{new} is older than the code version {current}")
PY

python3 - "$version" <<'PY'
import re, sys
path = "session_prompts/__init__.py"
text = open(path).read()
open(path, "w").write(re.sub(r'__version__ = "[^"]+"', f'__version__ = "{sys.argv[1]}"', text))
PY
git cliff --config cliff.toml --tag "$tag" -o CHANGELOG.md >/dev/null 2>&1
echo "Running the local quality gate (scripts/check.sh)..."
if ! sh scripts/check.sh >/dev/null 2>&1; then
  git checkout -- session_prompts/__init__.py
  git checkout -- CHANGELOG.md 2>/dev/null || rm -f CHANGELOG.md
  echo "scripts/check.sh failed; the release was not prepared." >&2
  exit 1
fi
git add session_prompts/__init__.py CHANGELOG.md
git commit -q -m "chore(release): $tag"
git tag -a "$tag" -m "session-prompts $tag"
printf 'Prepared %s at %s (local commit and tag only).\n' "$tag" "$(git rev-parse --short HEAD)"
printf 'Next: sh scripts/package-release.sh %s <new-output-dir>\n' "$tag"
