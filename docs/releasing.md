# Installing and releasing

## Install

From a published release (Linux and macOS, Node.js 24+):

```sh
curl --proto '=https' --tlsv1.2 -fsSL https://github.com/lucaswilliameufrasio/session-prompts/releases/latest/download/session-prompts-installer.sh | sh -s -- --skills
```

From a checkout or an extracted release archive:

```sh
sh install.sh --skills
```

What it does (no sudo, no PATH edits, no services, the prompt database is not
touched):

| Path | Content |
| --- | --- |
| `~/.local/share/session-prompts/releases/vX.Y.Z/` | Versioned copy of the toolkit (CLI, core, TUI, built web app, production `node_modules`); previous versions are kept |
| `~/.local/share/session-prompts/releases/current` | Link to the active version, switched atomically |
| `~/.local/bin/session-prompts` | Link to `current/bin/session-prompts` |
| `~/.agents/skills/<skill>` (with `--skills`) | Link to `current/skills/<skill>` |
| `~/.claude/skills`, `~/.grok/skills`, `~/.gemini/config/skills` (with `--skills`, when present) | Relative links to `~/.agents/skills/<skill>` (Claude Code + OpenCode, Grok, Antigravity) |

Version rules: newer than installed updates; same version does nothing
(`--force` reinstalls the files); older is refused unless `--allow-downgrade`;
an unknown program at `~/.local/bin/session-prompts` is refused unless
`--force`. With `--skills`, real directories and links that do not point into a
`session-prompts` path are never replaced; they are reported as skipped.

Options: `--bin-dir DIR`, `--install-root DIR`, `--skills`,
`--allow-downgrade`, `--force`. The remote installer also accepts
`--tag vX.Y.Z`, `--repo owner/name` and `--from-dir DIR` (install from
already downloaded assets with the same checksum check).

The installer needs Node.js 24 or newer and refuses to install otherwise. A
release archive carries its production `node_modules`; installing from a Git
checkout instead runs `npm ci --omit=dev` in the staged copy when
`package.json` declares runtime dependencies (none today).

Check: `session-prompts --version` and `session-prompts doctor`.

Update an installed copy later with:

```sh
session-prompts update --check   # running version and newest release, changes nothing
session-prompts update           # download and run the newest release's installer
```

`update` finds the newest tag from the redirect of
`https://github.com/<repo>/releases/latest` (a HEAD request, no GitHub API),
downloads that release's `session-prompts-installer.sh` and runs it with `sh`,
adding `--skills` when `~/.agents/skills/session-prompts` is a session-prompts
link. `--version vX.Y.Z` picks a release, `--repo owner/name` another
repository; `SESSION_PROMPTS_RELEASE_BASE` replaces `https://github.com`
(tests point it at a local server). It refuses to run from a Git checkout.

Uninstall: remove `~/.local/bin/session-prompts`, the skill links that point
into `session-prompts`, and `~/.local/share/session-prompts/releases`. The
database (`~/.local/share/session-prompts/prompts.db`) is separate; delete it
only if you want to lose saved prompts and history.

## Release a new version

Versions follow SemVer and commits follow Conventional Commits (the changelog
is generated from them with `git-cliff` and `cliff.toml`). Everything up to the
last step is local.

1. **Prepare** (clean tree, on the commit to release):

   ```sh
   sh scripts/prepare-release.sh X.Y.Z
   ```

   Bumps the version in `package.json` (and `package-lock.json`), regenerates `CHANGELOG.md`, runs
   `scripts/check.sh`, commits `chore(release): vX.Y.Z` and creates the
   annotated tag `vX.Y.Z`. It refuses a version that is not newer than the last
   tag, and rolls the files back if the gate fails. Nothing is pushed.

2. **Package** into a new directory:

   ```sh
   sh scripts/package-release.sh vX.Y.Z ~/releases/session-prompts-vX.Y.Z
   ```

   Requires a clean tree with `HEAD` tagged `vX.Y.Z` and the code reporting
   that version; runs the gate again. It builds the web app itself from the
   tracked sources (`npm ci` and `npm run build` in `web/`), so a missing or
   stale local `web/build/` never reaches the archive; if that build fails,
   nothing is packaged. Produces
   `session-prompts-vX.Y.Z.tar.gz` (tracked files, production `node_modules`
   from `npm ci --omit=dev`, and `web/build/`; deterministic order, owners and
   timestamps),
   `session-prompts-installer.sh` (tag and repository filled in),
   `SHA256SUMS`, `COMMIT` and `RELEASE-NOTES.md` (install instructions, this
   version's changelog section and the verified commit).
   `--allow-dirty` is for rehearsals only: it writes `LOCAL-ONLY`, and those
   assets cannot be published.

3. **Try it locally** before publishing:

   ```sh
   sh ~/releases/session-prompts-vX.Y.Z/session-prompts-installer.sh --from-dir ~/releases/session-prompts-vX.Y.Z --skills
   session-prompts --version
   ```

4. **Publish** (only when publishing is authorized):

   ```sh
   git push origin HEAD --follow-tags
   sh scripts/publish-release.sh vX.Y.Z ~/releases/session-prompts-vX.Y.Z
   ```

   `publish-release.sh` refuses `LOCAL-ONLY` assets, a tag that does not point
   at the packaged commit, or a tag missing on `origin`; it re-verifies the
   checksums and makes a single `gh release create` call with the three assets
   and the release notes. It does not wait on or poll CI.

The release repository defaults to `lucaswilliameufrasio/session-prompts`;
override it with `SESSION_PROMPTS_RELEASE_REPO=owner/name` for both
`package-release.sh` and `publish-release.sh`.

Users then update with the same installer command; the installer moves
`current` and the command to the new version and keeps the old one.
