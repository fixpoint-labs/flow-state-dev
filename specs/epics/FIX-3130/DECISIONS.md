# FIX-3130 · Decisions

[Spec](SPEC.md) · **Decisions**

The calls above any single child: what was chosen, what lost, and what each locks in for the
three children and the closure. The direction is the owner's, settled on 2026-12-07 and listed
under *Decided in review*. D1 to D4 are engineering calls the epic's EM made inside it; none goes
to the owner.

## The tree

```mermaid
flowchart TD
  E["FIX-3130"] --> D1["D1 · three children and a closure, one door each"]
  D1 -.->|"rejected"| X1["six issues, one per step of the sketch"]
  E --> D2["D2 · a capability fills only a block whose own uses lists it"]
  D2 -.->|"rejected"| X2["the nearest declaring block at or above it"]
  E --> D3["D3 · requestFinished runs where onFinished runs today"]
  D3 -.->|"rejected"| X3["an entry on the request-end list"]
  E --> D4["D4 · points are past-tense events"]
```

<a name="d1"></a>
## D1 · Three children and a closure: one door each, proved by the migration that needs it

| | |
|---|---|
| **Instead of** | Six issues, one per step of the design sketch's order · or one issue for the lot |
| **Because** | A door with no user is speculative. Each child adds one way to fill and moves the job that needs it: block config takes the lifecycle points, a capability takes memory, a kit takes the board, the user turn and the routine seed, because only the kit reaches every worker flow ([FIX-2145](../../issues/FIX-2145/DECISIONS.md#decided-not-asked)'s guarantee). The sketch's stream-observer and coordinator steps are out of scope; its handler step is folded into FIX-3133, which the task-settled point needs |
| **Locks in** | FIX-3133 is the largest child and may ship as stacked PRs. Two triggers: a child whose spec finds no decision of its own folds into FIX-3133; FIX-3133 splits into the mechanism and the lifecycle points if its spec finds they don't fit one review. Two pieces need no hooks and may ship early as quick fixes, the implementer's call: deleting tool observers and the engine seams (FIX-3133), and the devteam EM's one-line `.tap(markUserTurnStep)` (FIX-3135; cf. `agent-worker-flow.ts:1475`) |

**What would change my mind:** FIX-3133's spec finding the mechanism can't land without one of
the migrations. Then that migration moves into it.

![D1: three children and a closure, one door each, chosen, beside six issues, one per step of the sketch. Decides it: a door is proved by the job that needs it. Price: FIX-3133 is large. Flips if the mechanism cannot land without a migration](figures/d1-division.svg)

It comes down to proof: each door ships with the job that needs it, or it waits.

<a name="d2"></a>
## D2 · A capability fills only a block whose own `uses` lists it and that declares the point

| | |
|---|---|
| **Instead of** | The nearest block, at or above the consuming one, that declares the point |
| **Because** | It is the owner's rule, and the premise for loosening it was false. Apps list memory once, in Workforce's `agent.uses` (`labs/teammates/host.mts:123`); `agentWorkerFlow` places it on the generator (`agent-worker-flow.ts:1147`) and builds `agent-run` itself (:1351), so the framework can list it on both. Nearest-ancestor would let a capability on a generator nested in a pattern silently fill an outer point |
| **Locks in** | Any other placement is refused at build, naming the capability and the point. `agentWorkerFlow` passes `agent-run` every capability it puts on the generator that carries fills: the app's `agent.uses` and the history summary's. One capability reaching one declaration twice fills it once |

**What it costs.** The capability resolves on two blocks. Resources install once:
`mergeDeclaredResources` (`core/src/blocks/internal/build-block.ts:61`) skips the same
`defineResource()` reference, although `flattenCapabilities` (`capability/merge.ts:120`) dedups
only within one block's list. Memory adds no block-own state. The real cost: a sequencer refuses
a capability's context and tools (`merge.ts:561-630`). The existing `.with()` handles it, so no new
public API: `agent-run` takes `cap.with({ <each preset carrying context, tools or history>: false })`.
`.with()` keeps the base identity (`capability/define-capability.ts:142-156`), so resources install
once, and a chained `.with()` keeps the app's own toggles. Memory and the history summary keep all
their generator surfaces in presets. Picking those presets reads preset definitions, so FIX-3134
puts that in an internal core helper (`@flow-state-dev/core/internal`), not a published export. A
capability that fills an answer point and has context or tools outside a preset is refused by name
on `agent-run`. The guard stays for anything an app places by hand.

**What would change my mind:** hand-built flows hitting the refusal often. Then a named opt-in,
never nearest-ancestor.

![D2: only a block whose own uses lists the capability, chosen, beside the nearest declaring block above. Decides it: a nested pattern's fill stays inside. Tie: memory is listed once either way. Price: it resolves on two blocks. Flips if hand-built flows hit the refusal often](figures/d2-own-uses-only.svg)

It comes down to a nested pattern: under the nearest rule its fill escapes outward.

<a name="d3"></a>
## D3 · `requestFinished` runs where `request.onFinished` runs today: after the drain and the terminal status

| | |
|---|---|
| **Instead of** | An entry on the request-end list, which holds the terminal status back and lets a throwing fill fail the request |
| **Because** | Today's order is already right: `onFinished` runs after the final drain (`runAction.ts:2794`) and after the terminal status (:2908, :2984), so the spend is whole. An entry makes `owes()` true (`request-end-hooks.ts:107`) and holds the status, which Kitchen Sink's bash teardown and the harness manager's `turnEnd` would feel (`harness-manager/src/session-flow.ts:1016`, :1067); a throwing cleanup would fail a completed request |
| **Locks in** | A failing fill is rescued and reported, never failing the request. *Fails the request* stays only for the existing request-end verdicts. Spend is one: its hook returns the verdict the status carries (`workforce/src/workers/installation.ts:1082`), so it stays on the list through `SESSION_REQUEST_END_HOOK`. The routine seed, which never fails a request, becomes a fill (FIX-3135) |

**What would change my mind:** a fill that must land before the client sees the status. Then it
is a request-end verdict, not a fill.

![D3: where onFinished runs today, chosen, beside an entry on the request-end list. Decides it: the terminal status is emitted as today. Price: a fill cannot decide the outcome, so spend stays a request-end verdict. Flips if a fill must land before the status](figures/d3-finished-keeps-timing.svg)

It comes down to the terminal status: an entry on the list holds it back.

<a name="d4"></a>
## D4 · Points are past-tense events; `hooks` fills, `declares` declares

CLAUDE.md fixes lifecycle names in the past tense, so a point is `<subject><Verb>ed`, without
`on`. Eight points, each with a user: `requestStarted`, `requestFinished`, `actionErrored`,
`blockCompleted`, `blockErrored`, `answerStarted` (before the model answers; replaces
`beforeAnswer`), `answerCompleted` (replaces `afterAnswer`), `taskSettled`. Request
`onCompleted` / `onErrored` and an action's `onCompleted` have no production user: refused by
name, naming `requestFinished`. A user's
turn is no point of its own: Workforce marks it from a `requestStarted` fill. `on` stays the prefix of a single-callback field, which this epic deletes; a
list reads `hooks: { answerCompleted: [...] }`. `hooks` is what most people write (a factory
option, a preset, `<kit>.slots.hooks.<name>`); a handler lists its points under `declares`; a
sequencer uses `.hook(h)`. A *fill* is a block put on a hook, the kits' verb. None of these words
is retired in the glossary. FIX-3133's PR adds its **Hook** entry, saying what a hook is not: a
React hook, a view (whose entry calls it one), a kit's `onStarted`, or the request-end list's
type. **If wrong:** a rename before release.

## Who owns what

![Who owns what: six rules across FIX-3133, FIX-3134, FIX-3135 and the closure FIX-3136; each rule has one owner](figures/ownership.svg)

Each rule has one owner. A *uses* cell is a place a child must not decide again.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | One registry, checked in the build walk. Defining a hook registers it, with its input schema. A second definition of a name, and a fill or declaration of an unregistered hook, are refused as the flow is built, on `walkBlockGraph` (`core/src/helpers/block-graph.ts:52`) and the identity refusal in `capability/merge.ts:321`. No module-global registry | FIX-3133 | FIX-3134's and FIX-3135's spec review |
| ER-2 | One placement rule and one order, for all three ways in, resolved at build. A block's config fills its own declarations; a capability fills only a block whose `uses` lists it and that declares the point ([D2](#d2)); a kit fills declared points, and `.at(name)` names a declaring block; a worker flow the kit didn't define receives the kit's fills through `installation.session()`, which every worker flow already spreads, and the resolver reads them there. Anything else is refused. Order: the block's config, capabilities in `uses` order, kit fills in install order, the app's last. Selecting at runtime a preset whose `hooks` are on (`workforce/src/worker-capabilities.ts:481`, `agent-worker-flow.ts:1055`) is refused by name; a capability that only defines one is not; no second path | FIX-3133 defines · 3134, 3135 add their source · 3134 builds the runtime-preset refusal | Cross-spec review |
| ER-3 | The declaration fixes how a point runs (wait, or alongside) and what a failure does (rescued and reported, or fails the step); a fill never chooses. Failing the request stays with the request-end verdicts ([D3](#d3)). Fills are taps: their output is dropped | FIX-3133 | Every child's spec review |
| ER-4 | A point a capability package fills is defined in core, in `packages/core/src/hooks/points.ts` (`@flow-state-dev/core/hooks`), because memory depends only on core; so are the request, action and block points. A point only a kit fills is defined where it is declared: `taskSettled` in orchestration | FIX-3133 creates · 3134 adds the answer points | FIX-3134's spec review |
| ER-5 | `<kit>.slots.hooks` fills only points no capability consumer sits under: the request points and `taskSettled`. A kit that wants an answer point uses `workforce.slots.uses` (`workforce/src/kit/workforce-kit.ts:191`), with a capability's fills; it reaches only the built-in agent and coordinator flows (:245-264), so a custom worker flow lists the capability itself | FIX-3135 | FIX-3135's goal check |
| ER-6 | A deleted option is refused by name, never aliased (BP-034). No child adds a single-owner callback or option where a hook would do | FIX-3136 counts · every child obeys | The closure's count and refusals; a new callback, at spec review |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| The fill resolver in core | FIX-3133, 3134, 3135 | FIX-3133 owns it and the placement rule for all three ways in. FIX-3134 and FIX-3135 each add one source in its ER-2 position and change neither placement nor order |
| `agent-worker-flow.ts` | FIX-3134, 3135 | FIX-3134 declares the answer points on `agent-run` and passes it those capabilities with their generator presets off; FIX-3135 removes the door's mark tap, which a `requestStarted` fill replaces. The second to land rebases; neither moves the other's |
| `workers/installation.ts` | FIX-3133, 3135 | `workerRequestEnd` keeps the spend verdict on `SESSION_REQUEST_END_HOOK`; the routine seed leaves it for a `requestFinished` fill ([D3](#d3)). `installation.session()` carries the kit's resolved fills; FIX-3135 puts them there and FIX-3133's resolver reads them, refusing as the flow is built (ER-1) |
| Teammates' host (`labs/teammates/host.mts`) | FIX-3134, [FIX-3025](https://linear.app/fixpoint-labs/issue/FIX-3025) | FIX-3134 changes the host wherever `main` has it when its implementation PR opens. If FIX-3025's split PR is open then, FIX-3134 waits for it to merge and rebases. It never edits both copies |
| The board's failure report | FIX-3135, [FIX-3118](https://linear.app/fixpoint-labs/issue/FIX-3118) | FIX-3135 turns the report into one Workforce fill on `taskSettled`, and leaves the undeliverable report in the board's `onUndeliverable` (`conversation-board/delivery.ts`), the board's one import of the reporter (paid by FIX-3143: the report is Workforce's fill of `orchestration.taskUndeliverable`, a point the conversation ledger carries, and the board imports no reporter). FIX-3118, when it resumes, moves both into its kit. FIX-3135 extracts nothing |
| Contributor docs | FIX-3133, 3134, 3135 | FIX-3133 writes `docs/architecture/hooks.md` with its own points' rows, names `ctx.hook()` in BP-011 and deletes `internal-execution-seams.md`; FIX-3134 and FIX-3135 each add their points' rows in their own PR and link the doc from `capabilities.md` and `kits.md` |

## Decided in review, recorded so no child reopens them

- **The owner's direction, 2026-12-07.** `defineHook({ name, inputSchema })` registers; fills
  resolve at build. Any block declares: `.hook()` in a sequencer, `ctx.hook()` in a handler,
  generator hooks built into its loop. Three ways to fill: factory config, a capability preset,
  kit slots with optional targeting by name. Taps only, no pipe kind. No `.with()` on blocks.
  A fill for a hook its block doesn't declare is refused. The issue's out-of-scope list stands.
- **Block callbacks become hooks that take blocks.** In the epic issue's scope; two users move.
- **The request-end list does not become a hook**, and decision gates stay out (tool approval).
- **Hooks inside the generator loop are out of scope.** The generator's own `blockCompleted` and
  `blockErrored` points are FIX-3133's; its loop gains none here.
- **Flows take no `uses`.** A flow's request points are filled by its config or a kit.
- **Tool observers are deleted, not migrated.** No user outside core.
- **Round 1, the EM's calls (2026-12-07):** D2 to D4 and ER-1, ER-2, ER-4, ER-5 as they now
  read. The analysis below says why each moved.
- **The spec set, the EM's calls (2026-12-07).** Found while the four issue specs were written
  and reviewed together:
  - *No user-turn point.* Workforce marks a user's turn from a `requestStarted` fill when the
    running action is the worker's `respond` door, keyed on the door contract
    (`workforce/src/worker-door.ts:80`), not on `userMessage`, which the task entry sets too
    (`conversation-board/task-entry.ts:417-427`). No worker door can be missed, so the EM's bug
    can't recur, and the set has one point fewer. This overrides cross-spec review note 12
    ("keep D4's list"). D4, ER-4 and ER-5 read without `userTurnStarted`.
  - *No raise outside a declaring block.* The write-time report is not a `taskSettled` raise;
    ER-2 is not widened. The board's `onUndeliverable` (`conversation-board/delivery.ts`) stays the one remaining
    copy, and the closure names it; owner, Dec 7, below, keeps it in the board as debt.
    *Amended in part by FIX-3143 (owner, Dec 10):* a hook block a task ledger carries is raised by
    whichever block writes the ending; ER-2's source order is not widened, since those points take
    kit fills only. The undeliverable report is Workforce's fill of `orchestration.taskUndeliverable`.
  - *The kit-fill channel.* Kit fills reach worker flows the kit didn't define through
    `installation.session()` (ER-2), not through hire's copy (`workers/register.ts:113-117`):
    #6209 (FIX-3099, approved) limits a copy to `id`, `config` and `resources`, and this epic
    doesn't reopen that allow-list or put fills in each builder. The reach is the same: every flow
    that spreads the session is a `workerFlows` entry hire copies (`landing-control.ts:101`,
    `coder-flow.ts:696`, the built-in agent and coordinator, the devteam's EM). Review round 1.
  - *Leg c* grades what a marked turn changes: the filed row carries the user's links, and the
    owed ending is taken inside the user's own request. A reply that mentions the ending passes
    on today's `main`, because a notice turn already wakes the EM.
  - *Owners.* FIX-3134 builds the runtime-preset refusal (ER-2).
- **Owner, Dec 7: option 2, one board import of the reporter allowed as debt.** The board's
  `onUndeliverable` in `conversation-board/delivery.ts` keeps its import of the reporter: the
  ledger is declared once, statically, so supplying it from outside the board means building
  the conversation ledger per installation, its own issue, with FIX-3118. Subscriptions stay
  barred from the board. Found in FIX-3135's review. *Paid by FIX-3143:* the owner chose the
  carrier route on Dec 10 instead of a ledger per installation. The ledger carries the point,
  Workforce fills it on `SESSION_HOOK_FILLS`, and the board imports no reporter.
- **Spec-set review round 1, the EM's calls (2026-12-07).** Three points with no user dropped
  (D4). No kit fill is removed by name; controls are load-time patches. `hooks.at()` stays, the
  owner's call. FIX-3133 writes `ctx.hook()` into BP-011.
- **Owner, Dec 8 (FIX-3145): a deleted conversation's failures are not reported.** The
  undeliverable report for a filer that is gone covers a filer whose board remains. Deleting a
  conversation deletes its board and the tasks on it, so a task that fails after the delete has
  no row to end and nothing reports it. Found by the closure's live run.

## What the end-state POC showed

None built. FIX-3134's goal check measures the one premise that could break the division:
memory listed once by the app, capture on, in all three apps, with `agent-run` carrying it.

<a name="analysis"></a>
## Analysis

**2026-12-07 · Right approach, with changes · an independent run** of
[`analysis`](../../../.agents/skills/analysis/SKILL.md) and
[`reuse-review`](../../../.agents/skills/reuse-review/SKILL.md) by a fresh agent, replacing the
author's inline pass. Each finding and what it changed:

1. **D2's premise was false**; nearest-ancestor loosened the owner's refusal → D2 reversed.
2. **Where capability-filled points live was undecided**: memory depends only on core, and Kitchen
   Sink has no `agent-run` → ER-4; FIX-3134 also declares the answer points on Kitchen Sink's sequencer.
3. **Runtime-selected presets break build-time resolution** → refused by name (ER-2).
4. **D3 misstated today's order** and would have held the terminal status → D3 rewritten.
5. **Later children changed the resolver's placement** → FIX-3133 owns it for all three (ER-2).
6. **Missing scope** → FIX-3134 moves the Claude Code-style lab's `titler()`
   (`labs/claude-code-style/host.mts:78-79`, `coordinator.agent` too) and the error text naming
   `beforeAnswer` (`core/src/utility/history-summary.ts:172`).
7. **Point names mixed patterns** → D4.
8. **FIX-3133 could shrink** → kept whole, with a split trigger and two early quick fixes (D1).

**Reuse review.** Every Adds row now names its existing piece ([SPEC](SPEC.md#whats-already-here-and-the-debt)).
The kit route partly duplicated `workforce.slots.uses` → narrowed (ER-5). A module-global
registry isn't needed → ER-1.

**Prior art.** Tapable defines each hook once with its argument names and keeps waterfall hooks
(our pipe, not built) apart from plain ones, as its
[README](https://github.com/webpack/tapable#readme) shows. The Fastify citation is dropped: the
independent run found it argued the wrong direction.

## How it got here

- **Drafted (Dec 7).** From the owner's hooks sketch and the epic issue, on `main` at c66a33f0.
  Every anchor in the issue re-read against the code. Closure FIX-3136 filed with the set.
- **Round 1 (Dec 7).** Gitar's two findings, the independent analysis and reuse review, and the
  EM's calls folded. Anchors re-read on `main` at c66a33f0.
- **Spec set (Dec 7).** Amended by the issue specs' PR, on `main` at 9745fb55: the calls listed
  under *Decided in review*. The inventory still counts 14 before and 8 after: no row moved.
- **Spec-set review round 1 (Dec 7).** Still 14 → 8: the dropped points were names, not rows.
- **Amended (Dec 8), FIX-3145.** The owner's call on a deleted conversation's failures, under
  *Decided in review*. No row moved.

**Open: none.**
