# Design references and direction

Research inputs for the `session-prompts` web app and terminal UI. The decisions
they led to are in [web-design-system.md](web-design-system.md) (web),
[tui-guidance.md](tui-guidance.md) (terminal) and [tokens.css](tokens.css).

All references were consulted on **2026-12-06**. We took patterns and
measurements only. We did not take logos, brand marks, illustrations, copy,
proprietary fonts, exact palettes or page compositions.

## What the product needs from a reference

`session-prompts` is a local, single-operator developer tool. When the operator
returns to it, they need to:

1. find a reviewed prompt or a ready task among many (a list with search and filters);
2. check exactly what will run: task, checkout, harness and workspace (review);
3. launch, then trust a three-part result: tab created, command submitted,
   startup confirmed or uncertain or failed.

So the references were picked for **dense list and detail work, honest status,
keyboard speed and monospace "machine truth"**. Marketing-page composition was
out of scope.

## Method and its limits

- For each product we fetched the public homepage, docs or blog pages, then
  downloaded the stylesheets those pages ship and extracted the CSS custom
  properties. The values below are **measured from that CSS**, not estimated
  from screenshots.
- The logged-in product apps (the Linear workspace, the PlanetScale dashboard,
  the Resend dashboard) need an account, so we did not inspect them. Their
  marketing sites share tokens with the apps. Even so, claims about in-app
  density, shortcuts and empty states come from general product knowledge and
  are labelled *(not measured)*.
- Nothing was rendered side by side in a browser for this document. The
  direction comparison below is a written proposal with ASCII compositions,
  and the first implemented screen must be captured and compared (see the
  review checklist in the design system).

## Reference board

### A. Linear

| URL | Consulted |
| --- | --- |
| https://linear.app | 2026-12-06 |
| https://linear.app/now/how-we-redesigned-the-linear-ui (post dated 2024-03-28) | 2026-12-06 |
| https://linear.app/docs/conceptual-model | 2026-12-06 |
| Site stylesheets under `static.linear.app/web/_next/static/css/` | 2026-12-06 |

**Role:** the quality bar for dense list views, a layered neutral surface
system and restrained accent use.

Measured traits:

- **Surfaces:** four background levels in dark mode, `#08090a → #0f1011 →
  #141516 → #191a1b` (each about 2–3% lighter). Light mode uses `#fff → #f8f8f8
  → #f4f4f4 → #f0f0f0`. Panels are separated by lightness, not shadow.
- **Text:** four levels in dark mode: primary `#f7f8f8`, secondary `#d0d6e0`,
  tertiary `#8a8f98` and quaternary `#62666d`. We noted that the quaternary
  level is below 4.5:1 on its canvas.
- **Lines:** three border strengths, dark `#23252a / #34343a / #3e3e44` and
  light `#e9e8ea / #e4e2e4 / #dcdbdd`.
- **Accent:** one indigo accent (`#7170ff`) with a subtle tint for selection
  (`#18182f`).
- **Type:** Inter Variable, with Berkeley Mono for monospace. Sizes:
  micro 11–12, mini 12–13, small 13–14, regular 15–16, large 18 and titles
  20/24/36 px. Weights are 400 / 510 / 590 / 680, which are fractional
  variable-font weights.
- **Radius:** 4, 6, 8, 12, 16 and up.
- **Motion:** quick transition 100 ms, regular 250 ms, highlight fade-out
  150 ms with an instant fade-in, and a named set of cubic-bezier easings.
- **Stated intent:** the redesign aimed "to reduce visual noise, maintain
  visual alignment, and increase the hierarchy and density of navigation
  elements". Themes are generated from three inputs (base, accent, contrast)
  in LCH, and the team limited "how much chrome (blue in our case)" fed the
  calculation.
- **List anatomy (landing-page demo):** group headers with counts, then rows
  of ID, title, label and assignee. Properties appear as plain words.

**What we took and why**

- *Elevation by lightness steps instead of shadows.* A local tool with many
  side-by-side regions stays calm when panels differ by one lightness step.
  We use 4 steps.
- *A text hierarchy in levels.* We use 3 levels and dropped the fourth
  because it fails AA. Every readable text token is at least 4.5:1 on every
  surface it can sit on.
- *One accent, used sparingly.* In our system the accent marks place and
  focus, not actions.
- *Quick (100 ms) feedback with instant highlight-in and a short fade-out.*
  Row hover should never lag behind `j`/`k` movement.
- *Group headers with counts* in the ready-work view.

**Left out:** the indigo hue, Inter as a required font (we use a system stack
and Inter only if installed locally), the 680 bold weight, marketing gradients,
and the generated LCH theme engine (two hand-checked themes are enough here).
Keyboard model, command menu and empty states *(not measured)* are adopted as
general conventions and designed by us, not copied.

### B. PlanetScale

| URL | Consulted |
| --- | --- |
| https://planetscale.com | 2026-12-06 |
| https://planetscale.com/docs | 2026-12-06 |
| https://planetscale.com/blog and https://planetscale.com/blog/introducing-neki | 2026-12-06 |
| Site stylesheet `planetscale.com/assets/styles-*.css` | 2026-12-06 |

**Role:** monospace as a first-class voice, system fonts and plain lists.

Measured traits:

- **Fonts:** none are downloaded. Sans is `ui-sans-serif, system-ui, sans-serif`
  and mono is `ui-monospace, SFMono-Regular, SF Mono, Menlo, Consolas, Liberation
  Mono, monospace`.
- **Type:** text sizes 12 / 14 / 16 / 18 px with slight negative tracking on
  the larger steps (`-0.006em` at 14 and `-0.014em` at 18).
- **Neutrals:** pure greys with no tint, `#fafafa … #111` in about 13 steps.
  Light background `gray-50`, dark background `gray-900`. Borders are
  `gray-300` in light mode and `gray-700` in dark mode.
- **Radius:** almost square. The tokens are `0.125rem` and `0.25rem`, and
  `border-radius: 0` is the most common declaration.
- **Depth:** no decorative shadows. Shadows appear only as Tailwind ring and
  focus utilities.
- **Focus:** a dedicated `--color-focus` token.
- **Content patterns:** architecture diagrams drawn in box-drawing characters
  inside code blocks, and a blog index laid out as a plain list (title, tags,
  author, date, one-line summary) separated by rules, not cards. The docs open
  with an "agent instructions" block and CLI commands with `--format json`.
- **Stated intent:** "the tech speaks for itself".

**What we took and why**

- *System font stacks with zero network requests.* The app is local and must
  work offline. PlanetScale shows that a system stack can look deliberate.
- *Monospace for machine truth.* Task refs, paths, commands, argv and the
  prompt body use the mono stack. A person can compare them character by
  character with what the CLI prints.
- *Small radii (3–8 px) and hairline borders, no decorative shadows.*
- *Lists separated by rules, not cards.*
- *Box-drawing characters* inspired our ASCII wireframes and the TUI's frame
  characters.

**Left out:** the orange and other brand colours, the near-zero radius on
buttons (we keep 6 px so controls read as controls), and the marketing claims
and stat blocks.

### C. Resend

| URL | Consulted |
| --- | --- |
| https://resend.com | 2026-12-06 |
| https://resend.com/docs/introduction | 2026-12-06 |
| https://resend.com/blog and https://resend.com/blog/design-email-for-humans-and-agents | 2026-12-06 |
| Site stylesheets under `resend.com/_next/static/immutable/chunks/` | 2026-12-06 |

**Role:** a near-monochrome canvas, a 12-step neutral scale and a calm event
log with status.

Measured traits:

- **Canvas:** pure black `#000` in dark mode and `#fdfdfd` in light mode.
- **Greys:** a 12-step scale plus alpha variants (`gray-1 #141517`,
  `gray-2 #191b1e`, `gray-3 #212629`, `gray-6 #3b4345`, `gray-11 #a1a4a5`,
  `gray-12 #f0f0f0` in dark mode), in the style of Radix colours. A warm
  "sand" alpha scale sits beside it.
- **Type:** three families, sans for the UI, a display face for headings and
  a mono family. Sizes 16 and 18 px, line-height 1.5 on base.
- **Radius:** 2 / 4 / 6 / 8 / 12 px.
- **Dashboard role (from the site FAQ):** it "shows every email, log, and webhook
  event when you need to debug". It has delivery states such as delivered and
  bounced. Badge styling was *(not measured)*.
- **Stated intent:** "Keep each email to one brief goal." and "Accessible email is
  machine-readable email."

**What we took and why**

- *A near-monochrome chrome where colour is reserved for status.* The launch
  states and ready/blocked are the only things that should carry hue on a
  screen.
- *The primary action as an inverted neutral.* Light-on-dark buttons in dark
  mode, dark-on-light in light mode, rather than an accent-coloured button.
  This keeps the accent free for focus and current place.
- *A 12-step style scale with alpha steps.* It informed our 4 surfaces, 3
  borders and 3 text levels, cut down to what the screens use.
- *One goal per screen*, echoing their "one brief goal" rule, and
  machine-readable states. Every status is a word plus a glyph, not colour
  alone.

**Left out:** the pure-black canvas (we use `#0d0e10` so 1px borders and
elevation stay visible), the commercial display and mono fonts, and the serif
headline style, which belongs to a marketing voice.

### D. Design-intelligence input (ui-ux-pro-max, local data)

Our query "developer tool dashboard dark minimal keyboard" (density 8,
motion 2) suggested an app shell with a sidebar, a filterable list and a
detail panel, a Swiss/minimal style, 1px borders and semantic badges. We kept
the app-shell pattern. We **rejected** three of its suggestions:

- the Google Fonts CDN import (the app is offline and local);
- the green CTA accent (green means *ready* and *confirmed* here, and an
  action must not look like a status);
- the "KPI / status strip" section (counts without a decision; see
  direction C below).

## Conflicts resolved

| Trait | Linear | PlanetScale | Resend | Decision |
| --- | --- | --- | --- | --- |
| Canvas | `#08090a` | `#111` | `#000` | `#0d0e10`: dark enough to calm the screen, light enough that a 1px `#2c2e33` border and 4 elevation steps stay visible |
| Font | Inter (downloaded) | system stack | Inter + display + commercial mono (downloaded) | system stack (PlanetScale), because the app is offline |
| Accent use | one hue, used on chrome | brand colours | almost none | one teal hue for focus and current place only; the primary button is inverted neutral (Resend) |
| Radius | 4–16 | 0–4 | 2–12 | 3 / 6 / 8 / 12: controls must read as controls, panels stay crisp |
| Base text size | 13–15 px | 14 px | 16 px | 14 px UI and 13 px dense metadata and mono: an operator tool at a desk, zoom respected |

## Candidate directions

The three directions below use the same data: 14 saved prompts, of which
3 are ready, 2 blocked and 1 has stale task data, plus one launch with
"startup uncertain".

### Direction 1: Terminal ledger *(chosen)*

Dark-first graphite surfaces separated by lightness. The structure is a list
and its detail. Sans type carries the interface and mono carries machine
truth (refs, paths, argv, prompt). Hairline rules, no cards. Colour appears
only for status and the teal cursor accent.

```
┌ sidebar ─────┬ list ─────────────────────────────┬ detail ─────────────────┐
│ ▍Prompts  14 │ / search      [ready] [blocked] ✕ │ #12  Add greeting cmd   │
│  Ready     3 │ ● ready  #12  Add greeting cmd  P1│ gh:acme/app#12          │
│  Start now   │ ◆ block  #9   Document config  P2 │ ~/code/app  · claude    │
│  History     │ ○ unknwn #7   Retry sync       P3 │ ┌ prompt ─────────────┐ │
│  Settings    │ ◌ stale  #5   Cache flags      P2 │ │# T-1 - Add greeting │ │
│ project ▾    │                                   │ └─────────────────────┘ │
└──────────────┴───────────────────────────────────┴ [Review launch  L]  ────┘
```

- First read: the task title with its status word, then the ref and checkout.
- It matches how the operator already reads `list` and `next` in the CLI.
  Moving between CLI and web costs nothing.
- Trade-off: it is less inviting on first use, so the first-use empty state
  has to do the teaching.

### Direction 2: Paper docs

Light-first and reading-led, with a serif display title per prompt, wide
margins, and prompts shown as documents in a single column. Navigation is
by top tabs.

```
 Prompts   Ready   Start   History                         Settings
 ───────────────────────────────────────────────────────────────────
   Add a greeting command                                  ● Ready
   gh:acme/app#12 · P1 · ~/code/app
   ───────────────────────────────────────────────────────────────
   Document the config file                                ◆ Blocked
   ...
```

- Strength: prompt bodies read like documents, which helps the review step.
- Rejected: 4 to 5 rows per viewport instead of 15 to 20, no persistent detail,
  and a serif display voice that does not fit a terminal-centred tool. The
  operator would scroll and lose their place while comparing tasks.

### Direction 3: Console dashboard

A home screen with a KPI strip ("3 ready / 2 blocked / 1 stale / 1
uncertain") of tinted cards, then a card grid of prompts with coloured
borders.

```
 ┌ READY ─┐ ┌ BLOCKED ┐ ┌ STALE ─┐ ┌ UNCERTAIN ┐
 │   3    │ │    2    │ │   1    │ │     1     │
 └────────┘ └─────────┘ └────────┘ └───────────┘
 ┌ #12 ─────────┐ ┌ #9 ──────────┐ ┌ #7 ──────────┐
 │ Add greeting │ │ Document...  │ │ Retry sync   │
```

- Strength: counts are visible at a glance.
- Rejected: the tinted counters are the "colored counters without a decision"
  anti-pattern. The counts are already in the sidebar and in group headers.
  Cards make unlike facts look equal, and the uncertain launch, which is the
  one real exception, competes with routine counts instead of leading.

### Decision

**Terminal ledger.** It keeps the most rows and the detail in view at once.
Its monospace layer lets the operator verify the exact checkout and argv
before and after a launch, which is the product's core promise. It also maps
directly onto a TUI. Direction 2 lent its document reading for the prompt
editor pane (68–100ch measure). Direction 3 lent nothing beyond the counts
already in the sidebar and group headers.

## Not researched

- Logged-in product UIs of all three references: account required.
- Screen-reader behaviour of the references' command menus.
- User testing with real operators. The design is a proposal until the first
  screens are captured and walked by keyboard.
