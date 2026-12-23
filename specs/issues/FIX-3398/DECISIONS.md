# FIX-3398 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart LR
  I["FIX-3398 · a plugin's screen opens what it shows"] --> D1["D1 · sheets, panel tabs, reply buttons"]
  I --> D2["D2 · three named calls"]
  D1 -.->|"settles FIX-3345 by accident"| X1["every screen, sidebars too"]
  D2 -.->|"makes the address format public"| X2["one call with an address"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Sheets, panel tabs and reply buttons get the calls

| | |
|---|---|
| **Instead of** | Every plugin screen, sidebars and conversation cards included |
| **Because** | These three are already told what they show. What a sidebar may open is being decided in [FIX-3345](https://linear.app/fixpoint-labs/issue/FIX-3345), and [FIX-3333 D3](../FIX-3333/DECISIONS.md#d3) gave cards only their data on purpose |
| **Locks in** | `TeammatesLinks` on `TeammatesSheetProps`, `TeammatesPanelTabProps` and `TeammatesReplyButtonProps` |

![D1: chosen, the screens Teammates already tells something; instead of, every plugin screen. Decided by what is already decided. Price: a sidebar list opens only the sheet it names](figures/d1-screens.svg)

It comes down to FIX-3345: giving a sidebar these calls now would answer it by accident.

**What would change my mind:** you settle FIX-3345 so that a sidebar opens teammates and tasks.
Then it gets the same three calls, and no plugin breaks.

<a name="d2"></a>
## D2 · Three named calls

| | |
|---|---|
| **Instead of** | One `open("?worker=…&task=…")` that takes the page's address |
| **Because** | The address is Teammates' own, and a public format could never change again. A sheet isn't in it, so one call would need a second form for sheets |
| **Locks in** | `openTeammate(workerId)`, `openTask({ sessionId, taskId })`, `openSheet(key, item?)`. None returns anything |

![D2: chosen, three named calls; instead of, one call that takes an address. Decided by what plugins depend on. Price: a new kind of thing needs a new call](figures/d2-calls.svg)

It comes down to what plugins depend on: names, or the format of an address.

## Decided, not asked

- **Opening a teammate closes the sheet.** It covers the conversation you asked for. On a narrow
  window the panel folds too, for the same reason.
- **A teammate who isn't on the team opens nothing.** Plugin records outlive teammates. Without
  this, the page would select a teammate it can't draw.
- **A task needs both ids.** A task belongs to the conversation that filed it. A plugin already
  reads both from the `workforce-roster` `inbox` view.
- **A task that is gone says so.** Its popup says *Not started yet.* today, which nobody could
  reach from Teammates' own lists. A plugin's records can outlive a task, so now they could.
- **A panel tab's `openSheet` and `openTask` close what is already open**, as Teammates' own
  cards do. From a sheet or a reply they only open.
- **This is navigation only.** A plugin's page code already runs in the page, so the calls
  give it no new access.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A `TaskLink` and a `TeammateLink` component | A plugin's screen draws its own shapes: a desk, a card on a board. It needs the click, not the look |
| Tell plugins to change the address themselves | It works today by faking a Back step. It depends on a private format and can't open a sheet |
| Let sheets nest, so Back returns to the first | Sheets aren't in Back at all yet. FIX-3275 owns that |

## Settled

By the implementation, in the real host and Chromium. **CONFIRMED:** each call lands on what it
names, from a sheet, with the pages built before the plugin existed. Both controls fail as they
must. Panel tabs and reply buttons are covered by unit tests, not by the browser check.

## Analysis

2026-12-23 · by the author, not a separate reader · **Right approach.**

- **Is it general?** Yes. No call names a plugin, and about 12 of the 16 can use it.
- **Should it exist?** The nearest workaround fakes a Back step into a private address, and can't
  open a sheet.
- **What is new since:** building it showed the *Not started yet.* popup above. *Folded.*

## Notes for the implementer

- Provide the calls once, at the page's root. Handing them down as props touches a dozen files.
- `kit.mts` is held to a line limit. Export the new type on the existing line.

## How it got here

- **Draft** — came from checking what 16 plugins need before any was built. Seven other gaps were
  left out: each is bigger, already has an issue, or has a workaround a plugin can use today.
- **Built before review**, as Jake asked on 2026-12-22: build the spec and stack on it. A plugin
  that uses the calls checks for them first, so turning this down breaks none.

**Open: none.**
