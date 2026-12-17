# FIX-3319 · Plugins add right-panel tabs

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes a plugin** | Can add a sidebar, a section of the default sidebar, section items and sheets, all on the left or over the conversation. Nothing goes in the right panel | Can also add a tab to the right panel (`panelTabs`), beside *Tasks*, *Pull requests* and *Routines*, on every teammate's panel or one worker's ([D1](DECISIONS.md#d1)). The tab is drawn with the open teammate, and lists its things as the cards a task gets: a click opens that thing's sheet beside the panel ([D4](DECISIONS.md#d4)) |
| **uses the decision log** | Finds *Decisions* as a section of the left sidebar, under Team, with two items that open its sheets | Finds *Decisions* as a tab on the right panel's rail, next to the teammate they're talking to. The tab lists every decision by status, as Tasks lists tasks; a click opens that decision in a sheet beside the panel, and *Open decision log* opens the whole ledger. The left sidebar is back to Team and Experts ([D3](DECISIONS.md#d3)) |
| **comes back to a teammate** | Sees the panel tab they left that teammate on | The same, including a plugin's tab |
| **has no plugin that adds a tab** | Sees *Tasks*, *Pull requests* and *Routines* | The same. Nothing changes |

## The goal, and how we'll know it's met

**A plugin adds a tab to every teammate's right panel, or one worker's, through the `teammates`
kit's `panelTabs` slot. The tab shows on the panel's rail after the built-in tabs, gets the open
teammate, lists its things as task-like cards that open each in a sheet beside the panel, and is
remembered like a built-in tab. The decision-log example uses it in place of its left-sidebar
section.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake, on the Plugin Builder thread: "The decisions log … I want to move it from the left bar to the right sidebar now that we can put things there. It gets its own tab over there." Then: "show each decision in a list in the sidebar, and you can click on it to open up a sidebar item sheet … exposing the task click to open sheet as a general feature." FIX-3272 left the right panel's tabs as a slot for FIX-3278 |
| **Smaller, and rejected** | "Move the decision log into a plugin sidebar on the left rail." That needs no new slot, but it is not where Jake asked for it, and the log would sit away from the conversation it records |
| **Bigger, and not this issue's** | A tab for a list of worker types, a count on a plugin tab, plugin pages, content tabs and composer chips. These stay in FIX-3278 |
| **Not done if** | A plugin can't add a right-panel tab without Teammates' code · the tab doesn't know which teammate is open · a plugin tab is forgotten after a reload · a plugin has to draw its own task-like card to open a thing beside the panel · the decision log still shows a section on the left |

```mermaid
flowchart LR
  I["Teammates' host · no model · a plugin that fills panelTabs"] --> A["open a teammate · click the plugin's tab · reload"]
  A --> R["what headless Chromium draws in the right panel and its rail"]
  R -->|"tab on the rail after Routines · body names the open teammate · still open after reload"| P["PASS"]
  C["control · the stack before this change"] -.-> A
  R -.->|"under the control"| F["must FAIL · no plugin tab on the rail"]
```

The check reads only what the browser draws. The dashed path is the code before this change,
which has no `panelTabs` slot, so it must fail.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-section-in-teammates/`, with a new fixture tab · model n/a · run by the implementer at completion · verdict in the build PR. The card itself is checked in the example's App test: Teammates' real panel, the built decision-log tab, a decision opened, marked, and closed by a second click |
| **Signal** | `a:panel-tab` the plugin's tab is a button on the right rail after *Routines*, with its title as its name · `a:panel-body` clicking it shows the fill's body, which prints the open teammate's id; opening another teammate prints that one's · `a:panel-sheet` the body's button opens the plugin's sheet · `a:panel-kept` after a reload the same teammate opens on the plugin's tab |
| **Input** | The goal's existing lab, with one more fixture fill. Any title or key must pass |
| **Anti-game** | Reads the drawn page only, never `localStorage` or the fills view |
| **Control that must fail** | The stack before this change: fails `a:panel-tab` (no such tab) |

## What changes

```
                     content                          right panel           rail
┌──────────────────────────────────────────┬────────────────────────┬────┐
│                                          │ Decisions              │ ☑  │  Tasks
│   conversation       ┌───────────────┐   │ [ Open decision log ]  │ ⑂  │  Pull requests
│                      │ DEC-014 sheet │◀──│ ▾ Proposed  2          │ ↻  │  Routines
│                      │  (docked)     │   │  ┃DEC-014 Use SQLite ┃ │ D  │  ← a plugin's tab
│                      └───────────────┘   │   DEC-015 …            │    │
│                                          │ ▾ Accepted  9          │    │
│                                          │ ▸ Rejected  1          │    │
└──────────────────────────────────────────┴────────────────────────┴────┘
```

A plugin's tab sits on the panel's rail after the built-in tabs, its icon the first letter of
its title, as a plugin sidebar's is on the left rail.

- **The `teammates` kit** gains `panelTabs`, keyed, each fill `{ title, order?, worker?, entry }`.
  With `worker`, a worker's id, the tab shows on that teammate's panel only. Plugin tabs go
  lowest `order` first, unordered ones last in install order, all after the built-in tabs
  ([D1](DECISIONS.md#d1)). This is the one `panelTabs` contract: the code-reviewer plugin's PR
  (#6581) builds on it rather than adding its own.
- **A tab's fill** is drawn with `{ workerId, sessionId, openSheet, SheetItem }`: the open
  teammate, its conversation, `openSheet(key, item?)`, and the card below ([D2](DECISIONS.md#d2)).
- **`SheetItem`** is the task card's behaviour, made general: `<SheetItem sheet item label>`
  draws the card a task gets, and a click opens that sheet on that item, docked beside the panel
  while the card is drawn, ringed as the open one; a second click closes it. The sheet's fill
  gets `{ item }`. The Tasks tab's card and `SheetItem` share one frame, `PanelCard`
  ([D4](DECISIONS.md#d4)).
- **The panel** draws a plugin tab like a built-in one: a rail button with a hover card (title,
  *A plugin's tab*), a header with its name, the open tab remembered per teammate. A plugin tab
  has no count. With one, the rail shows even where a single built-in tab would show alone. One keyed like a built-in tab is not drawn, and is reported once on the console.
- **The decision-log example** moves to one `panelTabs` fill, *Decisions*, and drops its
  section and section items. The tab lists decisions by status (*Proposed* and *Accepted*
  open, *Superseded* and *Rejected* closed), each a `SheetItem` that opens a new *Decision*
  sheet; *Open decision log* opens the ledger sheet. The *Proposed Decisions* sheet goes: the
  tab's Proposed section is that queue now ([D3](DECISIONS.md#d3)). The ledger's card is shared
  with the Decision sheet. Its wording catches up with the renames ("Experts", "section").
- **Plugin Builder's `plugin-kit` skill** lists the new slot, `SheetItem` and a sheet's `item`.

**Docs:** none in this PR. The changeset says a plugin can add a right-panel tab.

## What stays as it is

- The three built-in tabs, what each lists, and when each shows. A task card looks and behaves
  as it does; it is drawn by the shared frame.
- The fold: clicking the open tab folds the panel, and any tab opens it.
- How a plugin fills any other slot.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `TeammatePanel`'s rail of `PANEL_TABS` (`tasks`, `pull-requests`, `routines`), each with a name, hint, icon and count | **Extends.** A plugin tab joins the same rail and header, with a name and no count |
| `usePanelTab`: the open tab per teammate, kept in `teammates.panelTab` | **Widens.** It keeps a plugin tab's key too. Kept values stay valid |
| `useUiSlot` / `UiFill`: read a slot's fills, draw each in its own error boundary with `props` | **Builds on.** The panel draws each fill with `UiFill` |
| `SidebarSections`' `usePluginSidebars`: reads the `sidebars` slot, drops and reports a fill keyed as the default sidebar, orders the rest | **Extracts** it to `lib/plugin-fills.ts` (`usePluginFills`, `inOrder`), which the sidebars and the panel's tabs both call: the panel is its second caller |
| PR #6581 (code reviewer, open): its own `panelTabs` with `worker` and a `TeammatePanel` plugin-tab path | **Takes its `worker` field** into this contract; #6581 drops its slot and panel changes and builds on this one |
| The `sheets` slot and `SheetPopup` | **Builds on.** `openSheet` opens the same popup a section item does, now with an optional `item` |
| The task card in the Tasks tab, with its open ring and `TaskAnchor` docking | **Generalizes.** Its frame becomes `PanelCard`, used by the task card and `SheetItem`; `SheetAnchor` docks a sheet as `TaskAnchor` docks a task |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The `panelTabs` slot | Reusing `sections` with a "draw on the right" flag | A part of the left sidebar and a tab of the right panel are two places. One slot each, as in FIX-3272 D2 |
| `openSheet` on a tab's fill | The sidebar item's `opens` field | An item opens one sheet; a tab's body has several things to open. One prop, the same popup |
| `SheetItem` and `PanelCard` | Each plugin drawing its own card and calling `openSheet` | The ring, the docking and the second-click close would be copied per plugin and drift from Tasks. One card, shared with Tasks |
| A sheet's `item` | One sheet key per thing (`decision-log/DEC-014`) | Sheets are declared up front; things come and go. One sheet, told which thing |

| The debt | |
|---|---|
| **Removes** | The decision-log example's section, its two items, its *Proposed Decisions* sheet, and their stale words |
| **Adds** | A fill prop contract (`workerId`, `sessionId`, `openSheet`, `SheetItem`; a sheet's `item`) that a plugin will rely on |
| **Leaves** | Per-worker-type tabs and counts, for FIX-3278 when a plugin needs them |

**Net: small add.** One slot, one prop contract, and the task card's frame made shared. The
example loses a section, two items and a sheet, and gains one sheet.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a plugin can add a tab to
every teammate's right panel, or one worker's, and the decision log lives there as a list. If
wrong: a plugin that wants a tab for a kind of worker, not one, waits for FIX-3278.

**[The debt](#whats-already-here-and-the-debt), net a small add:** one slot and one fill prop
contract. If wrong: `openSheet` and `SheetItem` are props we'd have to keep.

1. **[D1](DECISIONS.md#d1) · One `panelTabs` slot, on every teammate's panel or one
   worker's, after the built-in tabs.** If wrong: `worker` is a field we keep with one user.
2. **[D2](DECISIONS.md#d2) · A tab gets the open teammate, `openSheet` and `SheetItem`.** If
   wrong: a prop more than a plugin needs.
3. **[D3](DECISIONS.md#d3) · The decision log moves to the panel, as a list of decisions;
   the ledger sheet stays, a Decision sheet is added, the Proposed sheet goes.** If wrong:
   someone who triaged in the Proposed sheet does it from the tab's Proposed section.
4. **[D4](DECISIONS.md#d4) · Opening a thing beside the panel is Teammates' card, not each
   plugin's.** If wrong: a plugin that wants a different card draws its own and calls
   `openSheet`.

**Open: none.**

Feature · `teammates` · small · epic [FIX-3271](https://linear.app/fixpoint-labs/issue/FIX-3271) · split from [FIX-3278](https://linear.app/fixpoint-labs/issue/FIX-3278)
