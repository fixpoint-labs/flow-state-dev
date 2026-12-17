# FIX-3319 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart LR
  I["FIX-3319 · plugin tabs in the right panel"] --> D1["D1 · one panelTabs slot · every teammate, or one worker"]
  I --> D2["D2 · a tab gets the teammate, openSheet and SheetItem"]
  I --> D3["D3 · the decision log moves to the panel, as a list"]
  I --> D4["D4 · the task card's open-beside-the-panel, made general"]
  D1 -.->|"the code reviewer's tab would show on everyone"| X1["every teammate only"]
  D1 -.->|"one slot, two places"| X2["sections with a right-side flag"]
  D2 -.->|"a tab can't tell whose panel it is in"| X3["no props"]
  D3 -.->|"the same log in two places"| X4["keep the left section too"]
  D4 -.->|"ring, docking and close copied per plugin"| X5["each plugin draws its own card"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · One `panelTabs` slot: every teammate's panel, or one worker's

| | |
|---|---|
| **Instead of** | Every teammate's panel only, with a filter left to FIX-3278; or `sections` with a flag that draws it on the right |
| **Because** | A plugin asks for a one-teammate tab now: the code-reviewer example (PR #6581) shows *Reviews* on Review Manager only, and adds its own `panelTabs` to do it. One worker's id is a single value, which a slot fill already carries, so the filter costs one optional field. Taking it here makes this the one `panelTabs` contract, and #6581 builds on it. A tab and a left-sidebar section are two places, so two slots, as FIX-3272 D2 decided for sidebars and sections |
| **Locks in** | `panelTabs`, keyed, `{ title, order?, worker?, entry }`. With `worker`, a worker's id, the tab shows on that teammate's panel only; without, on every teammate's. Plugin tabs come after *Tasks*, *Pull requests* and *Routines*, by `order`, then install order. A key that is a built-in tab's is not drawn. The icon is the title's first letter. A plugin tab always shows on the panels it is for, so the rail shows there even when one built-in tab would show alone. A list of worker types, an `icon` and a count are later fields, FIX-3278's |

![D1: chosen, every teammate's panel or one worker's; instead of, every teammate's with a filter later. Decided by a plugin for one teammate](figures/d1-one-worker.svg)

It comes down to a tab for one teammate: without `worker`, the code reviewer's tab shows on everyone.

<a name="d2"></a>
## D2 · A tab's fill gets the open teammate, `openSheet` and `SheetItem`

| | |
|---|---|
| **Instead of** | Drawing the fill with no props, as a sidebar section is |
| **Because** | The panel is always a teammate's, so a tab can narrow to that teammate (its tasks, its decisions) only if it is told which one. The decision log's tab opens its full ledger, which is a sheet, and a section item's `opens` field only fits one button per item |
| **Locks in** | Props `{ workerId: string; sessionId: string; openSheet: (key: string, item?: string) => void; SheetItem }`, exported from the kit as `TeammatesPanelTabProps`, beside `TeammatesSheetProps` (`{ item?: string }`). `openSheet` opens the same popup a section item opens, told `item` when given; a key no sheet has shows the popup's existing *No sheet* message. `SheetItem` is [D4](#d4)'s card. Both types live in `src/components/fill-props.ts`, since the kit file is capped at 50 lines |

![D2: chosen, the teammate, openSheet and SheetItem; instead of, no props. Decided by a tab knowing whose panel it is in](figures/d2-tab-props.svg)

It comes down to a tab for this teammate: with no props, every teammate's tab looks the same.

<a name="d3"></a>
## D3 · The decision log moves to the panel, as a list of decisions

| | |
|---|---|
| **Instead of** | Keeping the *Decisions* section on the left and adding a tab beside it |
| **Instead of** (the tab) | A summary of counts and the latest decisions, with buttons to the two sheets |
| **Because** | Jake asked to move it, not copy it, and then for the tab to list each decision as Tasks lists tasks, a click opening it beside the panel. The same counts in two places is two things to keep true. The ledger sheet stays for search, filters and the composer, which the tab is too narrow for. A *Proposed Decisions* sheet would repeat the tab's Proposed section |
| **Locks in** | The example fills `panelTabs` → `decisions` and `sheets` → `decision-log/ledger` and `decision-log/decision`, and no longer fills `sections` or `sectionItems`; `decision-log/proposed` goes. The tab lists decisions by status, *Proposed* and *Accepted* open and *Superseded* and *Rejected* closed, each section with its count, each decision a `SheetItem` on `decision-log/decision`. The Decision sheet shows that decision's card, with the ledger's actions; a decision that's gone says so |

![D3: chosen, every decision listed by status; instead of, counts and the latest with two buttons. Decided by what Jake asked for](figures/d3-decision-list.svg)

It comes down to what Jake asked for: a summary leaves each decision a sheet away.

<a name="d4"></a>
## D4 · Opening a thing beside the panel is Teammates' card, not each plugin's

| | |
|---|---|
| **Instead of** | Handing a tab only `openSheet` and letting each plugin draw its own card |
| **Because** | Jake: "If we haven't made that something that we can easily tie into (exposing the task click to open sheet as a general feature) then its worth doing that now." The task card's behaviour is more than a click: the open ring, the sheet docking beside the card while it is drawn, and the second click that closes it. Copied per plugin, those drift from Tasks |
| **Locks in** | `PanelCard`, the frame the task card and `SheetItem` share (button, `aria-current`, ring, an anchor). `SheetItem({ sheet, item, label?, children })`, handed to a tab as a prop, since a plugin's bundle can't import Teammates' components. `SheetAnchor` and `useSheetAnchored(sheet, item)`, keyed by sheet and item, dock the sheet as `TaskAnchor` docks a task. The popup's sheet kind gains `item`, and clicking the open thing again closes it |

![D4: chosen, Teammates draws the card as SheetItem; instead of, each plugin draws its own. Decided by behaving as a task card does](figures/d4-sheet-item.svg)

It comes down to behaving as a task card does: per-plugin cards copy the ring and docking, and drift.

## Decided, not asked

- The hover card's line for a plugin tab is *A plugin's tab*: the slot has no `hint` field, and one isn't added for one line.
- `usePanelTab` keeps any key. A kept key whose tab is gone shows the first visible tab and stays kept, as a hidden built-in tab does today. Until the fills view answers, a kept plugin key is held, not swapped for *Tasks* and back, so a reload doesn't flash.
- `PanelTab` stays the built-in union. The panel's list of visible tabs is strings, and an `isBuiltIn` guard keeps every built-in `Record<PanelTab, …>` (names, hints, icons, counts) exhaustive.
- A plugin tab's body is mounted only while it is the open tab, as the built-in bodies are.
- Reading a slot's plugin fills (order, then drop and report a reserved key) is one helper, `usePluginFills` in `lib/plugin-fills.ts`, used by the left rail's sidebars and the panel's tabs.

## Notes from review

- **Cursor and the architect pass (round 1):** the reserved-key filter and ordering are now one shared helper, not a copy; `TeammatesTabProps` is not the precedent (it was retired), so the new type is `TeammatesPanelTabProps`; *Open: none* no longer fights "weigh number 1"; the rail showing with a plugin tab is said in D1; mount policy, the reload flash and the `PanelTab` type are in *Decided, not asked*.
- **The architect, on PR #6581:** folded as D1's `worker` field. #6581 drops its own `panelTabs` and `TeammatePanel` changes and builds on this; its `label` field isn't taken, since the rail's hover card shows the title.
- **Greptile, the control fails before Chromium:** the control patches only `TeammatePanel` over this change's host and fixture, so it reaches the browser and fails on `a:panel-tab`.
- **Greptile, narrow windows:** at a phone's width the right panel is the narrow-window drawer's to compose (FIX-3272's left-over, with #6554), for Tasks as for a plugin's tab. Not this issue's.
- **Greptile, figures:** each sign-off decision has its trade-off figure, and the tree its sentence.
