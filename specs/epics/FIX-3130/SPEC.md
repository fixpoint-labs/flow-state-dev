# FIX-3130 · Hooks: one way to attach a block to a named point

**Spec** · [Decisions](DECISIONS.md)

## Five teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **ships a capability that must act after the answer** (memory) | Ships two halves; every app wires the second by hand | Ships one capability; `.with({ capture: false })` turns the half off |
| **installs a kit and wants a step when a task settles** | Edits the kit, or can't | Fills `<kit>.slots.hooks.taskSettled` |
| **maintains Workforce's conversation board** | It imports the error reporter and subscriptions and reports a failure in three places | It declares one point; its neighbours fill it. It imports no subscriptions, and the reporter only in its `onUndeliverable` in `conversation-board/delivery.ts` (paid by FIX-3143: the report is Workforce's fill of `orchestration.taskUndeliverable`, a point the conversation ledger carries, and the board imports no reporter) |
| **writes a flow that cleans up when a block or a request ends** | One block per request observer, a function per block callback | A list of blocks on a named hook |
| **runs the devteam EM** | A user's message never marks the turn, so it never hears a finished task in that turn | Marked, like every other door |

**Why now.** FIX-3025 is splitting Teammates into a package and FIX-3118 will lift the error
reporter into a kit. After hooks, each moves a fill; before, a copy.

## The goal, and how we'll know it's met

**Every lifecycle point in the framework takes a list of blocks through one mechanism, and the
jobs wired by hand today (memory capture, failure reporting, routine seeding, marking a user turn)
are fills.**

| Is it the right goal? | |
|---|---|
| **The real need** | Behaviour at a point in a turn attaches only through an option threaded by hand; each new job adds one |
| **Smaller, and rejected** | "Ship `defineHook`." FIX-3133 alone meets it, and memory, the board and the routine seed keep their hand wiring: two ways to attach, not one |
| **Bigger, and not this epic's** | Everything in the box's *not built* strip. Each consumes hooks later |
| **Not done if** | A deleted option still works · the board imports subscriptions, or the reporter anywhere but its `onUndeliverable` in `delivery.ts` · an app wires capture beside the capability · the EM turn is unmarked · the attach count isn't 14 before and 8 after · a closure finding is open |

```mermaid
flowchart LR
  A["three apps on one main commit"] --> L1["leg a · a turn, then ask what it said"]
  A --> L2["leg b · a task fails on a board"]
  A --> L3["leg c · a user's message to the devteam EM"]
  L1 -->|"recalled · memory is only listed in uses"| P["PASS · the goal is met"]
  L2 -->|"reported · no board import but onUndeliverable's"| P
  L3 -->|"links stamped · the owed ending taken in that request"| P
  C["controls · capture off · the fill removed · today's main"] -.->|"must FAIL"| A
```

Each leg's control removes the fill, so a PASS means the hook carried the job.

| How we verify | |
|---|---|
| **Goal check** | The closure, [FIX-3136](https://linear.app/fixpoint-labs/issue/FIX-3136), on one `main` commit after every other child merges, real model, `fsdev run` against Teammates, the devteam and Kitchen Sink |
| **Signal** | a: the next turn recalls a fact from the last. b: the error reporter holds the failure once, from each site that settles a notice; a source check finds no import of subscriptions under `conversation-board/`, and one of the reporter: the `onUndeliverable` in `delivery.ts` (paid by FIX-3143: the report is Workforce's fill of `orchestration.taskUndeliverable`, a point the conversation ledger carries, and the board imports no reporter). c: a user's line to the EM that links a pull request files a task whose row carries that link (`operator-links.ts:51`); a task the EM filed ends while its notice is owed, and the user's next line takes the ending inside its own request |
| **Input** | A fact chosen at random per run; a task told to throw; a pull-request link with a random number |
| **Anti-game** | Assert on what the next turn, the reporter, the filed row and the request's items show, never on a fill's own output |
| **Control that must fail** | a: `mem.capability.with({ capture: false })`. b and c: a load-time patch removes the report fill, or Workforce's user-turn fill. Every leg: today's `main` |

The closure also counts the attach mechanisms in the inventory below: **14 before, 8 after**,
seven out and hooks in. Any other after-count fails it.

## What's in the box

![In the box: defineHook and its registry; declaring with .hook() and ctx.hook(); three ways to fill, from block config, a capability preset and a kit slot; request, action and block points as hooks; answerStarted, answerCompleted and taskSettled. Fence: a fill sees a value and never changes it. Composed in by the app: which fills it adds and which kits it installs. Replaced in one line: afterAnswer and beforeAnswer options, the routine-seed side table. Not built: stream observers, pipes, gates, generator-loop hooks, the request-end list as a hook](figures/end-state.svg)

One mechanism, three doors. The fence is ER-3: hooks are taps, so no two kits fight over a value.

**Docs:** one story, "attach a block at a named point: define it, declare it, fill it", carried
in FIX-3133's changeset for `/release-docs`. FIX-3134 adds the capability door and FIX-3135 the
kit door, each in its own changeset; each child updates the contributor docs it touches.

## The set · as of 2026-12-07

A dated snapshot; live state is Linear.

| Issue | What it delivers | Why the set needs it | Status |
|---|---|---|---|
| [FIX-3133](https://linear.app/fixpoint-labs/issue/FIX-3133) · hooks | `defineHook`, checked in the build walk; `.hook()`, `declares` and `ctx.hook()`, which BP-011 names; block-config fills; the placement rule and order for all three ways in; request, action and block points become hooks, `requestFinished` on `onFinished`'s timing; engine seams and tool observers deleted | The mechanism; every other child fills it | Backlog |
| [FIX-3134](https://linear.app/fixpoint-labs/issue/FIX-3134) · capability fills | `hooks` in a capability preset, and the refusal of a runtime-selected preset whose `hooks` are on; `answerStarted` / `answerCompleted` defined in core, declared on `agent-run` and Kitchen Sink's sequencer; memory as one capability in three apps; the Claude Code-style lab's `titler()`; the history summary's error text; `afterAnswer` / `beforeAnswer` deleted | The second door, proved by memory | Backlog · blocked by 3133 |
| [FIX-3135](https://linear.app/fixpoint-labs/issue/FIX-3135) · kit fills | `<kit>.slots.hooks` for the request points and `taskSettled`, carried into every worker flow by `installation.session()`; the user-turn mark as a `requestStarted` fill and the routine seed as a `requestFinished` fill; the board's copies and imports and the seed side table deleted; spend stays a request-end verdict | The third door, proved by the board and the seed | Backlog · blocked by 3133 |
| [FIX-3136](https://linear.app/fixpoint-labs/issue/FIX-3136) · closure · **required** | Three legs, the attach count, every child's check, the seams | Proves the whole | Backlog · blocked by 3133–3135 |

Three children and a closure. Each child adds one door and proves it with the migration that
needs it, and makes the deletions that migration allows ([D1](DECISIONS.md#d1)). If FIX-3134 or
FIX-3135 finds no decision of its own, it folds into FIX-3133; if FIX-3133 is too big for one
review, it splits into the mechanism and the lifecycle points. Two pieces may ship early as quick fixes (D1).

## How the issues flow into each other

```mermaid
flowchart LR
  F3025["FIX-3025 · Teammates split · related"] -.-> B
  F3118["FIX-3118 · Error Reporter kit · on hold"] -.-> C
  A["FIX-3133 · hooks"] -->|"the registry, the placement rule, requestFinished"| B["FIX-3134 · capability fills"]
  A -->|"the registry, the placement rule, requestFinished"| C["FIX-3135 · kit fills"]
  A --> Z["FIX-3136 · closure · required"]
  B --> Z
  C --> Z
```

An edge is what one issue hands the next; a dashed input is related, never parented. FIX-3133
goes first; FIX-3134 and FIX-3135 run in parallel; the closure waits on all three.

## What stays as it is

- **The request-end list**, framework-only, and `SESSION_REQUEST_END_HOOK` for the spend verdict;
  `requestFinished` runs outside the list, where `onFinished` runs today ([D3](DECISIONS.md#d3)).
- **Capability fields, stream observers, harness feeds, collection callbacks**, and gating a capability by kind of turn.
- **`defineFlow` takes no `uses`**, and goal-seek's `afterDrain` stays until patterns go.

## What's already here, and the debt

The attach mechanisms the closure counts, as read on `main` at c66a33f0. Fourteen rows now; after
the set, eight: the seven that stay, and hooks.

| # | Already here | What the set does with it |
|---|---|---|
| 1 | Request observers, one block each (`core/types/flow.ts`) | **Replaced** by request hooks (FIX-3133) |
| 2 | Action observers, one block each | **Replaced** by action hooks (FIX-3133) |
| 3 | Block `onCompleted` / `onErrored`, one function each; two users | **Replaced** by hooks that take blocks (FIX-3133) |
| 4 | Tool observers; no users outside core | **Deleted** (FIX-3133) |
| 5 | Engine intercept seams; set only by engine tests | **Deleted** (FIX-3133) |
| 6 | Workforce's `afterAnswer` / `beforeAnswer` | **Replaced** by the answer points (FIX-3134) |
| 7 | The routine-seed side table ([FIX-2624](../../issues/FIX-2624/DECISIONS.md)) | **Replaced** by a `requestFinished` fill (FIX-3135) |
| 8 | `SESSION_REQUEST_END_HOOK`, [FIX-2145](../../issues/FIX-2145/DECISIONS.md#decided-not-asked)'s enforced slot | **Stays**, narrowed to the spend verdict: the seed leaves it ([D3](DECISIONS.md#d3)) |
| 9 | The request-end list | **Stays** |
| 10 | Capability fields | **Stays**; a preset gains `hooks` (FIX-3134) |
| 11 | Stream observers | **Stays** |
| 12 | Harness feeds | **Stays** |
| 13 | Collection callbacks | **Stays** |
| 14 | Kit slots ([FIX-2626](../../issues/FIX-2626/DECISIONS.md)) | **Extended**: one of the three doors |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `defineHook` and its registry | `walkBlockGraph` (`core/src/helpers/block-graph.ts:52`); the identity refusal (`capability/merge.ts:321`) | **Reuse**: resolution and refusal run in the build walk; no module-global registry (ER-1) |
| The fill resolver | Capabilities' ordered dedup (`merge.ts:120-184`); kit list-slot order (`core/src/kit/define-kit.ts:34-35`, :194) | **Reuse**: those orders are ER-2's order |
| `.hook()` in a sequencer | `.tap()`, `.sideChain()`, `.rescue` (`core/src/blocks/sequencer-methods.ts:290-354`) | **Composed**: a point runs its fills as a tap or a side chain, and its failure mode maps onto `.rescue` (ER-3) |
| `ctx.hook()` in a handler | The execution scope (`core/src/types/block.ts:711`); the request side-chain pool (`engine/src/execution/request-side-chain-pool.ts:244`) | **Composed**: fills run in the handler's scope; alongside fills join the pool and drain with the request. BP-011 names it as the sanctioned way a handler runs fills |
| Lifecycle points as hooks | `runObserver` (`engine/src/execution/runAction.ts:830`) | **Extended**: runs a list, not one block |
| `hooks` in a capability preset | The `tools` and `context` presets | **Extended**: the same `.with()` opt-out and dedup |
| `<kit>.slots.hooks` | `workforce.slots.uses` (`workforce/src/kit/workforce-kit.ts:191`, :236-243) | **Narrowed** to points no capability sits under; answer points go through `slots.uses` (ER-5) |
| `requestFinished` | The request-end list (`core/src/types/request-end.ts:160`) | **Not reused**: an entry holds the terminal status ([D3](DECISIONS.md#d3)) |

| The debt | |
|---|---|
| **Removes** | Seven mechanisms (rows 1–7; row 6 is Workforce's two options), two of the board's three report copies, the board's import of subscriptions and all but one of its imports of the reporter, the EM bug |
| **Adds** | One mechanism with three doors, and a glossary entry |
| **Leaves** | One report copy, for an ending no conversation hears (a filer gone while its board remains, a notice aged out): the board's `onUndeliverable` in `conversation-board/delivery.ts`, and with it the board's one import of the reporter (paid by FIX-3143: the report is Workforce's fill of `orchestration.taskUndeliverable`, a point the conversation ledger carries, and the board imports no reporter). The closure names it. Deleting a conversation deletes its board and the tasks on it, so a task that fails after the delete is not reported (owner decision, Dec 8, FIX-3145). The word *hook* still names the internal request-end list's type and the kit's `onStarted`; both are framework-only and out of scope. The glossary entry exempts them |

**Net: down.** Fourteen attach mechanisms become eight: seven out, hooks in.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one mechanism, and the four
hand-wired jobs moved onto it. If wrong: a mechanism nobody's code uses yet.

**[The set's debt](#whats-already-here-and-the-debt), net down:** fourteen attach mechanisms
become eight, seven out and hooks in. If wrong: hooks sit beside the seven they replace.

**Not put to you.** D1 to D4 are engineering calls the epic's EM made inside your direction; each
card records what lost: [D1](DECISIONS.md#d1) the division · [D2](DECISIONS.md#d2) a capability
fills only a block that lists it, your rule · [D3](DECISIONS.md#d3) `requestFinished` keeps
`onFinished`'s timing · [D4](DECISIONS.md#d4) past-tense point names.

**Analysis:** right approach, with changes, from an independent run
([Decisions → Analysis](DECISIONS.md#analysis)). It reversed D2 and rewrote D3.

**Open: none.**

Epic · 3 children and a closure · Framework simplification & cleanup · Goal 4, keep the foundation honest
