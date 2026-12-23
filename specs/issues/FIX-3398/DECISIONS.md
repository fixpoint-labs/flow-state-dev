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

**What would change my mind:** FIX-3345 settles what a sidebar opens. Today it says a sidebar never
opens sheets, but does open a teammate's conversation. So a sidebar may get `openTeammate`, and
not the other two. Adding it then breaks no plugin.

<a name="d2"></a>
## D2 · Three named calls

| | |
|---|---|
| **Instead of** | One `open("?worker=…&task=…")` that takes the page's address |
| **Because** | The address is Teammates' own, and a public format could never change again. A sheet isn't in it, so one call would need a second form for sheets |
| **Locks in** | `openTeammate(workerId)`, `openTask({ sessionId, taskId })`, `openSheet(key, item?)`. None returns anything. The two new calls only open, from every screen; `openSheet` keeps closing an open sheet from a panel tab, as plugins have it today. `openTeammate` opens the teammate, not a particular conversation of theirs |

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
- **This is navigation only.** A plugin's page code already runs in the page, so the calls
  give it no new access.

## Considered and dropped

| Alternative | Why not |
|---|---|
| One `open({ kind, … })` | `openSheet` already ships, so there would be two ways to open a sheet. Either form grows by one for each new kind |
| A `TaskLink` and a `TeammateLink` component | A plugin's screen draws its own shapes: a desk, a card on a board. It needs the click, not the look |
| Tell plugins to change the address themselves | It works today by faking a Back step. It depends on a private format and can't open a sheet |
| Let sheets nest, so Back returns to the first | Sheets aren't in Back at all yet. FIX-3275 owns that |

## Settled

By the implementation, in the real host and Chromium. **CONFIRMED:** each call lands on what it
names, from a sheet, with the pages built before the plugin existed. Both controls fail as they
must. Panel tabs and reply buttons are covered by unit tests, not by the browser check.

## Analysis

2026-12-23 · watermark 2026-12-23, when the issue was filed · by a separate reader · **Right
approach, with changes.** It read the code and tests, and ran none of them.

- **Reuse** ([Adds](SPEC.md#whats-already-here-and-the-debt)): every item extends or reuses an
  existing piece; no second mechanism. *Nothing to fold.*
- **Prior art:** [Home Assistant](https://contributors.home-assistant.io/blog/2023/07/07/action-event-custom-cards)
  cards ask the host to open things. [Backstage](https://backstage.io/docs/plugins/composability/)
  plugins link by route reference, not by address, which is D2. *Nothing to fold.*
- **Other shapes:** one `open({ kind, … })` is the strongest, and loses. *Folded into Considered
  and dropped.*
- **What is new:** the Evidence Board plugin (FIX-3391) already uses `openTeammate`, as an optional
  prop. FIX-3345 already rules out sheets from a sidebar, which D1 had missed. *Folded into D1.*
- **Should it exist:** yes. "About 12 of 16" is an estimate, and `openTask` has no user yet.
  *Folded: the spec says it is an estimate.*
- **Ergonomics:** `openTask` closed an open task from a panel tab and only opened elsewhere.
  *Folded into D2: it only opens.*
- **Concerns:** none major. Nothing here is specific to one plugin.

## Notes for the implementer

- Provide the calls once, at the page's root. Handing them down as props touches a dozen files.
- Test all three calls from a reply button too, not only `openTeammate`.
- A task opened from a plugin's panel tab floats. Docking needs an anchor plugins don't get.
- `kit.mts` is held to a line limit. Export the new type on the existing line.

## How it got here

- **Draft** — came from checking what 16 plugins need before any was built. Seven other gaps were
  left out: each is bigger, already has an issue, or has a workaround a plugin can use today.
- **Built before review**, as Jake asked on 2026-12-22: build the spec and stack on it. A plugin
  that uses the calls checks for them first, so turning this down breaks none.
- **Analysis** — an independent reader changed `openTask` to only open, and corrected what D1
  promised about sidebars. The first analysis was the author's own and was replaced.

**Open: none.**
