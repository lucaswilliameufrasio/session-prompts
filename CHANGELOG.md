# Changelog

All notable changes to this project will be documented in this file.

## [0.4.0] - 2026-12-15

### Bug Fixes

- Confirm discarding review choices before switching tabs
- Keep the current screen when an async launch finishes
- Install web dev dependencies regardless of NODE_ENV
- Escape leaves a text field when nothing else uses it; revisions page lets Escape close overlays

### Features

- Choose the agent model per launch with --model

### Testing

- Wait for the Herdr workspace choices before picking one
- Wait for the workspace plan before launching
## [0.3.1] - 2026-12-08

### Bug Fixes

- Build the web app from tracked sources while packaging; fail without it
- Never trap keys in the Start ref field; alt+1-5 switch tabs anywhere; y/N questions take every key
- Let bare task refs start with q, r or i in the Start tab
- Take a paste in the Start tab before the field has the focus
- Start a Start-tab ref with any single character, emoji included

### Chores

- V0.3.1

### Documentation

- Record real Herdr launch check for v0.3.0
## [0.3.0] - 2026-12-07

### Breaking Changes

- [**breaking**] Port toolkit core and CLI to TypeScript 

### Bug Fixes

- Shorten skill descriptions for listing budget
- Wrap long errors, details and the argv line instead of cutting them

### Chores

- V0.3.0

### Features

- Terminal UI and local web app over the shared core
## [0.2.0] - 2026-12-06

### Chores

- V0.2.0

### Documentation

- Record v0.1.0 publication and installer check

### Features

- Support Grok and Antigravity harnesses; add Linux and macOS CI
- Reply language for kickoffs and skills, never from the system locale

### Testing

- Fix macOS CI 
## [0.1.0] - 2026-12-05

### Bug Fixes

- Mark every --allow-dirty rehearsal as LOCAL-ONLY

### Chores

- Add MIT license and neutral examples
- V0.1.0

### Documentation

- Record verification for 5a46e7a
- Shared skill layout for Grok, Antigravity, Claude Code and OpenCode
- Record installer and v0.1.0 release verification

### Features

- Session-prompts toolkit 
- Version-aware installer and local release flow
