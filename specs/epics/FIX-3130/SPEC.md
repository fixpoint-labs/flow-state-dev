# FIX-3130 · Hooks: one way to attach a block to a named point

**Spec** · [Decisions](DECISIONS.md)

## Five teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **ships a capability that must act after the answer** (memory) | Ships two halves; every app wires the second by hand | Ships one capability; `.with({ capture: false })` turns the half off |
| **installs a kit and wants a step when a task settles** | Edits the kit, or can't | Fills `<kit>.slots.hooks.taskSettled` |
| **maintains Workforce's conversation board** | It imports the error reporter and subscriptions and reports a failure in three places | It declares one point; its neighbours fill it |
| **writes a flow that cleans up when a block or a request ends** | One block per request observer, a function per block callback, a symbol-keyed function for request end | A list of blocks on a named hook |
| **runs the devteam EM** | A user's message never marks the turn, so it never hears a finished task in that turn | Marked, like every other door |

**Why now.** FIX-3025 is splitting Teammates into a package and FIX-3118 will lift the error
reporter into a kit. After hooks, each moves a fill; before, a copy.

## The goal, and how we'll know it's met

**Every lifecycle point in the framework takes a list of blocks through one mechanism, and the
jobs wired by hand today (memory capture, failure reporting, request end, marking a user turn)
are fills.**

| Is it the right goal? | |
|---|---|
| **The real need** | Behaviour at a point in a turn attaches only through an option threaded by hand; each new job adds one |
| **Smaller, and rejected** | "Ship `defineHook`." FIX-3133 alone meets it, and memory, the board and request end keep their hand wiring: two ways to attach, not one |
| **Bigger, and not this epic's** | Everything in the box's *not built* strip. Each consumes hooks later |
| **Not done if** | A deleted option still works · the board imports the reporter or subscriptions · an app wires capture beside the capability · the EM turn is unmarked · the attach count isn't taken · a closure finding is open |

```mermaid
flowchart LR
  A["three apps on one main commit"] --> L1["leg a · a turn, then ask what it said"]
  A --> L2["leg b · a task fails on a board"]
  A --> L3["leg c · a user's message to the devteam EM"]
  L1 -->|"recalled · memory is only listed in uses"| P["PASS · the goal is met"]
  L2 -->|"reported · the board imports neither"| P
  L3 -->|"hears the finished task in that turn"| P
  C["controls · capture off · the fill removed · today's main"] -.->|"must FAIL"| A
```

Each leg's control removes the fill, so a PASS means the hook carried the job.

| How we verify | |
|---|---|
| **Goal check** | The closure, [FIX-3136](https://linear.app/fixpoint-labs/issue/FIX-3136), on one `main` commit after every other child merges, real model, `fsdev run` against Teammates, the devteam and Kitchen Sink |
| **Signal** | a: the next turn recalls a fact from the last. b: the error reporter holds the failure; a source check finds no import of it, or of subscriptions, under `conversation-board/`. c: a task the EM filed finishes; the user's next message to the EM gets a reply that carries its ending |
| **Input** | A fact chosen at random per run; a task told to throw |
| **Anti-game** | Assert on what the next turn, the reporter and the EM's reply show, never on a fill's own output |
| **Control that must fail** | a: `mem.capability.with({ capture: false })`. b: the app removes the report fill. c and every leg: today's `main` |

The closure also counts the attach mechanisms before and after, against the inventory below.

## What's in the box

![In the box: defineHook and its registry; declaring with .hook() and ctx.hook(); three ways to fill, from block config, a capability preset and a kit slot; request, action and block points as hooks; answer, task-settled and user-turn points. Fence: a fill sees a value and never changes it. Composed in by the app: which fills it adds or removes. Replaced in one line: afterAnswer and beforeAnswer options, the session request-end function. Not built: stream observers, pipes, gates, generator-loop hooks, the request-end list as a hook](figures/end-state.svg)

One mechanism, three doors. The fence is ER-3: hooks are taps, so no two kits fight over a value.

**Docs:** one story, "attach a block at a named point: define it, declare it, fill it", carried
in FIX-3133's changeset for `/release-docs`. FIX-3134 adds the capability door and FIX-3135 the
kit door, each in its own changeset; each child updates the contributor docs it touches.

## The set · as of 2026-12-07

A dated snapshot; live state is Linear.

| Issue | What it delivers | Why the set needs it | Status |
|---|---|---|---|
| [FIX-3133](https://linear.app/fixpoint-labs/issue/FIX-3133) · hooks | `defineHook`, the registry, `.hook()`, `declares` and `ctx.hook()`, block-config fills; request, action and block points become hooks; engine seams and tool observers deleted | The mechanism; every other child fills it | Backlog |
| [FIX-3134](https://linear.app/fixpoint-labs/issue/FIX-3134) · capability fills | `hooks` in a capability preset; the answer points; memory as one capability in three apps; `afterAnswer` / `beforeAnswer` deleted | The second door, proved by memory | Backlog · blocked by 3133 |
| [FIX-3135](https://linear.app/fixpoint-labs/issue/FIX-3135) · kit fills | `<kit>.slots.hooks`; `taskSettled`, `userTurn`; request end as two fills; the board's copies and imports, `SESSION_REQUEST_END_HOOK` and the seed side table deleted | The third door, proved by the board and request end | Backlog · blocked by 3133 |
| [FIX-3136](https://linear.app/fixpoint-labs/issue/FIX-3136) · closure · **required** | Three legs, the attach count, every child's check, the seams | Proves the whole | Backlog · blocked by 3133–3135 |

Three children and a closure. Each child adds one door and proves it with the migration that
needs it, and makes the deletions that migration allows ([D1](DECISIONS.md#d1)). The collapse
trigger: if FIX-3134 or FIX-3135 finds no decision of its own, it folds into FIX-3133.

## How the issues flow into each other

```mermaid
flowchart LR
  F3025["FIX-3025 · Teammates split · related"] -.-> B
  F3118["FIX-3118 · Error Reporter kit · on hold"] -.-> C
  A["FIX-3133 · hooks"] -->|"the registry, the fill order, request finished"| B["FIX-3134 · capability fills"]
  A -->|"the registry, the fill order, request finished"| C["FIX-3135 · kit fills"]
  A --> Z["FIX-3136 · closure · required"]
  B --> Z
  C --> Z
```

An edge is what one issue hands the next; a dashed input is related, never parented. FIX-3133
goes first; FIX-3134 and FIX-3135 run in parallel; the closure waits on all three.

## What stays as it is

- **The request-end list**, framework-only; `request finished` is one entry on it ([D3](DECISIONS.md#d3)).
- **Capability fields, stream observers, harness feeds, collection callbacks**, and gating a capability by kind of turn.
- **`defineFlow` takes no `uses`**, and goal-seek's `afterDrain` stays until patterns go.

## What's already here, and the debt

The attach mechanisms the closure counts, as read on `main` at c66a33f0:

| Already here | What the set does with it |
|---|---|
| Request observers, one block each (`core/types/flow.ts`) | **Replaced** by request hooks (FIX-3133) |
| Action observers, one block each | **Replaced** by action hooks (FIX-3133) |
| Block `onCompleted` / `onErrored`, one function each; two users | **Replaced** by hooks that take blocks (FIX-3133) |
| Tool observers; no users outside core | **Deleted** (FIX-3133) |
| Engine intercept seams; set only by engine tests | **Deleted** (FIX-3133) |
| Workforce's `afterAnswer` / `beforeAnswer` | **Replaced** by the answer points (FIX-3134) |
| `SESSION_REQUEST_END_HOOK`, [FIX-2145](../../issues/FIX-2145/DECISIONS.md#decided-not-asked)'s enforced slot | **Superseded**: a kit fill reaches every worker flow, which keeps its guarantee (FIX-3135) |
| The routine-seed side table ([FIX-2624](../../issues/FIX-2624/DECISIONS.md)) | **Replaced** by a fill (FIX-3135) |
| The request-end list; capability fields; stream observers; harness feeds; collection callbacks | **Stay** |
| Kit slots ([FIX-2626](../../issues/FIX-2626/DECISIONS.md)) | **Extended**: one of the three doors |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `defineHook` and its registry | Kit slots; capability presets | Both fill at install; neither is a point a run passes. A fill reuses the slot's merge order (ER-2) |
| `.hook()` in a sequencer | `.tap()` / `.sideChain()` | Composed from them: a point runs its fills as a tap or a side chain, as its declaration says (ER-3) |
| `ctx.hook()` in a handler | Calling a block from a handler (BP-011) | The runtime runs the fills; the handler names a point, not a block |
| `hooks` in a capability preset | `tools`, `context` | Extends the preset; the same `.with()` opt-out |

| The debt | |
|---|---|
| **Removes** | Five mechanisms, two Workforce options, three report copies, two cross-area imports, a side table, the EM bug |
| **Adds** | One mechanism with three doors, and a glossary entry |
| **Leaves** | The word *hook* still names the internal request-end list's type and the kit's `onStarted`; both are framework-only and out of scope. The glossary entry exempts them |

**Net: down.** About twelve attach mechanisms become six plus hooks.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one mechanism, and the four
hand-wired jobs moved onto it. If wrong: a mechanism nobody's code uses yet.

**[The set's debt](#whats-already-here-and-the-debt), net down:** five mechanisms out, one in.
If wrong: hooks become a sixth thing beside the five.

1. **[D1](DECISIONS.md#d1) · Three children and a closure, one door each, proved by the
   migration that needs it.** If wrong: FIX-3133 is too big to review in one pass.
2. **[D2](DECISIONS.md#d2) · A capability's fill lands on the nearest block that declares the
   hook.** If wrong: a fill lands somewhere its author didn't look.
3. **[D3](DECISIONS.md#d3) · `request finished` runs once, after the final drain, and sees the
   spend.** If wrong: a cleanup that needed to run before the drain.

**Open: none.**

Epic · 3 children and a closure · Framework simplification & cleanup · Goal 4, keep the foundation honest
