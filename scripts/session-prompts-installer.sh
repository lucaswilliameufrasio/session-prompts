#!/bin/sh
# Remote installer for a session-prompts release (Linux and macOS; needs python3 >= 3.11).
#   curl --proto '=https' --tlsv1.2 -fsSL https://github.com/<repo>/releases/download/<tag>/session-prompts-installer.sh | sh -s -- --skills
# Downloads the release archive and SHA256SUMS, verifies the checksum, then runs the
# archive's install.sh. No sudo, no PATH edits.
set -eu

# Replaced by package-release.sh in the published asset.
tag='@RELEASE_TAG@'
repo='@RELEASE_REPO@'
from_dir=''
install_flags=''

usage() {
  echo "Usage: sh session-prompts-installer.sh [--tag vX.Y.Z] [--repo owner/name] [--from-dir DIR]"
  echo "       [--bin-dir DIR] [--install-root DIR] [--skills] [--allow-downgrade] [--force]"
  echo "With curl | sh, pass options after -s --:  curl ... | sh -s -- --skills"
  echo "--from-dir installs from an already downloaded release directory (same checksum check, no network)."
}
while [ "$#" -gt 0 ]; do
  case "$1" in
    --tag|--repo|--from-dir|--bin-dir|--install-root)
      if [ "$#" -lt 2 ] || [ -z "$2" ]; then usage >&2; exit 2; fi
      case "$1" in
        --tag) tag=$2 ;;
        --repo) repo=$2 ;;
        --from-dir) from_dir=$2 ;;
        *) install_flags="$install_flags $1 $2" ;;
      esac
      shift 2
      ;;
    --skills|--allow-downgrade|--force) install_flags="$install_flags $1"; shift ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
if ! printf '%s\n' "$tag" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; then
  echo "Give a release version with --tag vX.Y.Z." >&2
  exit 2
fi
case "$(uname -s)" in
  Linux|Darwin) ;;
  *) echo "Unsupported system: use Linux or macOS." >&2; exit 1 ;;
esac
if command -v sha256sum >/dev/null 2>&1; then
  hash_cmd='sha256sum'
elif command -v shasum >/dev/null 2>&1; then
  hash_cmd='shasum -a 256'
else
  echo "sha256sum or shasum is required." >&2
  exit 1
fi
tmp=$(mktemp -d "${TMPDIR:-/tmp}/session-prompts-install.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT HUP INT TERM
archive="session-prompts-$tag.tar.gz"
if [ -n "$from_dir" ]; then
  cp -- "$from_dir/SHA256SUMS" "$from_dir/$archive" "$tmp/"
else
  if ! printf '%s\n' "$repo" | grep -Eq '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'; then
    echo "Give the GitHub repository with --repo owner/name." >&2
    exit 2
  fi
  if ! command -v curl >/dev/null 2>&1; then
    echo "curl is required to download the release." >&2
    exit 1
  fi
  base="https://github.com/$repo/releases/download/$tag"
  for file in SHA256SUMS "$archive"; do
    curl --proto '=https' --proto-redir '=https' --tlsv1.2 -fsSL --connect-timeout 15 --max-time 300 \
      "$base/$file" -o "$tmp/$file"
  done
fi
expected=$(grep "  $archive\$" "$tmp/SHA256SUMS" | head -n 1 | cut -d' ' -f1)
actual=$(cd "$tmp" && $hash_cmd "$archive" | cut -d' ' -f1)
if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
  echo "Checksum mismatch for $archive; nothing was installed." >&2
  exit 1
fi
tar -xzf "$tmp/$archive" -C "$tmp"
# shellcheck disable=SC2086
sh "$tmp/session-prompts-$tag/install.sh" $install_flags
