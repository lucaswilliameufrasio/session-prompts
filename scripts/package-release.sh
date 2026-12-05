#!/bin/sh
# Build release assets for vX.Y.Z into a NEW directory. Does not tag, push or publish.
#   sh scripts/package-release.sh vX.Y.Z OUTDIR [--allow-dirty]
set -eu

repo_slug=${SESSION_PROMPTS_RELEASE_REPO:-lucaswilliameufrasio/session-prompts}
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then
  echo "Usage: sh scripts/package-release.sh vX.Y.Z OUTDIR [--allow-dirty]" >&2
  exit 2
fi
tag=$1
output=$2
allow_dirty=${3:-}
if ! printf '%s\n' "$tag" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; then
  echo "Invalid version: $tag (expected vX.Y.Z)." >&2
  exit 2
fi
if [ -n "$allow_dirty" ] && [ "$allow_dirty" != '--allow-dirty' ]; then
  echo "Unknown option: $allow_dirty" >&2
  exit 2
fi
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
version=$(python3 bin/session-prompts --version)
if [ "$version" != "session-prompts $tag" ]; then
  printf 'The code reports "%s", not %s. Run scripts/prepare-release.sh first.\n' "$version" "$tag" >&2
  exit 1
fi
dirty=$(git status --porcelain)
if [ -z "$allow_dirty" ]; then
  if [ -n "$dirty" ]; then
    echo "Working tree has changes. For local rehearsals only, use --allow-dirty." >&2
    exit 1
  fi
  if ! git tag --points-at HEAD | grep -qx "$tag"; then
    printf 'HEAD is not tagged %s. Run scripts/prepare-release.sh first.\n' "$tag" >&2
    exit 1
  fi
fi
if [ -e "$output" ] || [ -L "$output" ]; then
  echo "Output directory already exists; choose a new one." >&2
  exit 1
fi

gate="Local quality gate (\`scripts/check.sh\`) passed"
if [ "${SESSION_PROMPTS_PACKAGE_SKIP_CHECK:-}" = 1 ]; then
  [ -n "$allow_dirty" ] || { echo "Skipping the gate is only allowed with --allow-dirty." >&2; exit 2; }
  gate="Local quality gate NOT RUN (test rehearsal)"
else
  echo "Running the local quality gate (scripts/check.sh)..."
  sh scripts/check.sh >/dev/null 2>&1 || { echo "scripts/check.sh failed; nothing was packaged." >&2; exit 1; }
fi

mkdir -p "$(dirname -- "$output")"
mkdir "$output"
output=$(CDPATH='' cd -- "$output" && pwd)
revision=$(git rev-parse HEAD)
printf '%s\n' "$revision" > "$output/COMMIT"
if [ -n "$allow_dirty" ]; then
  # Rehearsal: tag and cleanliness were not enforced, so these assets are never publishable.
  echo "DO NOT PUBLISH: rehearsal built with --allow-dirty (tag and clean tree not enforced)." > "$output/LOCAL-ONLY"
fi

# Deterministic archive of tracked (and, when dirty, untracked non-ignored) files.
git ls-files -co --exclude-standard -z | python3 -c '
import io, sys, tarfile, gzip, os
prefix, out, mtime = sys.argv[1], sys.argv[2], int(sys.argv[3])
names = sorted(n for n in sys.stdin.buffer.read().decode().split("\0") if n and os.path.isfile(n))
with open(out, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=mtime) as gz:
    with tarfile.open(fileobj=gz, mode="w", format=tarfile.PAX_FORMAT) as tar:
        for name in names:
            info = tar.gettarinfo(name, arcname=f"{prefix}/{name}")
            info.uid = info.gid = 0
            info.uname = info.gname = ""
            info.mtime = mtime
            info.mode = 0o755 if os.access(name, os.X_OK) else 0o644
            with open(name, "rb") as handle:
                tar.addfile(info, handle)
' "session-prompts-$tag" "$output/session-prompts-$tag.tar.gz" "$(git log -1 --format=%ct HEAD)"

sed -e "s/@RELEASE_TAG@/$tag/g" -e "s#@RELEASE_REPO@#$repo_slug#g" \
  scripts/session-prompts-installer.sh > "$output/session-prompts-installer.sh"
(
  cd "$output"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "session-prompts-$tag.tar.gz" session-prompts-installer.sh > SHA256SUMS
  else
    shasum -a 256 "session-prompts-$tag.tar.gz" session-prompts-installer.sh > SHA256SUMS
  fi
)

changes=$(awk -v v="## [${tag#v}]" 'index($0, v) == 1 {on=1; next} on && /^## \[/ {exit} on {print}' CHANGELOG.md 2>/dev/null || true)
cat > "$output/RELEASE-NOTES.md" <<NOTES
## Install ($tag)

Linux and macOS, Python 3.11+:

\`\`\`sh
curl --proto '=https' --tlsv1.2 -fsSL https://github.com/$repo_slug/releases/download/$tag/session-prompts-installer.sh | sh -s -- --skills
\`\`\`

The installer verifies the SHA-256 of the archive and installs into
\`~/.local/share/session-prompts/releases/$tag\`, linking \`~/.local/bin/session-prompts\`.
Over an older version it updates; over the same version it does nothing; a downgrade
needs \`--allow-downgrade\`. \`--skills\` links the bundled skills for Claude Code,
OpenCode, Grok and Antigravity. The checksum detects corruption, not a replaced
release plus checksum.

## Changes
${changes:-
(see CHANGELOG.md)}

## Verification

$gate at \`$revision\`.
NOTES
printf 'Release assets for %s prepared in %s. Nothing was published.\n' "$tag" "$output"
