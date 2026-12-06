#!/bin/sh
# Install or update session-prompts from this directory (a release package or a checkout).
# No sudo, no PATH edits, no services. See docs/releasing.md.
set -eu

usage() {
  cat <<'EOF'
Usage: sh install.sh [--bin-dir DIR] [--install-root DIR] [--skills] [--allow-downgrade] [--force]

Installs the toolkit in this directory as a versioned copy and links the command:
  <install-root>/vX.Y.Z/       versioned copy (default root: ${XDG_DATA_HOME:-~/.local/share}/session-prompts/releases)
  <install-root>/current       -> vX.Y.Z
  <bin-dir>/session-prompts    -> <install-root>/current/bin/session-prompts (default bin-dir: ~/.local/bin)

Version rules:
  newer than installed: update
  same version:         nothing to do (use --force to reinstall the files)
  older than installed: refused unless --allow-downgrade
  unknown installed:    refused unless --force (e.g. a manual symlink or another program)

--skills  also (re)link the bundled skills: ~/.agents/skills/<name> -> current/skills/<name>,
          plus relative links in ~/.claude/skills (Claude Code, also read by OpenCode),
          ~/.grok/skills (Grok) and ~/.gemini/config/skills (Antigravity) when those exist.
          Real directories and foreign links are never overwritten.
The prompt database is not touched.
EOF
}

home=${HOME:?HOME is not set}
bin_dir="$home/.local/bin"
install_root="${XDG_DATA_HOME:-$home/.local/share}/session-prompts/releases"
link_skills=0
allow_downgrade=0
force=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --bin-dir|--install-root)
      if [ "$#" -lt 2 ] || [ -z "$2" ]; then usage >&2; exit 2; fi
      if [ "$1" = "--bin-dir" ]; then bin_dir=$2; else install_root=$2; fi
      shift 2
      ;;
    --skills) link_skills=1; shift ;;
    --allow-downgrade) allow_downgrade=1; shift ;;
    --force) force=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 24 or newer is required (node is not on PATH); nothing was installed." >&2
  exit 1
fi
node_version=$(node --version 2>/dev/null || echo unknown)
node_major=${node_version#v}
node_major=${node_major%%.*}
case "$node_major" in
  ''|*[!0-9]*) node_major=0 ;;
esac
if [ "$node_major" -lt 24 ]; then
  printf 'Node.js 24 or newer is required (found %s); nothing was installed.\n' "$node_version" >&2
  exit 1
fi

# atomic_replace SRC DST: rename SRC over DST in one step (also for symlinks to directories).
atomic_replace() {
  node -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' "$1" "$2"
}

# has_dependencies PACKAGE_JSON: true when it declares runtime dependencies.
has_dependencies() {
  node -e 'const p = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")); process.exit(Object.keys(p.dependencies || {}).length > 0 ? 0 : 1)' "$1"
}

# version_of CMD prints vX.Y.Z from "session-prompts vX.Y.Z", or nothing.
version_of() {
  line=$("$@" --version 2>/dev/null | head -n 1) || line=''
  case "$line" in
    "session-prompts v"*) ;;
    *) return 0 ;;
  esac
  candidate=${line#session-prompts }
  if printf '%s\n' "$candidate" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; then
    printf '%s\n' "$candidate"
  fi
}

# compare_versions prints -1, 0 or 1 for vA against vB.
compare_versions() {
  a=${1#v}
  b=${2#v}
  old_ifs=$IFS
  IFS=.
  # shellcheck disable=SC2086
  set -- $a $b
  IFS=$old_ifs
  for pair in "$1 $4" "$2 $5" "$3 $6"; do
    left=${pair% *}
    right=${pair#* }
    if [ "$left" -lt "$right" ]; then printf '%s\n' -1; return 0; fi
    if [ "$left" -gt "$right" ]; then printf '%s\n' 1; return 0; fi
  done
  printf '%s\n' 0
}

source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
for path in bin/session-prompts src/cli/main.ts src/core/operations.ts package.json skills templates; do
  if [ ! -e "$source_dir/$path" ]; then
    printf 'Incomplete package, missing %s; nothing was installed.\n' "$path" >&2
    exit 1
  fi
done
new_version=$(version_of sh "$source_dir/bin/session-prompts")
if [ -z "$new_version" ]; then
  echo "The package does not report its version; nothing was installed." >&2
  exit 1
fi

target="$bin_dir/session-prompts"
if [ -d "$target" ] && [ ! -L "$target" ]; then
  printf 'The destination is a directory; nothing was installed: %s\n' "$target" >&2
  exit 1
fi

action=install
copy_files=1
if [ -e "$target" ] || [ -L "$target" ]; then
  old_version=$(version_of "$target")
  if [ -z "$old_version" ]; then
    if [ "$force" -ne 1 ]; then
      printf 'Something else is already at %s (unknown version).\n' "$target" >&2
      printf 'To replace it with %s, run again with --force. Nothing was installed.\n' "$new_version" >&2
      exit 1
    fi
    action="replace the unknown install with $new_version"
  else
    order=$(compare_versions "$new_version" "$old_version")
    case "$order" in
      0)
        if [ "$force" -eq 1 ]; then
          action="reinstall $new_version"
        else
          copy_files=0
          action=same
        fi
        ;;
      -1)
        if [ "$allow_downgrade" -ne 1 ]; then
          printf 'The installed version (%s) is newer than the package (%s).\n' "$old_version" "$new_version" >&2
          echo "To go back anyway, run again with --allow-downgrade. Nothing was installed." >&2
          exit 1
        fi
        action="downgrade from $old_version to $new_version"
        ;;
      1) action="update from $old_version to $new_version" ;;
    esac
  fi
fi

staged=''
cleanup() {
  for item in $staged; do
    rm -rf -- "$item"
  done
}
trap cleanup EXIT HUP INT TERM

if [ "$copy_files" -eq 1 ]; then
  mkdir -p -- "$install_root" "$bin_dir"
  stage="$install_root/.$new_version.new.$$"
  staged="$stage"
  mkdir -- "$stage"
  for item in bin src package.json package-lock.json skills templates bootstrap docs examples README.md CHANGELOG.md LICENSE install.sh; do
    if [ -e "$source_dir/$item" ]; then
      cp -R -- "$source_dir/$item" "$stage/"
    fi
  done
  if [ -d "$source_dir/web/build" ]; then
    mkdir -p -- "$stage/web"
    cp -R -- "$source_dir/web/build" "$stage/web/build"
  fi
  # Runtime dependencies: a release archive ships production node_modules; a Git
  # checkout's node_modules may hold dev tools, so it is installed fresh instead.
  if [ -d "$source_dir/node_modules" ] && [ ! -e "$source_dir/.git" ]; then
    cp -R -- "$source_dir/node_modules" "$stage/"
  elif has_dependencies "$stage/package.json"; then
    if ! command -v npm >/dev/null 2>&1 || [ ! -f "$stage/package-lock.json" ]; then
      echo "Runtime dependencies are needed and npm (or package-lock.json) is missing; nothing was installed." >&2
      exit 1
    fi
    if ! (cd "$stage" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error >/dev/null); then
      echo "npm ci --omit=dev failed; nothing was installed." >&2
      exit 1
    fi
  fi
  chmod 755 "$stage/bin/session-prompts" "$stage/install.sh" 2>/dev/null || true
  if ! [ "$(version_of sh "$stage/bin/session-prompts")" = "$new_version" ]; then
    echo "The staged copy does not run; nothing was installed." >&2
    exit 1
  fi
  final="$install_root/$new_version"
  old=''
  if [ -e "$final" ]; then
    old="$install_root/.$new_version.old.$$"
    mv -- "$final" "$old"
  fi
  mv -- "$stage" "$final"
  staged="$old"
  ln -s "$new_version" "$install_root/.current.new.$$"
  atomic_replace "$install_root/.current.new.$$" "$install_root/current"
  ln -s "$install_root/current/bin/session-prompts" "$bin_dir/.session-prompts.new.$$"
  atomic_replace "$bin_dir/.session-prompts.new.$$" "$target"
fi

skills_report=''
if [ "$link_skills" -eq 1 ]; then
  shared="$home/.agents/skills"
  mkdir -p -- "$shared"
  for skill in task-session-prompt session-prompts task-delivery; do
    want="$install_root/current/skills/$skill"
    link="$shared/$skill"
    if [ -L "$link" ]; then
      case "$(readlink "$link")" in
        *session-prompts*) ;;
        *) skills_report="$skills_report\n  skipped $link (a link not owned by session-prompts)"; continue ;;
      esac
      if [ "$(readlink "$link")" != "$want" ]; then
        ln -s "$want" "$shared/.$skill.new.$$"
        atomic_replace "$shared/.$skill.new.$$" "$link"
        skills_report="$skills_report\n  relinked $link"
      fi
    elif [ -e "$link" ]; then
      skills_report="$skills_report\n  skipped $link (a real directory; remove it to let the installer manage it)"
      continue
    else
      ln -s "$want" "$link"
      skills_report="$skills_report\n  linked $link"
    fi
    for agent_dir in "$home/.claude/skills:../../.agents/skills" "$home/.grok/skills:../../.agents/skills" \
                     "$home/.gemini/config/skills:../../../.agents/skills"; do
      dir=${agent_dir%%:*}
      rel=${agent_dir#*:}
      [ -d "$dir" ] || continue
      if [ -L "$dir/$skill" ] && [ "$(readlink "$dir/$skill")" = "$rel/$skill" ]; then
        continue
      fi
      if [ -e "$dir/$skill" ] || [ -L "$dir/$skill" ]; then
        skills_report="$skills_report\n  skipped $dir/$skill (exists and is not the shared link)"
        continue
      fi
      ln -s "$rel/$skill" "$dir/$skill"
      skills_report="$skills_report\n  linked $dir/$skill"
    done
  done
fi

case "$action" in
  same) printf 'session-prompts %s is already installed in %s. Nothing changed.\n' "$new_version" "$bin_dir" ;;
  install) printf 'session-prompts %s installed: %s -> %s/%s\n' "$new_version" "$target" "$install_root" "$new_version" ;;
  *) printf 'Done: %s (%s).\n' "$action" "$target" ;;
esac
if [ "$link_skills" -eq 1 ]; then
  if [ -n "$skills_report" ]; then
    printf 'Skills:%b\n' "$skills_report"
  else
    echo "Skills: already linked."
  fi
fi
case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) printf 'Note: %s is not on PATH; add it to use session-prompts by name.\n' "$bin_dir" ;;
esac
