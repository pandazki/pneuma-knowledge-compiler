# apps/web · Design system

**English** | [简体中文](DESIGN.zh-CN.md)

The design authority for `apps/web`; the `§` references in source comments (`DESIGN.md §2.4`, `hard rule 4`, …) point here. Two files carry the same rules in executable form — `src/styles/tokens.css` (every colour) and `src/index.css` (prose, scroll regions, native-control resets) — and the hidden `#/components` route shows every primitive in every state. This page says what those decisions mean and which of them are load-bearing.

---

## 1. The world: a galley proof

An editor's desk with a galley on it. Paper, ink, hairlines, footnotes. The product's central promise — every claim returns to an exact source span — is a *footnote* in that world: a superscript number in the body, a provenance column in the margin. Three type roles carry the three layers of the product: sans for the editorial shell, serif for reading surfaces, mono for machine text. Structure comes from hairlines and whitespace rather than cards.

The vocabulary that recurs in code and copy: **footnote** (a citation marker), **marginalia** (flags and provenance beside the body), **§ numbering** (chapters and sections), **ruler lines / hairlines** (structure and diagrams), **status stamp** (read-only, synthetic), **galley** (the compiled view of a source next to its original).

Why the metaphor holds:

1. **Narrative isomorphism.** Citation is a footnote, provenance is checking against the proof, a version is an edition, the citation gate is the proof-reader's red pencil. Every mechanism has a native expression; nothing decorative has to be invented.
2. **Texture through typography.** Editorial quality is built from type, spacing, hairlines and measure — which is inherently low-saturation and calm.
3. **Two real surfaces.** Light is ink on paper; dark is film on a lightbox. Two independently tuned surfaces, not one inverted.
4. **Anti-card.** Hairline sections, margins and numbered chapters replace card containers.

---

## 2. Design tokens (single source of truth)

Every colour lives in `src/styles/tokens.css` as CSS custom properties, mapped to Tailwind v4 utilities through `@theme inline` in `src/index.css`. **Components carry zero hex and zero `rgb()`/`hsl()` literals**; the only exceptions are tokens.css itself and `color-mix()` derivations from variables already defined there.

`lib/cn.ts` extends tailwind-merge with these token names — grouped colours with colours, sizes with sizes, radii with radii. Without that registration tailwind-merge reads `text-accent-ink` as a font size and drops it on merge, which is how the primary button once lost its colour.

### 2.1 Colour · light "Paper"

See `src/styles/tokens.css` for current values and semantic token names.

Derived shades come from `color-mix` over the existing variables, never from a new hex: `--accent-soft` (accent 10% on bg, selected ground), `--accent-tint` (accent 10% on *transparent*, the focus ground — an overlay, so it lays over whatever ground the focused control already has), `--accent-line` (accent 35%, selected border), `--hover` (ink 4%, as an overlay so it works over any ground), `--active` (ink 7%), and `--ok-soft` / `--warn-soft` / `--danger-soft` (10%).

### 2.2 Colour · dark "Lightbox"

Not an inversion: the ground is warmer, the ink slightly desaturated, and the hairlines still read as a layer.

The dark palette uses the same semantic tokens; current values live in `src/styles/tokens.css`.

The dark derivations sit a few points higher than their light counterparts (12% for the soft grounds, ink 5%/9% for hover/active) because the same ratio reads weaker over a dark ground.

Contrast (WCAG 2.2 AA): body and control text ≥ 4.5:1, large text and icons ≥ 3:1, the focus mark against its ground ≥ 3:1. Both accents were chosen at body-text contrast, so the hairline clears it with room: 5.4–6.7:1 on Paper and 5.2–7.6:1 on Lightbox, over bg / surface / raised, tinted or not. On an accent ground (the primary button, a checked box or switch) the mark is drawn in `--accent-ink` instead — 6.45:1 on Paper, 7.57:1 on Lightbox.

### 2.3 Type

| token | stack | use |
|---|---|---|
| `--font-sans` | `system-ui, -apple-system, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif` | the editorial shell: navigation, buttons, forms |
| `--font-serif` | `"LXGW WenKai Screen"` (bundled, OFL), `"Songti SC"`, `"Noto Serif SC"`, `"Source Han Serif SC"`, Georgia, `"Times New Roman"`, serif | reading surfaces: canonical bodies, answers, source verbatim text, page titles |
| `--font-mono` | `ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace` | machine text: ids, paths, git refs, lineage, block numbers, token counts |

The webfont is imported unicode-range-split in `index.css`, so the browser downloads only the glyphs in use and falls back to the system Song/serif face until it lands.

Scale (px): `12 / 13 / 14 / 16 / 20 / 24 / 30 / 38`. **12px is the floor for visible Chinese text**, reserved for footnotes and auxiliary metadata. Line heights are bound per size in the `@theme` block: 1.5 for UI sizes, 1.75 at 16 (body), 1.25 from 20 up (headings). Reading measure `--measure: 68ch`; content column `--content-max: 1080px`. Weights 400 / 500 / 650 — hierarchy is not built out of 700+.

Two things this rules out: long runs of uppercase + letter-spacing standing in for professionalism, and mono on Chinese body text, buttons or dropdowns (mono belongs to content that is genuinely monospaced-semantic).

### 2.4 The reading layer (`.prose`)

Every serif reading surface — answers, claim bodies, source verbatim text, quoted spans, suggestion card bodies — goes through `.prose` / `.prose-lede` in `index.css`. The rules follow [kami](https://github.com/tw93/kami)'s print typography discipline; most of them are the kind you only learn by getting them wrong once:

- On-screen CJK line height 1.65 (body) / 1.7 (lede), with density-compensating `letter-spacing` 0.015em / 0.03em. That is the breathing room a Kai face needs at screen sizes, not decorative tracking.
- `strong` is pinned to 500. LXGW WenKai ships one weight, and browsers asked for 700 synthesise a smeared fake bold.
- Inline `code` resets `letter-spacing` to 0 — the CJK compensation would loosen a mono run.
- Heading proximity: space above ≥ 2× space below. Headings take `text-wrap: balance`, body text `pretty`.
- Native list markers, inked accent. Quotes are a 2px accent left rule + ink-2. `pre` is padded and frameless. Tables are frameless with hairline rows, ink-2 headers and tabular-nums. Links are accent with no underline, deepening toward ink on hover.
- Diagram labels and metric numbers use serif + tabular-nums, not mono.

`.prose` is a component-layer class, so callers override size and colour with utilities (`text-14`, `text-ink-2`). A reading surface should not re-spell `font-serif leading-[1.65] tracking-[0.015em]` inline.

### 2.5 Space, shape, motion — and scrolling

- **Spacing**: 4px baseline — `4 / 8 / 12 / 16 / 24 / 32 / 48 / 64`.
- **Radius**: `--r-1` 2px (small controls), `--r-2` 4px (inputs, buttons), `--r-3` 8px (overlays). Near-square is the editorial signal; pill and bubble radii are not part of the system.
- **Overlays**: `--shadow-overlay` lifts a panel, and `--scrim` dims the page in both themes. Content areas separate with hairlines.
- **Motion**: `--dur-1` 120ms / `--dur-2` 200ms, `ease-out`; fade or a 2–4px shift, nothing else. Under `prefers-reduced-motion: reduce` every animation and transition is zeroed in the base layer.
- **z axis**: `--z-nav` 40 / `--z-overlay` 50 / `--z-toast` 60.
- **The scroll charter**: a view pins its control region (page header, query bar, lane switch) and hands each content region to `ScrollRegion`, so scrolling one pane never drags the page and an anchor jump lands inside the pane it belongs to. Overflow is stated rather than decorated: an edge that hides content fades through a `mask` (alpha, so it holds over any ground and in both themes, and needs no new token), and the scrollbar gutter is reserved once the region overflows and then stays — nobody should have to hover to learn that a region scrolls. The edge arithmetic is the import-free `lib/scrollRegion.ts`; the CSS is `.scroll-region`; `AppShell`'s `VIEWPORT_PANE_VIEWS` bounds the content column to the viewport at ≥lg for the views built this way.

---

## 3. Information architecture

Hash routing is the deep-link contract (`lib/hash.ts`): every view name plus selection encoding. Navigation is a book's table of contents — a contents rail on desktop, a Drawer on mobile. The § numbers, order and grouping live in `components/TocNav.tsx` (`TOC`), the words in `i18n/nav.ts`: numbering is structure, labels are copy. The current chapter uses `--accent-soft` behind the row and accent ink on its § number. The chapters scroll independently of Identity. Opening the mobile contents with the keyboard focuses the current chapter when present. Closing it returns focus to the Contents button.

| Chapter | § | View (route) | What it is for |
|---|---|---|---|
| Read & ask | 01–04 | `overview` / `library` / `recall` / `ask` | Open the library, read a page, ask a question, or return to a briefing |
| Sources & compilation | 05–08 | `sources` / `ingest` / `process` / `history` | Read or add sources, follow a job, and inspect the edition it produced |
| Review & evolution | 09–12 | `consultations` / `review` / `lens` / `evolve` | Read the evidence behind an answer, review findings and decide on changes |
| Tools & settings | 13–15 | `live_context` / `engine_console` / `profile` | Work with live context, configure the engine and edit the owner profile |

`#/components` is a hidden route (the primitive gallery) and stays out of the contents.

The top bar runs across every view: wordmark, the mobile contents button, and on the right the StewardEntry, the UserPicker (tenant), the SnapshotPicker (live HEAD / frozen answerable snapshots / canonical commits, browse-only), LocaleToggle and ThemeToggle. The **Steward is not a chapter** and is not in the contents: it is who you talk to ABOUT this library, from wherever you are standing, so it stands with the global controls — left of which library is on the bench — and takes its visibility from the same `VIEW_LENSES.steward` declaration the rail would have read. Voice is entered from inside the Steward, with no duplicate phone in the global bar. The call surface owns its controls and never shows the text harness's status; tray/deep links may still open `#/steward?call=1` without starting a call. While a snapshot is pinned, the content column opens with a snapshot banner and every mutating control is disabled (§4.3). Below 640px, the masthead puts the wordmark, Contents and Steward on the first row, with library, snapshot and preferences on the second. Sticky page controls use `--masthead-height` for their offset. The first keyboard stop is a localized link-sized skip control to the main content.

**The home face** is discovered through one optional endpoint. `lib/store.ts` probes `GET /home/status` once at boot (`lib/home.ts` parses it, `lib/useHome.ts` re-probes every 30s while the tab is visible); a 404 — every project deployment — is remembered, never re-asked, and the console renders byte for byte as it does without it. When a personal-edition engine answers (docs/design/single-machine-edition.md §4.12, §10), the tenant picker becomes a switcher over the machine's libraries by NAME (`components/LibraryPicker.tsx` — switching is a navigation to that library's own engine port, carrying the hash route across, since each engine serves this same console), the console's active tenant follows the library that engine serves rather than any persisted id, and the contents rail gains un-numbered device and reflection entries after the library chapters: an owner-only home with collection configuration and read-only health (Docker, the four services, each library's engine, queue, key, skill freshness and five-step cold start). The machine is not a chapter of the library, which is why that entry carries no § number.

**The model lanes are a bench, and a key opens it.** In the personal edition the library holds no model — every judgement is the agent's — so Recall, Ask and Live Context are quality-testing tools over the API's model lanes rather than the way anybody retrieves anything day to day; retrieval for daily use is an agent session, which is the `steward` view. Those lanes need an API key, and `lib/modelLanes.ts` is the one declaration of both halves: the three views, and the single condition that closes them (a home answered, and its current library reports `key: false`). The gate is the ROUTER's (`App.tsx`), so a deep link lands on the notice by the same road a click on the rail does and the three view files never learn the concept exists; the notice itself (`views/_shared/ModelLaneNotice.tsx`) keeps the page's own title and says three things — what this page is, why it cannot run (with `pkchome credentials set OPENROUTER_API_KEY`), and where retrieval went, offering the Steward only to a lens that may see it. The contents rail keeps all three entries and MARKS them with a small `key` badge: a credential must not edit the table of contents. Without a home — every project deployment — nothing is locked and every page renders byte for byte as it did before this existed.

The library home opens on the active library and the next task. An owner can return to a recent edition, read a newly added source or resume working with the Steward. Empty libraries lead into source intake. Frozen versions offer reading and omit live activity. The optional layer guide explains how a source becomes searchable and how its claims connect back to the original.

---

## 4. Component system

Layers: `src/ui/` (primitives) → `src/components/` (composed, product-wide) → `src/views/` (pages). Headless behaviour comes from **Radix UI**, one library only. Styling is Tailwind utilities over tokens (`bg-surface`, `text-ink-2`, `border-line`, `rounded-2`, `text-14`, `max-w-measure`, `max-w-content`), never a one-off CSS file.

### 4.1 Primitives (`src/ui/`)

Every primitive is controlled, keyboard reachable, focus-visible through the global standard (**a pencil mark inside the box**: a 1px `--accent` hairline over a faint `--accent-tint` ground, on the element's own edge for ordinary controls and one pixel further in for text-entry surfaces, which carry `.field-surface` so the frame shows the mark and the input inside it shows none — stated once in `index.css`, already in effect, don't hand-roll one; nothing may reach outside the border box. The one deliberate exception is a Tabs content panel, which is focusable only so the keyboard can reach what it holds), labelled (`aria-label` / description), carries the disabled / error / loading / empty states that apply to it, works in both themes and at 320px, and looks the same across the three engines. No native control appearance leaks through; `index.css` strips it globally (§6 rule 2).

Contracts worth stating beyond what the types say:

- **Button** — `variant`: `primary` (accent ground) / `default` (ink outline) / `ghost` / `danger`; `size`: `sm` (h-7, 13px) / `md` (h-9, 14px); `loading` moves the spinner into the button, sets `aria-busy` and blocks re-submission.
- **IconButton** — square, lucide glyph, `aria-label` is a **required** prop (TS-enforced).
- **TextField / SearchField / TextArea / NumberField / FilePicker** — the reset is total: no native outline, no yellow autofill, no number spinner, no resize handle, no file-selector button. Clear buttons, ± steppers and drop zones are drawn; the native input survives visually-hidden for accessibility and file selection. `TextArea` grows via `autoRows`, not a native resize handle.
- **Select / Combobox / Menu / Tabs / SegmentedControl / Dialog / Drawer / Popover / Tooltip / Switch / Checkbox / RadioGroup / Slider** — Radix underneath, drawn on top. `Combobox` (Popover + filter input) is what UserPicker and SnapshotPicker share, and its `footer(query, close)` is where an action like "create a profile named …" goes. `SegmentedControl` uses a radio group for immediate, exclusive settings. `Tabs` links its triggers to actual panels and wraps at narrow widths. The dialog body scrolls between a persistent heading and footer. `Tooltip` is desktop hover + focus and single-line only; rich content belongs in `Footnote` or `Popover`.
- **Spinner / Skeleton / SkeletonText** — loading has one shape: skeletons in content positions, spinners only inside buttons.
- **EmptyState / ErrorState** — the product's only empty and error implementations. Empty copy names the next action; error carries the `ApiError` detail (in mono) and a retry.
- **Callout** — `tone`: notice (accent) / info (ink-3) / warn / danger; `variant`: `block` or `inline` (the full-width notice under the top bar). A 2px semantic left rule over a neutral ground.
- **Footnote** — the signature component. A superscript accent `[n]` in the body; hover or focus opens the citation card; a click jumps to the source span (usually through `focusSource(sourceId, { start, end })`).
- **Mono / Kbd / Badge / Stamp** — machine text with automatic tabular-nums (never for Chinese body text, buttons or dropdowns); key caps; neutral labels in four tones; and the status stamp (a -2deg outlined seal) reserved for read-only / synthetic / a real status.
- **SectionRule / DefinitionList** — `§01 ── title ────────` section breaks, used instead of cards, and term/definition rows separated by hairlines.
- **ScrollRegion** — the single carrier of the scroll charter (§2.5). **The caller owns the height** (`flex-1 min-h-0` inside a pinned pane, `max-h-…` in flow); with no height bound the region never overflows and degrades to ordinary page flow, so a narrow screen reuses the same markup. The component only measures itself and writes the edge state out as `data-fade` (none/top/bottom/both) and `data-overflowing`; the fade and the rail live in CSS.

### 4.2 Composed (`src/components/`)

`AppShell` (top bar + contents rail at 232px + content column at `max-w-content` + notice bar + offline bar + the snapshot banner), `TocNav`, `StewardEntry`, `UserPicker`, `SnapshotPicker`, `ThemeToggle`, `LocaleToggle`, `PageHeader` (serif page title at 24 + one ink-2 line + actions), `PaginationBar`, `ActivityHeatmap`.

The ones carrying a design decision:

- **SourceSpanSheet** — A citation opens a drawer with the source title and the addressed blocks in reading order. The reader can reveal neighbouring passages, read the full source, or request the exact locator. Closing the drawer returns focus to the citation.
- **Collection records** — the personal edition's optional source context, shared by the full source detail and SourceSpanSheet through `views/sources/SourceCollectionProvenance.tsx`. Device names and project directories remain visible; details expand to device/project IDs, Git remotes and first/last record times. These are observations of a session on devices, kept separate from original metadata and numbered evidence blocks. Missing records do not imply local collection. Both kinds of pinned snapshot hide this current context; collection settings also remain read-only when a frozen base has no canonical commit.
- **CitationList** — a footnote register: one hairline above the block and none between rows; `[n]` in mono ink-3 because accent belongs to the in-body `Footnote` marker; 12px ink-2 titles, 12px ink-3 spans and ids, line height tightened to 1.45. The recession is visual only — a row still hovers and clicks back to the source span, and hover brings its title back to ink.
- **ClaimRow** — serif body + `Footnote` sequence + mono anchor; flags (disputed / open_question) as marginalia in a right rail at ≥md, dropping below the body on narrow screens.
- **GateLedger** — the five drop counters (`unparsed / repeat / uncited / low_confidence / capped`) as a ledger page; only real states take colour (uncited danger, the rest warn, zero ink-3). What the gate ate appears *only* as a count: the gate's seriousness is expressed by the absence.
- **`views/library/NeighborhoodCard`** — outbound and inbound columns where every row is the other document's title plus **the claim sentence that made the edge**. An edge's information *is* that sentence, so anywhere an edge shows, the sentence comes with it. Structure is never drawn with a graph-rendering library (rule 11).

### 4.3 States (uniform across views)

| state | how |
|---|---|
| loading, content position | `Skeleton` / `SkeletonText` — never a per-view invention |
| loading, an action | `Button loading` |
| empty | `EmptyState`, copy naming the next action |
| error | `ErrorState` with the `ApiError` detail and `onRetry` |
| offline / reconnecting | `Callout variant="inline"` under the top bar (AppShell already handles `usersError`); a WS view also shows connecting/open/closed as words plus a single dot in its header — not a bank of coloured lamps |
| read-only snapshot | AppShell's snapshot banner + every mutation control `disabled` (`currentSnapshot != null`) |

Status in general is words plus an ink step, not a traffic light; an unknown machine status renders as its raw name rather than as a blank. The typography of reading surfaces is §2.4. `#/components` is the state matrix in visual form.

### 4.4 Copy and i18n

Dictionaries live in `src/i18n/`, one namespace file per view, declared through `defineMessages()` so zh/en key parity is a **compile-time** fact: a key present in one language and missing in the other fails `tsc -b`. `tests/i18n.test.mjs` is the second net and also catches keys duplicated across bundles. No user-facing literal is written in `src/`.

- **New copy goes into the namespace file it belongs to**, keyed with that namespace (`library.claim.empty`). Shared words — retry, close, previous, flag, gate, pagination, footnote — are already in `i18n/common.ts`.
- **Server-side closed vocabularies** (intake archetype, context focus, suggestion kind, source kind) live in `i18n/enums.ts` keyed by the stable `key` the API returns, and are read through **`useTOr()` with the server's label as fallback** — so when the server gains a value the UI degrades to that English label instead of a blank.
- **Data is not translated**: canonical text, source content, personal names, server-supplied rationale / detail / error messages.
- **Pure-function modules must not import i18n at runtime** — `lib/evolve.ts`, `lib/citations.ts`, `views/*/…Presentation.ts`, the ones the tests esbuild into a `data:` URL on their own. Return a message key for the view to translate, or take a translate function as an argument.
- Primitive default copy already comes from the dictionary (`ErrorState.title`, `Select.placeholder`, `Combobox.filterPlaceholder`/`emptyText`, `SearchField.clearLabel`, `PaginationBar.noun` are optional; omitted, they fall back to `common.*`).

`locale` sits in the store beside `theme` (`s.locale` / `setLocale` / `toggleLocale`), and `LocaleToggle` sits next to `ThemeToggle` in the top bar — switching is immediate, with no reload. Resolution order: an explicit localStorage choice → `navigator.language` (`zh*` → zh) → **en**. `fmtTime` / `fmtDate` in `lib/format.ts` follow the locale through `Intl`, so call sites don't handle it.

---

## 5. View interactions

[README.md](README.md#what-is-available) describes the available views. Routes and lens visibility are declared in `src/lib/lenses.ts` and `src/components/TocNav.tsx`; keep inventories there rather than copying them into this design authority.

- Reading preserves the selected document or source, claim anchor and exact citation span. Returning from a source keeps the question and completed result. Archived content is excluded by default and labelled when admitted; see [archive design](../../docs/design/archive.md).
- Imports and engine changes separate editing, preview and confirmation. An Owner statement records the Owner's submitted words. A snapshot disables mutations, including personal collection settings when the frozen base has no canonical commit.
- Long-running work shows its reported state, progress and retry options. Live stage timings and completed timings use the same presentation. Missing observations remain unknown; they never imply a successful action.
- Structure Lens presents library-wide readings; Review groups repair findings by page. Both display service results instead of recomputing them in the console; see [structure lens design](../../docs/design/structure-lens.md).
- Steward belongs to the Owner. Voice requires an explicit start gesture; opening its view starts no call. See [voice design](../../docs/design/voice-call.md). Engine configuration follows [Engine Console design](../../docs/design/engine-console.md).

---

## 6. Hard rules

1. Colour lives only in `tokens.css`; components carry zero hex and zero `rgb()`/`hsl()` literals (`color-mix` derivation excepted).
2. Zero native control appearance in product pages: select, number spinner, range, checkbox, radio, file, datalist, date picker all go through primitives; a visually-hidden native input remains only as the accessibility and file-selection backing.
3. Visible Chinese text ≥ 12px; mono never on Chinese body text, buttons or dropdowns.
4. One accent per product (the blue pencil). Modules are not assigned their own colours, and semantic colour is only for real states.
5. No card stacks, no KPI number walls, no gradients, neon, glassmorphism or saturated blue-purple.
6. Dark is not an inversion: the two themes are tuned independently, dark keeps its ink steps, and pure black grounds are out.
7. Wide screens don't stretch forever: the content column is bounded; a genuinely wide view (a table, a long ledger) scrolls horizontally on its own.
8. No horizontal overflow at 320px, and every interaction is reachable there.
9. Under `prefers-reduced-motion` all motion is zero.
10. WCAG 2.2 AA: contrast, visible focus, full keyboard reachability.
11. Express knowledge relationships typographically (tables, ledgers, hairline bars). The Engine Console pipeline uses a flow diagram for configuration stages.
12. All interface copy is open-source-safe, domain-agnostic and synthetic — no real customer, company or internal content.
