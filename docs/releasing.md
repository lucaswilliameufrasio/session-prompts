# Installing and releasing

## Install

From a published release (Linux and macOS, Python 3.11+):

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
| `~/.local/share/session-prompts/releases/vX.Y.Z/` | Versioned copy of the toolkit; previous versions are kept |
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

Check: `session-prompts --version` and `session-prompts doctor`.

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

   Bumps `session_prompts/__init__.py`, regenerates `CHANGELOG.md`, runs
   `scripts/check.sh`, commits `chore(release): vX.Y.Z` and creates the
   annotated tag `vX.Y.Z`. It refuses a version that is not newer than the last
   tag, and rolls the files back if the gate fails. Nothing is pushed.

2. **Package** into a new directory:

   ```sh
   sh scripts/package-release.sh vX.Y.Z ~/releases/session-prompts-vX.Y.Z
   ```

   Requires a clean tree with `HEAD` tagged `vX.Y.Z` and the code reporting
   that version; runs the gate again. Produces
   `session-prompts-vX.Y.Z.tar.gz` (tracked files only, deterministic),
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
