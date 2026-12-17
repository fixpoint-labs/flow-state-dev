# FIX-3319 · Plugins add right-panel tabs

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes a plugin** | Can add a sidebar, a section of the default sidebar, section items and sheets, all on the left or over the conversation. Nothing goes in the right panel | Can also add a tab to the right panel (`panelTabs`), beside *Tasks*, *Pull requests* and *Routines*. The tab is drawn with the open teammate and can open the plugin's sheets |
| **uses the decision log** | Finds *Decisions* as a section of the left sidebar, under Team, with two items that open its sheets | Finds *Decisions* as a tab on the right panel's rail, next to the teammate they're talking to. The tab lists the log and opens the full *Decision Log* sheet. The left sidebar is back to Team and Experts ([D3](DECISIONS.md#d3)) |
| **comes back to a teammate** | Sees the panel tab they left that teammate on | The same, including a plugin's tab |
| **has no plugin that adds a tab** | Sees *Tasks*, *Pull requests* and *Routines* | The same. Nothing changes |

## The goal, and how we'll know it's met

**A plugin adds a tab to every teammate's right panel through the `teammates` kit's
`panelTabs` slot. The tab shows on the panel's rail after the built-in tabs, gets the open
teammate, can open the plugin's sheets, and is remembered like a built-in tab. The decision-log
example uses it in place of its left-sidebar section.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake, on the Plugin Builder thread: "The decisions log … I want to move it from the left bar to the right sidebar now that we can put things there. It gets its own tab over there." FIX-3272 left the right panel's tabs as a slot for FIX-3278 |
| **Smaller, and rejected** | "Move the decision log into a plugin sidebar on the left rail." That needs no new slot, but it is not where Jake asked for it, and the log would sit away from the conversation it records |
| **Bigger, and not this issue's** | A tab for only some worker types, a count on a plugin tab, plugin pages, content tabs and composer chips. These stay in FIX-3278 |
| **Not done if** | A plugin can't add a right-panel tab without Teammates' code · the tab doesn't know which teammate is open · a plugin tab is forgotten after a reload · the decision log still shows a section on the left |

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
| **Goal check** | `goals/app-kit/a-plugin-section-in-teammates/`, with a new fixture tab · model n/a · run by the implementer at completion · verdict in the build PR |
| **Signal** | `a:panel-tab` the plugin's tab is a button on the right rail after *Routines*, with its title as its name · `a:panel-body` clicking it shows the fill's body, which prints the open teammate's id; opening another teammate prints that one's · `a:panel-sheet` the body's button opens the plugin's sheet · `a:panel-kept` after a reload the same teammate opens on the plugin's tab |
| **Input** | The goal's existing lab, with one more fixture fill. Any title or key must pass |
| **Anti-game** | Reads the drawn page only, never `localStorage` or the fills view |
| **Control that must fail** | The stack before this change: fails `a:panel-tab` (no such tab) |

## What changes

```
                     content                          right panel           rail
┌──────────────────────────────────────────┬────────────────────────┬────┐
│                                          │ Decisions              │ ☑  │  Tasks
│   conversation                           │  3 proposed · 12 open  │ ⑂  │  Pull requests
│                                          │  DEC-014 …             │ ↻  │  Routines
│                                          │  [ Open decision log ] │ D  │  ← a plugin's tab
└──────────────────────────────────────────┴────────────────────────┴────┘
```

A plugin's tab sits on the panel's rail after the built-in tabs, its icon the first letter of
its title, as a plugin sidebar's is on the left rail.

- **The `teammates` kit** gains `panelTabs`, keyed, each fill `{ title, order?, entry }`, like
  `sections`. Plugin tabs go lowest `order` first, unordered ones last in install order, all
  after the built-in tabs ([D1](DECISIONS.md#d1)).
- **A tab's fill** is drawn with `{ workerId, sessionId, openSheet }`: the open teammate, its
  conversation, and a call that opens a sheet of the `sheets` slot by key ([D2](DECISIONS.md#d2)).
- **The panel** draws a plugin tab like a built-in one: a rail button with a hover card (title,
  *A plugin's tab*), a header with its name, the open tab remembered per teammate. A plugin tab
  has no count. One keyed like a built-in tab is not drawn, and is reported once on the console.
- **The decision-log example** moves to one `panelTabs` fill, *Decisions*, and drops its
  section and section items; its two sheets stay ([D3](DECISIONS.md#d3)). Its wording catches
  up with the renames ("Experts", "section").
- **Plugin Builder's `plugin-kit` skill** lists the new slot.

**Docs:** none in this PR. The changeset says a plugin can add a right-panel tab.

## What stays as it is

- The three built-in tabs, what each lists, and when each shows.
- The fold: clicking the open tab folds the panel, and any tab opens it.
- How a plugin fills any other slot.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `TeammatePanel`'s rail of `PANEL_TABS` (`tasks`, `pull-requests`, `routines`), each with a name, hint, icon and count | **Extends.** A plugin tab joins the same rail and header, with a name and no count |
| `usePanelTab`: the open tab per teammate, kept in `teammates.panelTab` | **Widens.** It keeps a plugin tab's key too. Kept values stay valid |
| `useUiSlot` / `UiFill`: read a slot's fills, draw each in its own error boundary with `props` | **Builds on.** The panel draws each fill with `UiFill` |
| `SidebarSections`: orders fills by `order` and warns about a reserved key | **Reuses** the same ordering. The rule is the same, so it is shared, not copied |
| The `sheets` slot and `SheetPopup` | **Builds on.** `openSheet` opens the same popup a section item does |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The `panelTabs` slot | Reusing `sections` with a "draw on the right" flag | A part of the left sidebar and a tab of the right panel are two places. One slot each, as in FIX-3272 D2 |
| `openSheet` on a tab's fill | The sidebar item's `opens` field | An item opens one sheet; a tab's body has several things to open. One prop, the same popup |

| The debt | |
|---|---|
| **Removes** | The decision-log example's section, its two items, and their stale words |
| **Adds** | A fill prop contract (`workerId`, `sessionId`, `openSheet`) that a plugin will rely on |
| **Leaves** | Per-worker-type tabs and counts, for FIX-3278 when a plugin needs them |

**Net: small add.** One slot and one prop contract. The example loses a section.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a plugin can add a tab to
every teammate's right panel, and the decision log lives there. If wrong: a plugin that wants
a tab for only its own worker type shows on every teammate until FIX-3278 adds a filter.

**[The debt](#whats-already-here-and-the-debt), net a small add:** one slot and one fill prop
contract. If wrong: `openSheet` is a prop we'd have to keep.

1. **[D1](DECISIONS.md#d1) · One `panelTabs` slot, drawn for every teammate, after the
   built-in tabs.** If wrong: a coder-only tab shows on everyone.
2. **[D2](DECISIONS.md#d2) · A tab gets the open teammate and `openSheet`.** If wrong: one
   prop more than a plugin needs.
3. **[D3](DECISIONS.md#d3) · The decision log moves to the panel completely; its sheets
   stay.** If wrong: someone who liked it under Team clicks once more.

**Open: none.** Number 1 is the one to weigh.

Feature · `teammates` · small · epic [FIX-3271](https://linear.app/fixpoint-labs/issue/FIX-3271) · split from [FIX-3278](https://linear.app/fixpoint-labs/issue/FIX-3278)
