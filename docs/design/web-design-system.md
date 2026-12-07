# Web design system: "Terminal ledger"

This document is the source of truth for the `session-prompts` web app and its
interface work. Tokens are implemented in [tokens.css](tokens.css). The research
and the direction comparison are in [references.md](references.md). Terminal
mapping is in [tui-guidance.md](tui-guidance.md).

Target stack: SvelteKit with Svelte 5 runes and plain CSS (scoped component
`<style>` blocks plus the global `tokens.css`). No Tailwind, no UI kit, no web
fonts, no external requests. The app runs locally and must work offline.

## 1. Jobs the interface serves

| Moment | The operator needs to… | Using these facts |
| --- | --- | --- |
| Returning | see what is ready to launch and what blocks the rest | task status, priority, blockers, data age, prompt presence |
| Preparing | find, read, edit and archive reviewed prompts | title, task ref, checkout, batch note, prompt body, revisions |
| Launching | confirm exactly what will run before it runs | task, checkout, harness, workspace (id + label), endpoint, reply language, exact prompt |
| After launch | trust what happened, and know what to do if it is not clean | tab created, command submitted, startup confirmed / uncertain / failed, tab and pane IDs |
| Start now | open a delivery session for a task with no saved prompt | task ref, checkout (`--cwd`, never guessed), harness, workspace, endpoint |
| Configuring | set defaults once per project | default checkout, harness, workspace, reply language, stale threshold |

The core promise is **"what you reviewed is exactly what ran, and we tell you
honestly how far it got."** Every design choice below supports that sentence.

## 2. Concept and principles

**Concept: Terminal ledger.** The app is a ledger of reviewed prompts and of
launch attempts. It is written in the operator's own terminal vocabulary.
Sans-serif type carries the interface. Monospace carries the machine truth:
refs, paths, argv and prompt text. Hairline rules separate entries, and colour
is spent only on status.

Principles. Each one is a rule a reviewer can check.

1. **Machine truth is monospace and verbatim.** Task refs, checkouts, workspace
   IDs, harness names, commands and prompt bodies render in `--sp-font-mono`
   exactly as the CLI prints them, so we never paraphrase a path or truncate a
   ref without a way to see and copy it in full.
2. **Colour means status, nothing else.** Chrome is neutral. Hue appears only in
   status badges, the proof ladder, inline errors and the teal cursor accent,
   so we never use a coloured button, coloured section or tinted card for
   decoration.
3. **Status is a word plus a shape, then a colour.** Every state has a text label
   and a distinct glyph shape, so we never rely on colour alone (WCAG 1.4.1)
   and the no-colour TUI reads the same.
4. **Review before effect.** Any action that creates a Herdr tab goes through the
   launch review panel, which shows the resolved values. We never launch from
   a single click on a list row.
5. **Unknown is never ready, and old is never silent.** Unknown status renders as
   unknown, and data older than the stale threshold is labelled with its age.
   We never present cached task data as current.
6. **Keyboard first, pointer complete.** Every action has a visible control.
   Frequent actions also have a shortcut shown beside the control, so we never
   make a shortcut the only path.
7. **No browser dialogs.** No `alert`, `confirm` or `prompt`. Use inline confirm,
   undo or the Modal component.

## 3. Identity layer

These moves come from the product, not from a reference. Use at most one of
each per screen region.

| Move | Source in the product | Job | Where it may appear | Replaces |
| --- | --- | --- | --- | --- |
| **Cursor block** `▍`: a 3×14 px bar in `--sp-accent` | a terminal's block cursor; prompts are typed into a pane | marks the current place | active sidebar item, selected list row (left edge), wordmark `session-prompts▍`, active step in the launch flow | tinted active rows, underline tabs |
| **Proof ladder**: three cells, `Tab ▸ Command ▸ Startup` | the three separate launch facts the CLI reports | confirms how far a launch got | launch result panel (large), history rows and "last launch" in prompt detail (small) | a single success/failure badge |
| **Argv line**: a mono line prefixed `$` that shows the exact command, with the prompt as one quoted element | the runner passes the prompt as one exact argv element | expresses that nothing is rewritten | launch review panel, dry-run plan, "Copy command" fallback | a prose summary of what will run |

Rules:

- The cursor block is the only filled accent shape on a screen region. The
  focus ring is a separate accent outline and is always allowed.
- The proof ladder always pairs each cell with its word and value
  ("Tab created · yes"). The cells alone never stand in for the words.
- The argv line never wraps a path mid-segment. It scrolls horizontally inside
  its block and has a Copy button.

## 4. Tokens

All values live in [tokens.css](tokens.css). Components reference only the
`--sp-*` semantic names.

### Colour (dark is the default; light comes via `prefers-color-scheme` or `[data-theme="light"]`)

| Token | Dark | Light | Role | Contrast (dark / light) |
| --- | --- | --- | --- | --- |
| `--sp-bg-canvas` | `#0d0e10` | `#fbfbfa` | app background, list column | — |
| `--sp-bg-panel` | `#131417` | `#f3f3f1` | sidebar, detail, editor | — |
| `--sp-bg-raised` | `#1a1b1f` | `#ebebe8` | hover, input fill, code block | — |
| `--sp-bg-pressed` | `#222328` | `#e2e2de` | selected row, pressed | — |
| `--sp-text-primary` | `#ececee` | `#17181a` | titles, values | 16.4 / 17.2 on canvas; ≥13.3 on all surfaces |
| `--sp-text-secondary` | `#acb0b8` | `#4b5058` | labels, metadata | 8.9 / 7.8 on canvas; ≥6.3 everywhere |
| `--sp-text-tertiary` | `#8c919a` | `#5a5f68` | timestamps, hints, placeholders | 6.1 / 6.2 on canvas; ≥4.9 everywhere |
| `--sp-border-subtle` | `#212226` | `#e8e8e4` | row dividers (decorative) | — |
| `--sp-border` | `#2c2e33` | `#dadad5` | panel edges (decorative) | — |
| `--sp-border-control` | `#6e727a` | `#7a7e86` | input, chip, checkbox outline | 4.0 / 3.9 on canvas; ≥3.4 on raised (1.4.11) |
| `--sp-accent` | `#3fc1b5` | `#076b65` | focus ring, cursor block, links, selection | 8.7 / 6.2 on canvas; ≥4.9 everywhere |
| `--sp-accent-subtle` | `#10282a` | `#e1f2f0` | selection tint behind text | primary text 13.1 / 15.4 |
| `--sp-action-primary-bg` | `#ececee` | `#17181a` | primary button fill | label 16.4 / 17.2 |
| `--sp-status-ok` | `#56c77f` | `#176a39` | ready, confirmed, yes | 9.1 / 6.4; on own tint 7.6 / 5.8 |
| `--sp-status-warn` | `#e3a849` | `#875000` | blocked, uncertain, conflict, stale | 9.2 / 6.4; on tint 7.5 / 5.7 |
| `--sp-status-danger` | `#f27a72` | `#b02a22` | failed, validation error | 7.2 / 6.3; on tint 6.2 / 5.5 |
| `--sp-status-neutral` | `#9a9ea6` | `#575c65` | unknown, archived, not reached | 7.2 / 6.5; on tint 6.3 / 5.8 |

Every text/background pair above was computed with the WCAG 2.x relative
luminance formula. The lowest readable-text pair in either theme is
`--sp-text-tertiary` on `--sp-bg-pressed` in light mode, at 4.94:1. Accent and
status colours stay at or above 4.5:1 on every surface, so they may be used as
text.

Rules:

- Use tints (`*-subtle`) only behind a status badge or an inline message. Never
  tint a whole row, card or section.
- The primary button is inverted neutral (`--sp-action-primary-bg`). The accent
  is never a button fill. The only exception is the active step marker, which
  is the cursor block.
- A destructive button uses `--sp-status-danger` text with a
  `--sp-status-danger` 1px border on a transparent background. It never uses a
  solid red fill.

### Typography

| Token | Size / line | Weight | Use |
| --- | --- | --- | --- |
| `--sp-text-2xl` | 24 / 32 | 600, tracking −0.011em | launch outcome headline only |
| `--sp-text-xl` | 20 / 28 | 600, tracking −0.011em | object title (prompt title, screen title when no object) |
| `--sp-text-lg` | 16 / 24 | 600 | panel section titles ("Review launch", "Revisions") |
| `--sp-text-md` | 14 / 20 | 400 body, 500 row title and button | UI body, row titles, inputs, buttons |
| `--sp-text-sm` | 13 / 18 | 400; 500 for badge labels | metadata, badges, mono refs, prompt editor, argv |
| `--sp-text-xs` | 12 / 16 | 500 | kbd, column headers, timestamps, counts |

- Families: `--sp-font-sans` (system UI stack; Inter is used only if it is
  installed locally) and `--sp-font-mono` (`ui-monospace` first). No
  `@font-face`, no CDN.
- Numbers: `font-variant-numeric: tabular-nums` globally, so IDs (`#12`),
  priorities and ages align in columns.
- Case: sentence case everywhere. No letter-spaced caps labels above groups.
  Column headers are 12 px, weight 500, `--sp-text-tertiary`, sentence case.
- Scan leader: in a row, the title (14/500, primary) leads. In a detail, the
  title (20/600) and its status badge sit on one line. In a launch result, the
  outcome headline (24/600) leads.
- Truncation: titles truncate with an ellipsis at one line in rows and wrap in
  detail. Refs and paths use **middle truncation**
  (`~/code/…/demo-repo-a`) in rows, carry the full value in a `title`
  attribute, and show in full with a copy button in detail. Never truncate
  the workspace ID or the harness.
- Measure: help text and batch notes `max-inline-size: var(--sp-measure-prose)`
  (68ch). The prompt editor column is capped at `--sp-measure-code` (100ch).
- Respect user font size: all sizes in `rem`. Layout must survive 200% zoom
  (1.4.4) and reflow at 320 CSS px (1.4.10).

### Space, size, shape, depth

- Spacing is on a 4 px base. Use 8 for gaps inside a component, 12–16 between
  related groups, 24–32 between sections. Group with spacing first. Add a rule
  (`--sp-border-subtle`) only between repeated rows or regions.
- Row height is 36 px (`--sp-row-height`), or 32 px in `[data-density="compact"]`.
  Controls are 32 px (28 px compact). Pointer targets are never below 24×24 px
  (2.5.8).
- Radius: 3 px for kbd, badges and ladder cells; 6 px for buttons, inputs,
  chips and row hover fills; 8 px for panels, popovers, toasts and the editor;
  12 px for the modal and command palette.
- Depth comes from surface lightness. Only floating layers (popover, toast,
  modal, palette) get `--sp-shadow-float` or `--sp-shadow-modal`. Panels
  touch with a 1px `--sp-border`. No soft shadows on static content. No glass
  or blur.

### Iconography

- One stroke icon set drawn as inline SVG: 16 px grid, 1.5 px stroke,
  `currentColor`, round caps. Vendor the SVG files into the repo; Lucide (ISC
  licence) shapes are acceptable. No icon fonts, no emoji.
- Decorative icons get `aria-hidden="true"`. An icon-only button needs an
  `aria-label` and a tooltip that shows the shortcut.
- Status glyphs differ by **shape**, not only colour:

| State | Glyph | Shape | Colour token |
| --- | --- | --- | --- |
| ready | `●` | filled circle | `--sp-status-ok` |
| blocked | `◆` | filled diamond | `--sp-status-warn` |
| unknown | `○` | hollow circle | `--sp-status-neutral` |
| stale data | `◌` | dashed circle + age | `--sp-status-warn` |
| conflict | `⇄` | two arrows | `--sp-status-warn` |
| archived | `▫` | small hollow square | `--sp-status-neutral` |
| yes / confirmed | `✓` | check | `--sp-status-ok` |
| uncertain | `?` in a half-filled circle | half fill | `--sp-status-warn` |
| failed | `✕` | cross | `--sp-status-danger` |
| not reached | `–` | dash in a hollow cell | `--sp-status-neutral` |
| in progress | `◔` rotating quarter, or static `…` under reduced motion | arc | `--sp-text-secondary` |

### Motion

| Token | Value | Use |
| --- | --- | --- |
| `--sp-duration-quick` | 100 ms | hover fill, chip toggle, button press |
| `--sp-duration-regular` | 160 ms | popover, toast enter, inline confirm reveal |
| `--sp-duration-panel` | 240 ms | side panel, modal, palette enter |
| `--sp-duration-exit` | 120 ms | every exit (exits are faster than entries) |
| `--sp-ease-out` | `cubic-bezier(.215,.61,.355,1)` | entries |
| `--sp-shift-enter` | 4 px | maximum translate on enter |

- Animate only `opacity` and `transform`. Never width, height or top.
- Row selection is instant. Highlights fade in at 0 ms and out at 100 ms, so
  `j`/`k` never lags.
- Proof-ladder cells fill in sequence as each fact is reported. Use no
  artificial delays: a cell changes only when the backend reports the fact.
- `prefers-reduced-motion: reduce` sets every duration to 0 and the shift to
  0. The spinner becomes a static `…` with the text "working". State changes
  still happen; only movement is removed.

### Voice and vocabulary

Use the CLI's words, always the same ones:

| Use | Never |
| --- | --- |
| prompt, saved prompt | template, snippet |
| task, task ref (`gh:owner/repo#12`) | ticket, item |
| checkout | repo folder, directory (except in help text) |
| harness (Claude Code, OpenCode, Grok, Antigravity) | agent, model, AI |
| workspace (Herdr) | project, space |
| launch (a saved prompt), start (no saved prompt), generate (drafts) | run, execute (except `exec`) |
| tab created / command submitted / startup confirmed, uncertain, failed | success, done, oops |
| archive / unarchive | delete (nothing is deleted) |
| endpoint: local, commit, pr, merge, release, deploy | scope, level |

Message patterns:

- Empty: say what belongs here, then the action that fills it. "No saved
  prompts yet. Draft them with Generate, or import a reviewed batch."
- Error: say what happened, then what was or was not created, then the next
  step. "No Herdr workspace matches `nope`. Nothing was created. Pick one
  of: tasks (w1), review (w2)."
- Never use exclamation marks, "Oops", blame, or fake urgency.

## 5. Layout

### Breakpoints and regions

| Width | Regions |
| --- | --- |
| ≥ 1280 px | sidebar 232 px · list (flex, min 420 px) · detail (min 480 px, max 50%) |
| 960–1279 px | sidebar 232 px · list. Detail opens as its own route, replacing the list; Back restores scroll and selection |
| 640–959 px | sidebar collapses to a 48 px top bar with a menu button and the project switcher · list · detail as route |
| < 640 px | single column; filter chips scroll horizontally in one row; actions stack full width |

- URLs hold shareable state: `/prompts?project=app&status=ready&q=greet`,
  `/prompts/12`, `/prompts/12/revisions/3`, `/ready`, `/start`,
  `/launches/41`, `/settings/projects/app`.
- Leaving and returning to a list restores filters (from the URL), the
  selected row and the scroll offset.
- One state enum per screen governs overlays:
  `overlay = 'none' | 'palette' | 'help' | 'review' | 'modal'`. Never several
  booleans.

### App shell wireframe (≥ 1280 px)

```
┌──────────────────┬────────────────────────────────────────┬──────────────────────────────┐
│ session-prompts▍ │ Prompts                         ⌘K  ?  │                              │
│                  │ ┌──────────────────────────────────┐   │       (detail region)        │
│ Project          │ │ / Search prompts…                │   │                              │
│ [ All projects ▾]│ └──────────────────────────────────┘   │                              │
│                  │ [Ready 3] [Blocked 2] [Unknown 1]      │                              │
│ ▍Prompts      14 │ [Stale] [Archived]          Clear all  │                              │
│  Ready work    3 │ ────────────────────────────────────── │                              │
│  Start now    N  │  (rows)                                │                              │
│  Launches        │                                        │                              │
│                  │                                        │                              │
│  Settings     g, │                                        │                              │
│ ──────────────── │                                        │                              │
│ Herdr ● reachable│                                        │                              │
│ Data synced 4m   │                                        │                              │
└──────────────────┴────────────────────────────────────────┴──────────────────────────────┘
```

## 6. Components

All components are Svelte 5 components that use `$props()`, `$state()` and
`$derived()`, with scoped `<style>` that reads only tokens. Event handlers use
properties (`onclick`, `onkeydown`).

### 6.1 App shell and sidebar

- **Anatomy:** a wordmark with the cursor block; the project switcher; nav links
  (Prompts, Ready work, Start now, Launches, Settings) with counts; a footer
  with environment health (Herdr reachable / not reachable, data age).
- **Nav item:** 32 px high, 8 px inline padding, 14/500
  `--sp-text-secondary`, with the count right-aligned in 12 px tertiary.
  Hover uses `--sp-bg-raised`. The current item gets `--sp-text-primary`,
  the cursor block at its left edge and `aria-current="page"`. Use no fill
  for the current item.
- **Project switcher:** a button that opens a listbox popover with a type-ahead
  filter. The options are "All projects" plus the known projects (derived
  from checkouts and task sources). The choice lives in the URL `project=`
  param and persists as the last-used value in `localStorage`. Shortcut `p`.
- **Health footer:** shows "Herdr ● reachable" with an ok glyph, or "Herdr ✕
  not reachable" with danger plus a "Retry" link, then "Data synced 4m ago".
  At or past the stale threshold it shows "◌ Data 3d old · Sync". This footer
  is the only always-visible system status.
- **States:** collapsed (top bar < 960 px), Herdr unreachable, no projects yet
  (the switcher shows "All projects" only and is disabled, with a tooltip
  "Projects appear after you save or sync a task").

### 6.2 Search

- An `<input type="search">`, 32 px high, on `--sp-bg-raised`, with a 1px
  `--sp-border-control` border and radius 6. A leading search icon and a
  trailing `<kbd>/</kbd>` hint are shown while empty; a clear ✕ button appears
  when it has a value.
- Matches title, task ref, checkout path and prompt body. Debounce 120 ms and
  keep the previous results visible while filtering (no spinner swap). The
  query goes into the URL (`q=`) with `replaceState`.
- Match highlighting: matched substrings get `--sp-accent-subtle` background
  with primary text.
- `Esc` with a value clears it. `Esc` when empty blurs the field back to the
  list.

### 6.3 Filter chips

- These are toggle buttons (`aria-pressed`). Each chip is 28 px high with
  radius 6 and a 1px `--sp-border-control` border, and shows its label plus
  a count in 12 px tertiary. Pressed: `--sp-bg-pressed` background,
  `--sp-text-primary` and the state glyph shown. The pressed state never
  relies on colour alone, since the glyph and fill change.
- Chips: Ready, Blocked, Unknown, Stale, Conflicts, Has no prompt (Ready view
  only), Archived. Harness and checkout filters live in the palette or the
  project switcher, not as permanent chips.
- Several chips combine as OR within status and AND across kinds. A
  "Clear all" text button appears only when a chip is active.
- At overflow (< 640 px) the chips stay in one horizontally scrolling row with
  a fade mask that only appears while more content exists.

### 6.4 Status badge

- **Anatomy:** glyph (12 px) + word (13/500), 20 px high, inline padding 6 px,
  radius 3. The background is the `*-subtle` tint and the text/glyph is the
  status colour. No border.
- **Task status:** `ready`, `blocked`, `unknown`.
- **Freshness tag:** shown beside the status badge, not instead of it. It is
  plain tertiary text "4m" when fresh; past the threshold (default 24 h,
  set in Settings) it becomes a warn badge "◌ stale · 3d". `ready` +
  stale renders both: "● ready" and "◌ stale · 3d". The ready-work view
  sorts stale ready items after fresh ones and its review panel repeats the
  age.
- **Prompt state:** `active` shows no badge (it is the default), plus
  `archived`, `conflict` and `checkout unresolved` (warn, "◆ checkout
  unresolved").
- **Launch states:** see the proof ladder (6.10). In compact lists, a single
  outcome badge is allowed: "✓ confirmed", "? uncertain", "✕ failed",
  "– nothing created".
- Badges are never interactive. Filtering happens through the chips.

### 6.5 Prompt list row

```
│▍ ● ready   #12  Add a greeting command                       P1   claude · 2d   │
│            gh:acme/app#12 · ~/code/app                     ✓✓✓ last launch    │
```

- One row is 36 px when only line 1 is shown (compact) or 52 px with the
  second line (default: second line on at ≥ 960 px).
- **Line 1:** status badge, `#id` (mono 13, tertiary, tabular), title (14/500,
  primary, ellipsis), priority (`P1` in mono 12 secondary; P0/P1 add no
  colour), last harness and launch age (12 tertiary).
- **Line 2:** task ref (mono 13 secondary, source prefix `gh:` in tertiary),
  `·`, checkout (mono 13 tertiary, middle-truncated), and a small proof ladder
  for the last launch if there is one.
- The row is a link to `/prompts/:id` (the whole row is clickable, and there
  is one tab stop per row). Row actions (Review launch, Copy command, Archive)
  appear on hover and focus-within, in a right-aligned group of 24 px icon
  buttons with tooltips. They are also reachable through shortcuts and the
  detail view, so hover is never the only path.
- **States:** default; hover (`--sp-bg-raised`); selected or keyboard cursor
  (`--sp-bg-pressed` + cursor block + `aria-selected="true"` inside a
  `role="listbox"`, or `aria-current` for a link list); focus-visible (2px
  accent outline inset −2px); archived (title in secondary, `▫ archived`
  badge); conflict (`⇄ conflict` badge, plus a group header "Conflicts" at
  the top of the list); checkout unresolved (the checkout slot shows the warn
  badge instead of the path).
- Group headers (Ready work, Conflicts) are 28 px high with title 13/600
  primary and the count in 12 tertiary. They are sticky within the list
  scroller.

### 6.6 Buttons

| Variant | Fill | Text | Border | Use |
| --- | --- | --- | --- | --- |
| Primary | `--sp-action-primary-bg` | `--sp-text-on-primary` | none | one per view: "Review launch", "Launch", "Save revision", "Start session" |
| Secondary | transparent | primary | 1px `--sp-border-control` | Copy command, Dry run, Cancel |
| Ghost | transparent | secondary | none; hover raised | toolbar, row actions |
| Danger | transparent | `--sp-status-danger` | 1px danger | Archive (in confirm), Discard changes |

- Height 32 px (compact 28 px). Padding 0 12 px. Weight 14/500. Radius 6.
  A trailing `<kbd>` hint is optional on primary actions ("Launch ⌘↵").
- **States:** hover (primary goes to `--sp-action-primary-bg-hover`; the
  others use `--sp-bg-raised`), pressed (`--sp-bg-pressed`, no scale),
  focus-visible (accent ring, 2px offset), loading (label becomes the action
  in progress, "Launching…", with a spinner; width is locked so nothing jumps;
  `aria-busy="true"`), disabled (50% opacity on the label only, `aria-disabled`,
  and the reason shown in helper text next to the button, never only in a
  tooltip).

### 6.7 Form controls

- **Text input / select:** 32 px, `--sp-bg-raised`, 1px `--sp-border-control`,
  radius 6, 14 px text. The label always sits above (13/500 secondary). Helper
  text goes below (13 tertiary). Placeholder is never the label.
- **Path and ref inputs** use the mono font. Checkout inputs validate on blur
  and on submit: "exists · git work tree ✓" in ok, or the error inline.
- **Segmented control** for harness and endpoint (≤ 6 options) is a
  `role="radiogroup"` with arrow-key movement. The selected segment uses
  `--sp-bg-pressed`, primary text and a check glyph.
- **Workspace picker:** a combobox listing Herdr workspaces as "label (id)",
  for example "tasks (w1)". Ambiguous labels are shown with a warn note
  "2 workspaces share this label; pick by id". There is no implicit "focused
  workspace" default. Show "Herdr not reachable · Retry" inline if listing
  fails.
- **Validation:** validate when the user can act. Show the error under the
  field in `--sp-status-danger` with a `✕` glyph, linked by
  `aria-describedby`; the field border becomes danger. After a failed submit,
  move focus to the first invalid field. With 2 or more errors, add a summary
  at the top of the form with links to each field. Never clear the entered
  values.

### 6.8 Prompt editor (monospace, multiline)

- A `<textarea>` with class `sp-mono`, `--sp-bg-panel`, 1px `--sp-border`,
  radius 8 and padding 12 16, capped at `--sp-measure-code` (100ch).
  `white-space: pre-wrap`, `tab-size: 2`, `spellcheck="false"`. It grows to
  its content up to the viewport, then scrolls inside.
- A gutter on the left shows line numbers in 12 px tertiary mono. It is
  decorative (`aria-hidden`) and generated from the line count.
- A header strip above the editor shows "Prompt · revision 4 · 2,314 chars ·
  58 lines". When edited it adds "● Unsaved changes" (warn glyph + word).
- **Modes:** Read (default; selectable text plus a Copy button), Edit
  (`e` or the Edit button), Diff (when comparing revisions).
- Save with `⌘S`/`Ctrl+S` or the "Save revision" button. Saving creates a new
  revision and never overwrites one. If the text is identical to the current
  revision, show "No changes to save" inline and create nothing, mirroring the
  CLI's identical-import skip.
- Leaving with unsaved changes (route change, Esc out of edit mode) shows an
  inline bar above the editor: "Unsaved changes · Save · Discard · Keep
  editing". It uses SvelteKit `beforeNavigate` to cancel the navigation and
  reveal the bar. Never use `confirm()`.

### 6.9 Version history (revisions)

- A list in the detail's side column (or a tab below the editor at < 1280 px).
  Each entry is 44 px high: "Rev 4" (mono 13), source ("edited", "imported
  from batch #3", "restored from rev 2"), relative time with the absolute
  time in `title`, and a "launched 2×" note if launches used it.
- Selecting a revision shows it read-only, with "Compare with current" (a
  line diff: added lines on `--sp-status-ok-subtle` with a `+` gutter
  glyph, removed lines on `--sp-status-danger-subtle` with `−`; never colour
  alone) and "Restore as new revision". Restoring creates rev N+1.
- Launch history entries link to the exact revision they used.

### 6.10 Proof ladder (launch state)

```
 Large (launch result):
 ┌──────────────┐ ┌──────────────┐ ┌──────────────────┐
 │ ✓ Tab created│▸│ ✓ Command    │▸│ ? Startup         │
 │   w1:t3      │ │   submitted  │ │   uncertain       │
 └──────────────┘ └──────────────┘ └──────────────────┘
 Small (rows):  ✓ ✓ ?   (12px cells, aria-label="Tab created, command submitted, startup uncertain")
```

- There are three cells in a row, joined by a `▸` separator in tertiary.
  Large cells have radius 3, padding 8 12, `--sp-bg-panel` and a 1px border
  in the state colour. Each shows the glyph, word and value.
- **Cell states:** done (`✓`, ok), in progress (`◔`, secondary, with
  `aria-live` text "Waiting for startup…"), not reached (`–`, neutral,
  dashed border), uncertain (`?`, warn), failed (`✕`, danger).
- A cell can only be done if the previous one is done; the UI never shows
  "✓ startup" after "✕ tab".
- The small ladder is a single element with an `aria-label` that spells out
  all three facts.

### 6.11 Launch review / confirm panel

This is the only path to a launch. It opens as a right side panel at
≥ 1280 px (over the detail) or as a full route at narrower widths. It is a
`role="dialog"` with `aria-modal="true"` only when shown as an overlay. Focus
moves to its heading.

Contents, in reading order:

1. **Heading:** "Review launch · #12 Add a greeting command".
2. **Resolved values:** a definition list. Labels are 13 secondary; values are
   mono 13 primary, each with an edit affordance:
   - Task: `gh:acme/app#12` + status badge + freshness.
   - Checkout: `/home/you/code/app` + "git work tree ✓", or an error.
   - Harness: segmented control (claude · opencode · grok · antigravity),
     preselected from the prompt's last choice or the project default; missing
     binaries are disabled with "not on PATH".
   - Workspace: picker, resolved to "tasks (w1)". It is required and has no
     fallback.
   - Endpoint (start only): segmented control, default `local`.
   - Reply language: text with the source shown ("pt-BR · saved prompt").
   - Revision: "Rev 4 (current)".
   - Tab label preview: `T-1 · Add a greeting command`.
3. **Argv line:** `$ claude --name 'Add a greeting command' <prompt: 58 lines,
   2,314 chars>`, with "Show full prompt" to expand the exact text, plus
   "Copy command".
4. **Warnings** (inline, warn tint, above the actions): stale data, blocked
   task, unknown status, conflict. Each has a one-line reason. A warning does
   not block the launch but needs an explicit checkbox: "Launch anyway; task
   status is unknown". Errors (missing checkout, harness, workspace) do
   block, and each is shown next to its field.
5. **Actions:** primary "Launch" (`⌘↵`), secondary "Dry run" (shows the plan
   inline; nothing is created), ghost "Cancel" (`Esc`).

During submit the panel stays open, fields lock (read-only, not hidden), the
button reads "Launching…" and the proof ladder appears beneath and fills live.
When the outcome is known, the panel turns into the launch result (6.12) and
its URL becomes `/launches/:id`.

### 6.12 Launch result panel

| Outcome | Headline (24/600) | Ladder | Next actions |
| --- | --- | --- | --- |
| Confirmed (exit 0) | "✓ Session started" | ✓ ✓ ✓ | "Copy pane ID", "Back to prompts" (primary), "Launch another" |
| Uncertain (exit 4) | "? Startup not confirmed" | ✓ ✓ ? | the Inspect block; "Back to prompts". **No relaunch button.** |
| Failed after tab (exit 5) | "✕ Failed after the tab was created" | ✓ ✕ – or ✓ ✓ ✕ | Inspect block, then "After closing tab w1:t3 yourself, you can launch again" (the relaunch stays disabled until the operator ticks "I closed the tab") |
| Validation (exit 2) | "– Nothing was created" | – – – | the field errors, then "Fix and review again" (primary) |

- Under the ladder, a fact table lists workspace (label + id), tab, pane,
  checkout, harness, detail text (for example "claude foreground with exact
  prompt argv; agent_status=idle"), and the time.
- **Inspect block** (uncertain/failed): copyable commands in mono, each with a
  Copy button:
  `herdr pane read w1:p5 --lines 40`, `herdr pane process-info --pane w1:p5`
  and `herdr pane get w1:p5`, plus the guidance "If the harness is running,
  use the tab as is. If the shell shows an error, fix the cause and close the
  tab yourself before launching again."
- The headline region is `role="status"` (polite) for confirmed and
  `role="alert"` for failed and validation outcomes.

### 6.13 Direct start ("Start now") form

This is a single-column form, max 640 px. Fields: Task ref (mono, with format
help `gh:owner/repo#12 · md:path/to/T-1.md · jira:KEY-12`), Checkout (mono path,
required, "never guessed": it is prefilled only from project defaults and
marked "from project default"), Harness, Workspace, Endpoint, "Agent may update
tracker status" (checkbox, off), Reply language. The primary button is "Review
start", which goes to the same review panel (6.11) with the "start" kickoff
preview, so there is no direct launch from the form. An empty prompt store is
fine and is not mentioned as a problem.

### 6.14 Toasts and inline messages

- Toasts are only for background confirmations of the user's own small actions:
  "Copied pane ID", "Prompt #12 archived · Undo", "Synced 4 tasks". They sit
  bottom-right, max 3 stacked, on `--sp-bg-panel` with `--sp-shadow-float`
  and radius 8, inside an `aria-live="polite"` region. They auto-dismiss
  after 5 s, or 10 s when they carry an action. Hover or focus pauses the
  timer. `Esc` dismisses.
- Errors are **never** only a toast. Errors appear inline next to their cause
  (field, panel or row). An inline message has a tint background, a glyph,
  one sentence, then an action link.
- **Inline confirm** (for archive and discard): the action button is replaced
  in place by "Archive #12? · Archive · Cancel", and focus moves to Cancel.
  It reverts after 8 s without input. Archive also offers Undo in a toast,
  because it is reversible. The Modal is reserved for multi-field
  interruptions (for example, choosing which of two conflicting prompts to
  keep).

### 6.15 Modal

A native `<dialog>` with `showModal()`, `--sp-bg-panel`, radius 12,
`--sp-shadow-modal`, max 560 px, and a `--sp-bg-overlay` scrim. Focus goes to
the first field (or to the heading if there is none). It closes with Esc or
Cancel and focus returns to the trigger. It never stacks over the command
palette.

### 6.16 Command palette

- Opens with `⌘K` / `Ctrl+K` from anywhere, including inside inputs. It is a
  centred overlay, 640 px wide, 72 px from the top, radius 12, with an input
  at the top and results grouped "Actions", "Prompts", "Tasks",
  "Navigation" and "Settings".
- Each result shows an icon, a label, context in tertiary (`#12 ·
  gh:acme/app#12`) and its shortcut as `<kbd>` on the right.
- Uses the ARIA combobox + listbox pattern. ↑/↓ moves, Enter runs, Esc closes
  and returns focus. Typing `>` restricts to actions and `#` to prompts by id.
- Commands include: Review launch for the selected prompt, Start now, Sync
  tasks, Switch project, Switch theme (system/dark/light), Toggle density,
  Copy command, Archive, Go to any screen, and Show keyboard shortcuts.
- "No results for 'xyz'" is followed by "Search prompts for 'xyz'" as the
  fallback action.

### 6.17 Keyboard hint (`<kbd>`)

12 px mono, weight 500, `--sp-text-secondary`, `--sp-bg-raised`, 1px
`--sp-border`, radius 3, min-width 18 px, height 18 px, padding 0 4px. Combos
render as separate keys: `<kbd>⌘</kbd><kbd>K</kbd>`. Show `Ctrl` instead of
`⌘` on non-Apple platforms, detected once.

### 6.18 Loading skeleton

Skeletons are used only on first load of a list or detail. They are rows at
real row height with two bars (title 40% width, metadata 25%) on
`--sp-bg-raised`. There is no shimmer animation; under normal motion they use
an opacity pulse of 0.6↔1 over 1.2 s, and none under reduced motion. After
200 ms without data, show the skeleton. After 5 s, add "Still loading… The
local server may be busy." with a Retry link.

## 7. Keyboard model

Single-key shortcuts are ignored while focus is in a text field, except
`Esc`, `⌘K`, `⌘↵` and `⌘S`. Use `Ctrl` for `⌘` on Linux and Windows.

| Key | Action | Scope |
| --- | --- | --- |
| `⌘K` / `Ctrl+K` | command palette | global |
| `?` | keyboard shortcut help (modal) | global |
| `/` | focus search | lists |
| `g p` / `g r` / `g s` / `g l` / `g ,` | go to Prompts / Ready work / Start now / Launches / Settings | global (sequence, 1 s window) |
| `p` | open project switcher | global |
| `j` / `k` or `↓` / `↑` | move selection | lists |
| `Enter` / `o` | open selected | lists |
| `l` | review launch for selected prompt | list, detail |
| `n` | start now (prefilled with the selected task when in Ready work) | global |
| `c` | copy launch command | list, detail |
| `e` | edit prompt | detail |
| `⌘S` / `Ctrl+S` | save revision | editor |
| `a` | archive (inline confirm) / unarchive | list, detail |
| `h` | revisions | detail |
| `x` | toggle the focused filter chip | chip row |
| `⌘↵` / `Ctrl+Enter` | submit (Launch, Save, Review start) | forms, review panel |
| `Esc` | close overlay → clear search → leave edit mode → back to list | global, stepwise |
| `[` / `]` | previous / next prompt in detail | detail |

- **Focus ring:** `outline: 2px solid var(--sp-focus-ring); outline-offset: 2px`
  on `:focus-visible` for every operable element. Rows use an inset offset
  (−2px) so the ring is not clipped. Never `outline: none` without a
  replacement. Focus is not obscured by sticky headers (2.4.11): use
  `scroll-margin-block` equal to the sticky header height.
- **Skip link** "Skip to main content" appears on first Tab.
- **Help overlay (`?`):** a modal listing the table above grouped by scope,
  with a filter input and a note on how to type in fields. It is generated
  from the same shortcut registry that binds the keys, so it cannot drift.
- **Focus on navigation:** after a route change, focus the new screen's `h1`
  (`tabindex="-1"`). After a panel closes, focus returns to the trigger.
- Shortcuts are listed in tooltips ("Review launch · L") and in the palette.

## 8. States

### 8.1 Global state matrix (applies to every data screen)

| Group | State | Leads the scan | Next action |
| --- | --- | --- | --- |
| Amount | First use, empty store | what this screen is for | Generate drafts · Import batch · Start now |
| Amount | No results for search/filter | "No prompts match 'greet' with Ready" | Clear search · Clear filters (never "create") |
| Amount | All done (nothing ready) | "Nothing ready. 2 tasks are blocked." | View blocked · Sync |
| Amount | One item | singular copy ("1 prompt") | — |
| Amount | Many (500+) | total count in header | virtualized list, sticky group headers |
| Amount | Overflow | counts cap at "999+"; chips scroll | — |
| Content | Long title / path | ellipsis / middle truncation, full value in title + detail | Copy |
| Content | Missing optional field | "—" in tertiary with a label ("No batch note") | — |
| Content | Non-English prompt text | rendered as is; editor is `dir="auto"` | — |
| Content | 200% zoom | layout reflows; no clipped kbd/badges | — |
| Time | First load | skeleton (after 200 ms) | — |
| Time | Refresh over data | data stays; a 2px top progress bar in accent | — |
| Time | Saving / launching | button label in progress; fields locked | — |
| Time | Slow > 5 s | "Still working…" + what is being waited on ("Waiting for Herdr to report the pane") | Cancel where supported |
| Time | Local server unreachable | full-width inline bar: "Can't reach the session-prompts server at 127.0.0.1:PORT. Nothing was changed." | Retry |
| Time | Stale task data | freshness badge + sidebar footer | Sync |
| Time | Herdr not reachable | sidebar footer + review panel blocks launch | Retry · Copy command (fallback) |
| Failure | Recoverable | inline message at the cause | Retry |
| Failure | Not found (`/prompts/999`) | "Prompt #999 doesn't exist or was never saved in this database." | Back to prompts |
| Failure | Validation | field errors + summary | fix fields |
| Failure | Partial (sync of 3 sources, 1 failed) | "Synced 2 of 3 sources. gh:acme/app failed: gh not authenticated." | Retry failed |
| Access | Database inside a Git work tree (refused) | blocking screen with the exact path and why | how to set `SESSION_PROMPTS_DB` |
| Access | Read-only (archived prompt) | "Archived · read-only" in the header | Unarchive |
| Done | Small action | updated row + toast with Undo | Undo |
| Done | Launch | launch result panel (lasting receipt at `/launches/:id`) | per outcome |

### 8.2 Empty-state anatomy

These states use no illustration. A 16 px icon in tertiary, a title (16/600)
and one sentence (14 secondary, 68ch), then up to two buttons (primary +
secondary), placed at the top-left of the content region, not centred in a
void. Copy per screen is listed in section 9.

## 9. Screens

### 9.1 Prompt list (`/prompts`)

**Job:** When returning, the operator needs to find a prompt and act on it,
using title, status, ref and checkout.

```
┌──────────────────┬─────────────────────────────────────────────────────────────────────┐
│ session-prompts▍ │ Prompts  14                                    [Start now N] ⌘K  ?  │
│ Project          │ [/ Search title, ref, path, prompt…                          ] [/]  │
│ [ acme/app    ▾] │ [● Ready 3] [◆ Blocked 2] [○ Unknown 1] [◌ Stale] [⇄ Conflicts 1]   │
│                  │ [▫ Archived]                                           Clear all    │
│ ▍Prompts      14 │ ─────────────────────────────────────────────────────────────────── │
│  Ready work    3 │ Conflicts 1                                                         │
│  Start now       │  ⇄ conflict #13 Add a greeting command (v2)       P1   —            │
│  Launches        │             gh:acme/app#12 · ~/code/app       Resolve in detail →   │
│  Settings        │ All prompts 13                                                      │
│                  │▍● ready    #12 Add a greeting command             P1   claude · 2d  │
│                  │             gh:acme/app#12 · ~/code/app               ✓ ✓ ✓         │
│                  │  ◆ blocked #9  Document the config file           P2   —            │
│                  │             md:…/demo-repo-b#T-1 · ~/code/b                         │
│                  │  ○ unknown #7  Retry sync on 502                  P3   opencode · 5d│
│                  │             jira:OPS-41 · ◆ checkout unresolved       ✓ ✓ ?         │
│                  │  ● ready ◌ stale·3d  #5 Cache feature flags       P2   —            │
│ ──────────────── │             gh:acme/app#40 · ~/code/app                             │
│ Herdr ● reachable│                                                                     │
│ Data synced 4m   │                              ↑↓ move  ↵ open  L launch  / search  ? │
└──────────────────┴─────────────────────────────────────────────────────────────────────┘
```

- Sort: conflicts first, then ready (fresh) → ready (stale) → blocked →
  unknown, by priority then id. Archived prompts are hidden unless the
  chip is on.
- A key-hint bar (12 px tertiary, `<kbd>`) is pinned to the bottom of the
  list. It hides below 960 px.
- At ≥ 1280 px, selecting a row shows the detail in the right region (9.2)
  without leaving the list.
- **Empty (first use):** "No saved prompts yet" / "Prompts are reviewed
  instructions for one task. Draft them with Generate, then import the
  reviewed batch, or start a session now without saving one." Buttons:
  "Import batch" (primary), "Start now".
- **No results:** "No prompts match 'greet' in Ready, Blocked." Buttons:
  "Clear search", "Clear filters".

### 9.2 Prompt detail and editor (`/prompts/:id`)

**Job:** Decide whether this prompt is right and launch it, or fix it.

```
┌───────────────────────────────────────────────────────────────┬──────────────────────┐
│ ← Prompts   #12                                     [ ] [ ]   │ Revisions        h   │
│ Add a greeting command                          ● ready  4m   │ ▍Rev 4  edited  2h   │
│ gh:acme/app#12 ⧉  ·  P1  ·  batch #3                          │   launched 2×        │
│                                                               │  Rev 3  edited  1d   │
│ Checkout   ~/code/app ⧉                 git work tree ✓  Edit │  Rev 2  imported     │
│ Harness    claude (last used)                                 │         batch #3     │
│ Reply in   pt-BR · saved prompt                          Edit │  Rev 1  imported     │
│ Batch note Do demo-repo-a T-1 first; b waits on T-0.          │                      │
│                                                               │ Launches             │
│ Prompt · rev 4 · 2,314 chars · 58 lines        Copy   Edit e  │  #41 ✓✓? 2h  w1:t3   │
│ ┌───────────────────────────────────────────────────────────┐ │  #38 ✓✓✓ 1d  w1:t1   │
│ │ 1  # T-1 - Add a greeting command                         │ │                      │
│ │ 2  Line with "quotes" and 'apostrophes'.                  │ │                      │
│ │ 3  …                                                      │ │                      │
│ └───────────────────────────────────────────────────────────┘ │                      │
│                                                               │                      │
│ [Review launch  L]  [Copy command  C]  [Archive  A]           │                      │
└───────────────────────────────────────────────────────────────┴──────────────────────┘
```

- Header: back link, `#id`, and prev/next arrows (`[` `]`). Title row: title
  (20/600) + status badge + freshness.
- Metadata is a 2-column definition list (label 13 secondary, 112 px wide;
  values mono where machine truth). Copy buttons (⧉) appear for ref and
  checkout.
- The editor is described in 6.8. In edit mode the action row becomes
  "Save revision ⌘S" (primary), "Cancel Esc", and Review launch is disabled
  with the helper "Save or discard changes before launching", because a
  launch must use a saved revision.
- The side column (≥ 1280 px) holds Revisions + Launches. Below 1280 px it
  becomes two disclosure sections under the editor.
- **Conflict:** a warn inline block at the top: "⇄ Task gh:acme/app#12 has 2
  active prompts (#13, #12). Both are kept." Actions: "Compare" (opens a
  side-by-side diff in a Modal with "Archive #13" / "Archive #12" choices)
  and "Keep both for now". Nothing is archived automatically.
- **Checkout unresolved:** the Checkout value reads "◆ unresolved", with a
  "Set checkout" inline field (mono path + Save). Review launch stays
  enabled but the review panel shows the blocking error at the Checkout
  field.
- **Archived:** the header shows "▫ Archived · read-only". The actions are
  "Unarchive" and "Copy command"; the editor is read-only.

### 9.3 Launch review (`/prompts/:id/launch` or the side panel)

```
┌ Review launch ─────────────────────────────────────── Esc ┐
│ #12 Add a greeting command                                │
│                                                           │
│ Task        gh:acme/app#12          ● ready · synced 4m   │
│ Checkout    /home/you/code/app      git work tree ✓       │
│ Harness     [claude ✓][opencode][grok][antigravity ⌀]     │
│                                     antigravity: not on PATH
│ Workspace   [tasks (w1)                            ▾]     │
│ Reply in    pt-BR · from saved prompt                     │
│ Revision    Rev 4 (current)                               │
│ Tab label   T-1 · Add a greeting command                  │
│                                                           │
│ ┌ will run ─────────────────────────────────────────────┐ │
│ │ $ claude --name 'Add a greeting command' '<prompt: 58 │ │
│ │   lines, 2,314 chars>'                       Copy  ⧉  │ │
│ └───────────────────────────────────────────────────────┘ │
│ Show full prompt ▸                                        │
│                                                           │
│ [Launch ⌘↵]  [Dry run]  Cancel                            │
└───────────────────────────────────────────────────────────┘
```

- With a stale/blocked/unknown warning, a warn block appears above the
  actions: "◌ Task data is 3 days old. Status may have changed." plus
  "Sync now" and the checkbox "Launch anyway with 3-day-old data".
- A dry run replaces the argv block with the full plan (workspace label + id,
  checkout, tab label, full prompt) headed "Dry run · nothing was created".

### 9.4 Launch result (`/launches/:id`)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ← Prompt #12                                                Launch #41   │
│                                                                          │
│ ? Startup not confirmed                                                  │
│ The tab exists and the command was submitted, but the harness was not    │
│ seen in the foreground with the exact prompt in time.                    │
│                                                                          │
│ ┌──────────────┐   ┌───────────────────┐   ┌──────────────────────────┐  │
│ │ ✓ Tab created│ ▸ │ ✓ Command         │ ▸ │ ? Startup uncertain      │  │
│ │   w1:t3      │   │   submitted       │   │   agent_status=unknown   │  │
│ └──────────────┘   └───────────────────┘   └──────────────────────────┘  │
│                                                                          │
│ Workspace  tasks (w1)       Tab  w1:t3 ⧉     Pane  w1:p5 ⧉               │
│ Checkout   /home/you/code/app               Harness  claude              │
│ Started    2026-12-06 14:02:11 (2h ago)                                  │
│                                                                          │
│ Inspect the existing tab. Do not launch again yet.                       │
│ ┌──────────────────────────────────────────────────────────────────────┐ │
│ │ $ herdr pane read w1:p5 --lines 40                              ⧉   │ │
│ │ $ herdr pane process-info --pane w1:p5                          ⧉   │ │
│ │ $ herdr pane get w1:p5                                          ⧉   │ │
│ └──────────────────────────────────────────────────────────────────────┘ │
│ If the harness is running, use the tab as is. If the shell shows an      │
│ error, fix the cause and close tab w1:t3 yourself before launching again.│
│                                                                          │
│ [Back to prompts]                                                        │
└──────────────────────────────────────────────────────────────────────────┘
```

- **Confirmed:** the headline is "✓ Session started" and the explanation is
  "claude is running in tasks (w1), tab w1:t3, with the exact prompt." There
  is no inspect block. Primary action: "Back to prompts".
- **Validation:** the headline is "– Nothing was created", the ladder shows
  three not-reached cells, and the errors are listed with "Fix and review
  again".
- **Launches list (`/launches`):** rows with the launch id, prompt or task, a
  small ladder, harness, workspace, tab and time. Filter chips: Confirmed,
  Uncertain, Failed, Nothing created.

### 9.5 Ready work (`/ready`)

**Job:** When starting a work block, choose what to do next, using priority,
readiness, blockers and data age.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Ready work                                                [Sync tasks]  ⌘K   │
│ Task data: newest 4m old, oldest 3d old ◌                                     │
│ ──────────────────────────────────────────────────────────────────────────── │
│ Ready with a saved prompt  2                                                 │
│▍P1 ● ready  gh:acme/app#12      Add a greeting command   #12   [Review L]    │
│  P2 ● ready ◌ stale·3d  gh:acme/app#40  Cache feature flags  #5  [Review L]  │
│ Ready, no saved prompt  1                                                    │
│  P1 ● ready  md:…/repo-a#T-2    Add farewell command     —  [Start now N]    │
│                                                         [Generate prompt]    │
│ Blocked  2                                                                   │
│  P2 ◆ blocked md:…/repo-b#T-1   Document the config file   #9                │
│        blocked by md:…/repo-b#T-0 (○ status unknown)                         │
│ Conflicts  1                       →  open in Prompts                        │
└──────────────────────────────────────────────────────────────────────────────┘
```

- This mirrors `session-prompts next`: same groups, same order, same words.
  Unknown status is never listed under Ready.
- The "blocked by" line names each blocker with its own status badge, and the
  blocker is a link if it is a known task.
- **All done:** "Nothing is ready right now" / "2 tasks are blocked and 1 has
  unknown status. Sync to refresh, or review the blockers." Buttons: "Sync
  tasks", "View blocked".
- **No sources yet:** "No task data yet" / "Ready work comes from synced
  sources: GitHub issues, Markdown task folders, or recorded statuses." with
  "Add a source" (goes to Settings).
- **Sync in progress:** the button reads "Syncing 2 of 3…", the existing rows
  stay, and partial failure is reported inline in the header.

### 9.6 Direct start (`/start`)

```
┌──────────────────────────────────────────────────────────────┐
│ Start now                                                    │
│ Open a fresh delivery session for a task. Nothing is saved.  │
│                                                              │
│ Task ref                                                     │
│ [gh:acme/app#12                                          ]   │
│ gh:owner/repo#N · md:path/T-1.md · jira:KEY-12               │
│                                                              │
│ Checkout                                                     │
│ [/home/you/code/app                                      ]   │
│ from project default · git work tree ✓                       │
│                                                              │
│ Harness   [claude ✓][opencode][grok][antigravity]            │
│ Workspace [tasks (w1)                                  ▾]    │
│ Endpoint  [local ✓][commit][pr][merge][release][deploy]      │
│           How far the agent may go. local changes nothing    │
│           outside the checkout.                              │
│ [ ] Agent may update the task status in the tracker          │
│ Reply in  [pt-BR      ]  from config default                 │
│                                                              │
│ [Review start ⌘↵]   Cancel                                   │
└──────────────────────────────────────────────────────────────┘
```

- `merge`, `release` and `deploy` show a one-line warn note when selected:
  "The agent may merge to the default branch." This is informational and does
  not need a confirm.
- Review start opens the review panel with the start kickoff preview
  ("# Delivery session: app:12 – …").

### 9.7 Settings (`/settings`, `/settings/projects/:project`)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Settings                                                                 │
│ [General] [Projects ▍] [Sources] [About]        ← links, each a route    │
│ ──────────────────────────────────────────────────────────────────────── │
│ Projects               │ acme/app                                        │
│ ▍acme/app              │ Default checkout                                │
│  demo-repo-b           │ [/home/you/code/app                       ] ✓   │
│  ops                   │ Default harness                                 │
│                        │ [claude ✓][opencode][grok][antigravity]         │
│                        │ Default workspace                               │
│                        │ [tasks (w1)                             ▾]      │
│                        │ Reply language                                  │
│                        │ [inherit: pt-BR from config      ▾]             │
│                        │                                                 │
│                        │ [Save project defaults]   Saved 2m ago          │
└──────────────────────────────────────────────────────────────────────────┘
```

- **General:** theme (System / Dark / Light, stored in `localStorage`; it sets
  `data-theme` on `<html>`), density (Comfortable / Compact), stale threshold
  (hours, default 24) and default reply language.
- **About:** read-only facts from `doctor` and `paths`: database path (with a
  warning if it is inside Git), config path, the binaries found (python, herdr,
  claude, opencode, grok, agy, gh) shown as ✓ path or ✕ not found, and the
  Herdr workspaces.
- Each section saves explicitly. A dirty section shows "● Unsaved changes",
  and navigating away triggers the inline unsaved bar (6.8 behaviour). Every
  default shows where its value comes from ("from config.toml",
  "set here", "not set").
- A project with no defaults shows "No defaults yet. Launches will ask for
  checkout, harness and workspace every time." with a "Set defaults" button.

## 10. Directives

MUST

1. Import `tokens.css` once at the root layout. Components use `--sp-*` tokens
   only. A raw hex, px font size or shadow in a component file is a review
   failure.
2. Render refs, paths, workspace IDs, tab and pane IDs, commands and prompt
   text in `--sp-font-mono`, verbatim, with a way to see and copy the full
   value.
3. Pair every status with a word and a glyph from the table in section 4.
4. Route every tab-creating action through the launch review panel. Show the
   resolved workspace as "label (id)".
5. Show the three launch facts separately (proof ladder) on every launch
   outcome, including validation failures.
6. Keep a visible focus ring on every operable element in both themes, and
   restore focus to the trigger when an overlay closes.
7. Put shareable state (project, filters, query, selected prompt, revision) in
   the URL.
8. Label data age wherever task status is shown, and mark it stale past the
   threshold.
9. Show the reason next to every disabled control.
10. Mark the current place with the cursor block (sidebar, selected row, active
    settings section). Allow one per region.

MUST NOT

1. Use `alert()`, `confirm()`, `prompt()` or `window.onbeforeunload` dialogs.
   Use inline confirm, undo or the Modal.
2. Offer a "launch again" action on an uncertain or failed result until the
   operator acknowledges closing the existing tab. The CLI forbids opening a
   second tab for the same attempt.
3. Fall back to the focused or first Herdr workspace when none is chosen.
4. Show unknown status as ready, or hide stale data age.
5. Use colour as the only state cue, tint whole rows or cards by status, or
   add KPI tiles that lead to no decision.
6. Load fonts, icons or scripts from external URLs.
7. Use the accent as a button fill or decoration.
8. Show an error only in a toast.
9. Replace an existing list with a spinner while filtering or refreshing.
10. Use emoji as icons, glass/blur effects, or gradient decoration.

## 11. Implementation notes (SvelteKit, Svelte 5, plain CSS)

- `src/app.css` imports `docs/design/tokens.css` (copy or symlink it into
  `src/lib/styles/tokens.css`; keep one source).
- Set the theme before first paint with a small inline script in
  `app.html` that reads `localStorage.theme` and sets
  `document.documentElement.dataset.theme`. This avoids a flash.
- Shortcut registry: `src/lib/keyboard/registry.svelte.ts` exports a
  `$state` list of `{ keys, scope, label, run }`. One `keydown` listener on
  `window` dispatches. The help modal and the palette read the same list.
- Overlay state is one value:
  `let overlay = $state<'none' | 'palette' | 'help' | 'review' | 'modal'>('none')`.
- Lists: render with `{#each items as item (item.id)}`. Virtualize above
  ~300 rows with a small in-house windowing component (fixed row height
  makes this simple).
- Launch progress: subscribe to server-sent events (or poll the local server
  every 500 ms) and update the ladder only on reported facts.
- Use the native `<dialog>` for modals. Use the Popover API
  (`popover` attribute) for menus where supported, with a positioned `<div>`
  fallback.

## 12. Surfaces

| Surface | Carries over unchanged | Adapts |
| --- | --- | --- |
| Web app | everything here | — |
| TUI | vocabulary, status words + glyphs, proof ladder, argv line, keyboard model, cursor block, screen order | colour depth, layout columns, no hover; see [tui-guidance.md](tui-guidance.md) |
| CLI text output | words and glyphs (with an ASCII fallback) | no layout |

## 13. Review checklist

- [ ] Every colour, size, radius, shadow and duration comes from a `--sp-*` token.
- [ ] Machine truth is mono and copyable; nothing is paraphrased.
- [ ] Every status shows word + glyph; it is checked in greyscale.
- [ ] The cursor block marks the current place, at most one per region.
- [ ] Launch outcomes show all three facts; uncertain/failed have no relaunch.
- [ ] Empty, no-results, all-done, loading, slow, error, stale and
      Herdr-unreachable states are designed and captured.
- [ ] Keyboard-only walkthrough: palette, `?`, `j/k`, `l`, review, `⌘↵`, `Esc`,
      with focus visible and restored.
- [ ] Contrast checked in both themes (tokens are pre-checked; recheck any new
      pair). Reflow works at 320 px and 200% zoom. Reduced motion is honoured.
- [ ] No `alert`/`confirm`/`prompt`; no external requests (check the network
      panel).
- [ ] The first implemented screen was captured at 1440, 1024 and 390 px and
      compared with this document; deviations are recorded below.

## 14. Change log

- 2026-12-06: Initial definition. The "Terminal ledger" direction was chosen
  over "Paper docs" and "Console dashboard" (see references.md). Tokens
  were contrast-checked by computation; no screen has been rendered yet.
