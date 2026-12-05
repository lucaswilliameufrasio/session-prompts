#!/bin/sh
# Publish packaged assets as a GitHub release. Run only when publishing is authorized.
#   sh scripts/publish-release.sh vX.Y.Z OUTDIR
# Requires: the tag pushed to origin (git push origin <branch> --follow-tags) and `gh` authenticated.
# Makes one GitHub API call (gh release create); no polling.
set -eu

if [ "$#" -ne 2 ]; then
  echo "Usage: sh scripts/publish-release.sh vX.Y.Z OUTDIR" >&2
  exit 2
fi
tag=$1
dir=$2
repo_slug=${SESSION_PROMPTS_RELEASE_REPO:-lucaswilliameufrasio/session-prompts}
for file in "session-prompts-$tag.tar.gz" session-prompts-installer.sh SHA256SUMS RELEASE-NOTES.md COMMIT; do
  if [ ! -f "$dir/$file" ]; then
    printf 'Missing %s in %s; run scripts/package-release.sh first.\n' "$file" "$dir" >&2
    exit 1
  fi
done
if [ -e "$dir/LOCAL-ONLY" ]; then
  echo "These assets were built with --allow-dirty (LOCAL-ONLY); refusing to publish." >&2
  exit 1
fi
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
commit=$(cat "$dir/COMMIT")
if [ "$(git rev-list -n 1 "$tag" 2>/dev/null)" != "$commit" ]; then
  printf 'Tag %s does not point at the packaged commit %s.\n' "$tag" "$commit" >&2
  exit 1
fi
remote_commit=$(git ls-remote origin "refs/tags/$tag^{}" | cut -f1)
if [ "$remote_commit" != "$commit" ]; then
  printf 'Tag %s is not on origin at %s; push it first: git push origin HEAD --follow-tags\n' "$tag" "$commit" >&2
  exit 1
fi
(cd "$dir" && { sha256sum -c SHA256SUMS 2>/dev/null || shasum -a 256 -c SHA256SUMS; } >/dev/null)
gh release create "$tag" --repo "$repo_slug" --verify-tag --title "session-prompts $tag" \
  --notes-file "$dir/RELEASE-NOTES.md" \
  "$dir/session-prompts-$tag.tar.gz" "$dir/session-prompts-installer.sh" "$dir/SHA256SUMS"
