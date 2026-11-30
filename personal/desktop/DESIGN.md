# PKC tray

**English** | [简体中文](DESIGN.zh-CN.md)

The tray opens on the current library's service and sync state. Search, Fold, and Settings are one action away. The tray has its own styles and uses the same local engine as the console. See [PRODUCT.md](PRODUCT.md) for the product context.

## Shell

The warm paper header carries the PKC mark, Library and Fold navigation, and search. The footer holds the last checked time or the result of an action, along with Settings and Quit. Failed commands stay in the footer until the Owner dismisses them or a later action reports a result. Long messages wrap and can be selected.

The native panel starts at 920 × 820 points. Library, Search, and Settings request their content height between 280 and 820 points. Fold requests the full available height, with the engine board scrolling inside the frame. On a smaller display the native panel fits within the visible area. The header, search, and footer stay pinned around the scrolling content. At 520px and below, search uses its own header line and the ledger and settings use one column.

| Token | Paper | Lightbox |
| --- | --- | --- |
| `--bg` | `#f1ebe2` | `#26211f` |
| `--surface` | `#fcf9f4` | `#211e1c` |
| `--field` | `#fffdf9` | `#2b2623` |
| `--ink` | `#28231e` | `#f0e7dd` |
| `--ink-2` | `#51463e` | `#d5c8ba` |
| `--muted` | `#6d5e53` | `#b8aa9c` |
| `--line` | `#ded3c6` | `#453a34` |
| `--line-strong` | `#b6a698` | `#75645a` |
| `--accent` | `#9c3527` | `#ffab92` |
| `--accent-soft` | `#f3e3da` | `#432b24` |

Alegreya sets the library title, section headings, and search answers. Alegreya Sans sets controls, labels, and ledger values. Chinese uses the platform's Chinese families in their respective serif and sans roles. The Latin fonts ship with the app. Body text is 16px, controls and supporting text are 14px, section headings are 21px, and the page heading is 34px at standard width. Readouts use tabular numerals. Rules separate sections and rows. Vermilion marks the selected destination, primary action, and focus. Text accompanies health marks. The panel follows system appearance and honors reduced motion.

## Library and search

The current library leads with its title, observed engine state, and console entry. Its six-row ledger holds Engine, Queue, Last compile, Sync, Key, and Skill. Success, pending jobs, failures, and held sync increments keep their separate meanings. An unknown count or readout is a single em dash. Source import and queue recovery sit beside the ledger, with the observed retry count and the next recorded retry time. Opening a second library shows its own observations and gives the Owner a way to make it current. The local service group names what is up, down, or unknown and holds the controls that act on the whole home. When Start or Stop disappears after the state changes, keyboard focus stays with the remaining service controls.

Search uses the tray field. ⌘K or Ctrl+K focuses it, and Enter submits immediately or opens the first available citation. Up and Down move from the field through the citation links. Escape clears a nonempty query and returns to the preceding pane. Escape with an empty query dismisses the panel. Search waits for a typing pause, defers while IME composition is active, and drops replies for a dismissed search, an earlier query, or a previous library. Sources keep their exact console destinations and inherit the tray locale and theme.

## Fold and settings

Fold opens in a sandboxed, cross-origin frame served by the selected library's engine. The frame stays mounted as the Owner switches between panes. It has no native permissions. Only the current frame at the expected engine origin may relay a search or dismiss shortcut to the tray. The engine owns review history, the six forms, annotations, and per-library Fold preferences. See [Fold design](../../docs/design/fold-attention.md).

Settings group controls for the library, desktop, retrieval, compilation, synchronization, and watched directories. A shortcut straight to Settings focuses its main region. Menus stay anchored when the panel scrolls, flip near an edge, and support arrow keys, Home and End, type-ahead, Enter, and Escape. Selectors and switches keep keyboard focus while their save is pending. Enter adds a watched path, and a refusal keeps the path available to retry. The credential readout shows what the running engine has verified. Editing uses a password field that clears on save, cancellation, or dismissal. Launch at login shows the operating system's decision and its refusal reason if present.

The keyboard search borrows the focus, Escape, and ordered navigation patterns in [affectUI Command Menu](https://www.affectui.com/components/command-menu?style=classic). Library recovery puts the status and its action in the same group, drawing on [affectUI Agent Inbox](https://www.affectui.com/components/agent-inbox?style=classic).
