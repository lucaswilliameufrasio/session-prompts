# TUI guidance: "Terminal ledger" in a terminal

This maps the web direction ([web-design-system.md](web-design-system.md)) to a
terminal UI. The vocabulary, status words and glyphs, proof ladder, argv line,
keyboard model and screen order are the same. Colour depth, layout and
emphasis adapt.

## 1. Principles carried over

1. **Words first, glyph second, colour third.** Every state is readable with
   colour off.
2. **Never paint the background.** Use the terminal's default background and
   foreground. Emphasis comes from bold, dim, reverse and the state colours.
   This keeps the user's theme (dark or light) in charge of contrast.
3. **Machine truth is verbatim.** Refs, paths, IDs and argv are never
   reworded. Truncate paths in the middle (`~/code/…/repo-a`) and show the
   full value in the detail pane.
4. **No modal surprises.** Confirmations are inline on the status line
   (`Archive #12? y/N`), never a blocking popup that steals keys.

## 2. Colour

### Detection order

1. If `NO_COLOR` is set (any value) or `--color=never` is passed, use **no
   colour**. Bold, dim and reverse are still allowed unless `TERM=dumb`.
2. If stdout is not a TTY, use plain text with no escapes.
3. With `--color=always`, or a TTY by default, use the **16-colour ANSI
   palette**. It is the default because the user's terminal theme maps those
   16 slots to colours tuned for its own background.
4. Use 256 colours only if opted in (`--color=256` or `[tui] color = "256"`).
   Use truecolor only with `COLORTERM=truecolor|24bit` **and** an explicit
   opt-in. In both cases a theme must be known (`[tui] theme = "dark" |
   "light"`), because the terminal background cannot be assumed.

### Semantic mapping

| Role | 16-colour (SGR) | 256 dark | 256 light | No colour |
| --- | --- | --- | --- | --- |
| text primary | default fg | default | default | default |
| text secondary | default fg | 250 | 240 | default |
| text tertiary / hints | dim (`2`) | 245 | 243 | dim |
| accent: cursor, focus, links | cyan (`36`) | 43 `#00d7af` | 30 `#008787` | reverse video for focus; `▍`/`>` for cursor |
| ok: ready, confirmed, yes | green (`32`) | 78 `#5fd787` | 28 `#008700` | `●` / `✓` + word |
| warn: blocked, uncertain, stale, conflict | yellow (`33`) | 179 `#d7af5f` | 94 `#875f00` | `◆` / `?` / `◌` / `⇄` + word |
| danger: failed, error | red (`31`) | 210 `#ff8787` | 124 `#af0000` | `✕` + word, bold |
| neutral: unknown, archived, not reached | default + dim | 247 | 242 | `○` / `▫` / `–` + word |
| selected row | reverse (`7`) | reverse | reverse | reverse; `>` cursor if reverse is unsupported |
| headings, row title | bold (`1`) | bold | bold | bold |

Rules:

- Use only the 8 basic hues (31–36 plus default). Never use the bright
  variants (90–97) for meaning; they are unreliable across themes. Never use
  blue (`34`) for text: it fails contrast on many dark themes.
- Colour applies to the glyph and the status word only, never to the whole
  row.
- Colours in the 256 columns approximate the web tokens. Check them on both a
  dark (`#0d0e10`-like) and a light (`#fbfbfa`-like) background before
  release.

### Glyph fallback

If the locale is not UTF-8 (`LC_ALL`/`LC_CTYPE`/`LANG` lacks `UTF-8`) or
`--ascii` is passed, use these ASCII equivalents:

| UTF-8 | ASCII | Meaning |
| --- | --- | --- |
| `●` | `*` | ready |
| `◆` | `!` | blocked |
| `○` | `o` | unknown |
| `◌` | `~` | stale |
| `⇄` | `<>` | conflict |
| `▫` | `-` | archived |
| `✓` | `+` | yes / confirmed |
| `?` | `?` | uncertain |
| `✕` | `x` | failed |
| `–` | `.` | not reached |
| `▍` | `>` | cursor / current |
| `▸` | `>` | ladder separator |
| `│ ─ ┌ ┐ └ ┘` | `\| - + + + +` | frames |

## 3. Layout

The layout is chosen by terminal width (`COLUMNS` / `SIGWINCH`) and
re-evaluated on resize. The selection and scroll position are kept.

### Wide (≥ 120 columns): sidebar · list · detail

```
 session-prompts▍  acme/app ▾          Prompts 14            Herdr ● · synced 4m
┌ nav ──────────┬ list ─────────────────────────────────┬ #12 ───────────────────────────┐
│▍Prompts    14 │ / greet_                              │ Add a greeting command         │
│ Ready       3 │ ● ready   #12 Add a greeting command  │ ● ready · 4m        P1         │
│ Start now     │▍● ready   #5  Cache feature flags  ◌3d│ gh:acme/app#12                 │
│ Launches      │ ◆ blocked #9  Document the config     │ ~/code/app  git ✓              │
│ Settings      │ ○ unknown #7  Retry sync on 502       │ last: ✓ ✓ ?  #41  w1:t3        │
│               │                                       │ ─ prompt · rev 4 · 58 lines ── │
│               │                                       │ # T-1 - Add a greeting command │
└───────────────┴───────────────────────────────────────┴────────────────────────────────┘
 j/k move  ↵ open  l launch  n start  / search  p project  : commands  ? help  q quit
```

- Sidebar: 16 columns. Detail: 40% of the width, minimum 44 columns. The
  list takes the rest.
- Frames use single-line box drawing in the default foreground with dim. A
  pane title sits on the top border.

### Medium (80–119 columns): list ⇄ detail

- The sidebar becomes a one-line tab strip at the top: `Prompts·Ready·Start·
  Launches·Settings`. The current tab is bold, prefixed with `▍` and
  underlined.
- The list fills the width. `↵` replaces the list with the detail, and `Esc`
  or `h` returns to the list with the same selection.

### Narrow (< 80 columns, minimum supported 60 × 16)

- Rows are one line: `● #12 Add a greeting comm… P1`. The ref and checkout
  move to the detail.
- The help bar shrinks to `? help  q quit` plus the two most relevant keys
  for the current screen.
- Below 60 × 16, show only: `Terminal too small (need 60×16, have 52×14).
  Resize, or use the CLI: session-prompts list`.

## 4. Key screens

### Launch review (a full-screen pane, never a popup)

```
 Review launch · #12 Add a greeting command
 Task       gh:acme/app#12            ● ready · synced 4m
 Checkout   /home/you/code/app        git work tree ✓
 Harness    ‹claude›  opencode  grok  antigravity(not on PATH)      ←/→ change
 Workspace  ‹tasks (w1)›  review (w2)                                ←/→ change
 Reply in   pt-BR · saved prompt
 $ claude --name 'Add a greeting command' '<prompt: 58 lines>'
 ◌ Task data is 3 days old.  Launch anyway? (y to tick)
 ⏎ launch   d dry run   v view full prompt   esc cancel
```

- `Tab` and `Shift+Tab` move between fields. The focused field label is in
  reverse video. Launch requires `⏎` while no field is in error.

### Launch result

```
 ? Startup not confirmed                                     Launch #41
 ✓ Tab created w1:t3  ▸  ✓ Command submitted  ▸  ? Startup uncertain
 Workspace tasks (w1)   Pane w1:p5   Checkout /home/you/code/app
 Inspect the existing tab. Do not launch again yet.
   $ herdr pane read w1:p5 --lines 40
   $ herdr pane process-info --pane w1:p5
 y copy pane id   c copy commands   esc back
```

- The proof ladder is always one line of three `glyph word value` groups.
  Below 80 columns it wraps to three lines and never drops a word.
- There is no relaunch key on uncertain or failed results.

## 5. Keybinding help bar

- It sits on the last line and is always visible. Format: `key action`
  pairs separated by two spaces. Keys are bold (or reverse in no-colour
  mode). Actions are dim.
- It is context-sensitive: it shows the 5–8 keys valid on the current screen,
  in order of frequency. `? help` and `q quit` (or `esc back` inside a
  sub-screen) always come last.
- Transient messages (toasts) take over the line above the help bar for 5
  seconds, then clear. Errors stay until the next key press and use the
  danger colour plus `✕`.
- `?` opens a full-screen help listing every binding by scope, using the same
  registry as the web app, so the two keep identical bindings.

| Key | Action |
| --- | --- |
| `j`/`k`, `↓`/`↑` | move |
| `g`/`G` | top / bottom |
| `↵` / `o` | open |
| `esc` / `h` | back / close |
| `/` | search (in place, `esc` clears) |
| `:` or `Ctrl+K` | command line / palette |
| `l` | review launch |
| `n` | start now |
| `c` | copy command (OSC 52 when supported, else printed) |
| `e` | edit prompt in `$EDITOR` (saved as a new revision on exit if changed) |
| `a` | archive (inline `y/N`) |
| `p` | project switcher |
| `1`–`5` | jump to Prompts, Ready, Start, Launches, Settings |
| `?` | help |
| `q` | quit (asks inline only if a form is dirty) |

## 6. Accessibility in the terminal

- Never rely on colour or on blinking. Do not use the blink attribute.
- Honour `NO_COLOR` and `TERM=dumb`, and offer `--ascii`.
- Keep the cursor on the selected row (move the real terminal cursor there),
  so screen magnifiers and readers track the selection.
- Every screen works from a plain `session-prompts` CLI command as well. The
  TUI is a convenience, not the only path.
