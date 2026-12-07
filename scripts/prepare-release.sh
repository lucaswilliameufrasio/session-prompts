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
current=$(node -p 'JSON.parse(require("node:fs").readFileSync("package.json", "utf8")).version')
latest_tag=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || true)
# shellcheck disable=SC2016
node -e '
const [next, current, latest] = process.argv.slice(1);
const key = (v) => v.split(".").map(Number);
const cmp = (a, b) => { const x = key(a), y = key(b); for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; } return 0; };
if (latest && cmp(next, latest) <= 0) { console.error(`${next} must be newer than the last release ${latest}`); process.exit(1); }
if (!latest && cmp(next, current) < 0) { console.error(`${next} is older than the code version ${current}`); process.exit(1); }
' "$version" "$current" "${latest_tag#v}"

# The version lives in package.json (and its lockfile).
node -e '
const fs = require("node:fs");
for (const file of ["package.json", "package-lock.json"]) {
  if (!fs.existsSync(file)) continue;
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  data.version = process.argv[1];
  if (data.packages && data.packages[""]) data.packages[""].version = process.argv[1];
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}
' "$version"
git cliff --config cliff.toml --tag "$tag" -o CHANGELOG.md >/dev/null 2>&1
echo "Running the local quality gate (scripts/check.sh)..."
if ! sh scripts/check.sh >/dev/null 2>&1; then
  git checkout -- package.json package-lock.json
  git checkout -- CHANGELOG.md 2>/dev/null || rm -f CHANGELOG.md
  echo "scripts/check.sh failed; the release was not prepared." >&2
  exit 1
fi
git add package.json package-lock.json CHANGELOG.md
git commit -q -m "chore(release): $tag"
git tag -a "$tag" -m "session-prompts $tag"
printf 'Prepared %s at %s (local commit and tag only).\n' "$tag" "$(git rev-parse --short HEAD)"
printf 'Next: sh scripts/package-release.sh %s <new-output-dir>\n' "$tag"
