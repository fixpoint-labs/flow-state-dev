# FIX-3133 · Decisions

[Spec](SPEC.md) · **Decisions**

What was chosen, what lost, and what each choice locks in. The direction is the epic's
([FIX-3130](../../epics/FIX-3130/DECISIONS.md)); D1 to D3 are engineering calls the epic's EM
records inside it, so they sit in the PR's engineering block and carry no trade-off figure.

## The tree

```mermaid
flowchart TD
  I["FIX-3133"] --> D1["D1 · once the action's block has returned, no fill fails the request"]
  D1 -.->|"rejected · a cleanup could fail finished work"| X1["each point keeps today's mode exactly"]
  I --> D2["D2 · the declaring block picks alongside and rescue"]
  D2 -.->|"rejected · a second runner"| X2["one verb per mode"]
  I --> D3["D3 · one issue, three stacked PRs"]
  D3 -.->|"rejected · an unused mechanism merged on its own"| X3["split into two issues"]
```

Solid edges are recorded calls; dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Once the action's block has returned, no fill fails the request

| | |
|---|---|
| **Instead of** | Keeping each point's failure exactly as today: `request.onCompleted` and `action.onCompleted` throw into the failure path (`runAction.ts:2834-2844`), `onFinished` throws after the client was told *completed* (:2984), and the error-path points swallow in silence (:866) |
| **Because** | Epic ER-3 and D3 leave failing a request to the request-end verdicts. No production code sets a completed observer, so the completed points are dropped (epic D4). `requestStarted` still fails the request: nothing has run yet, and the three worker resolvers on `onStarted` need it (`agent-worker-flow.ts:1403`, `em.mts:358`, `landing-control.ts:103`) |
| **Locks in** | The table below, declared on each point in `@flow-state-dev/core/hooks`. A rescued fill writes one `warn` to the request's `RuntimeLogger`, and the next fill still runs. A team that must veto a finished request writes a request-end verdict |

| Point | Runs | A fill's failure |
|---|---|---|
| `requestStarted` | wait | fails the request, as today |
| `actionErrored`, `requestFinished` | wait | rescued and logged |
| `blockCompleted` | wait | fails the block, as today (the step) |
| `blockErrored` | wait | rescued and logged; never runs for a suspension |

**What would change my mind:** a real flow that must turn a completed answer into a failure
from a completed point. Then it is a request-end verdict, not a fill.

<a name="d2"></a>
## D2 · The declaring block picks how its point runs: `alongside` and `rescue`

| | |
|---|---|
| **Instead of** | A verb per mode (`.hookAlongside()`), or a mode on each fill |
| **Because** | ER-3: the declaration decides and a fill never does. Two options cover every point in the set: `alongside: true` lowers to `.sideChain()` and joins the request's side-chain pool; `rescue` is `"report"` or `.rescue()`'s own handlers. Nothing runs fills that `.tap`, `.sideChain` and `.rescue` don't already run. The handler form lets FIX-3134 keep the conversation-result carve-out (`agent-worker-flow.ts:246`) on its declaration |
| **Locks in** | Public names: `defineHook({ name, inputSchema })`, `.hook(h, options?)`, `declares: [h \| { hook: h, ...options }]`, `ctx.hook(h, value)`, a `hooks` field on block, entry and request config, and the options `alongside` and `rescue`. The default is wait, and a failure fails the step, which is `.tap()`'s rule |

**What would change my mind:** a declaration that needs a mode neither option can say. Then a
third option, never a fill-side choice.

<a name="d3"></a>
## D3 · One issue, three stacked PRs; it does not split

| | |
|---|---|
| **Instead of** | Epic D1's split trigger: a mechanism issue and a lifecycle-points issue |
| **Because** | The lifecycle points are the mechanism's first user. Split, the mechanism merges under its own gate with no user, which D1 itself forbids. Stacked, each PR is one review's size under the one approval |
| **Locks in** | The default plan, the implementer's to change: (1) `defineHook`, the registry and resolver in the second walk, `.hook()` / `declares` / `ctx.hook()`, block-config fills, the list runner; (2) the lifecycle points as hooks, every user moved, old fields refused by name, the goal check; (3) tool observers, the engine seams and their doc deleted, which may merge first as the quick fix D1 allows |

**What would change my mind:** PR 2 alone running past one review. Then it splits by package,
not into a second issue.

## Decided, not asked

- **One logger.** A rescued fill is reported as request-end hooks report a failure
  (`request-end-hooks.ts:137`): `logRuntimeEvent(logger, "warn", …)` with the request id, the
  point and the fill. `logger` is the request's `RuntimeLogger` (`runAction`'s `options.logger`,
  which `runObserver` already passes). With no logger nothing is written. No console fallback.
- **One runner.** `runObserver` (`runAction.ts:830`) takes the resolved list and the point's
  mode; `runObserverSafely` goes. Block points use it from the engine's execution scope.
- **No third walk.** Resolution and its refusals join `defineFlow`'s second walk
  (`declaredReachable`, `defineFlow.ts:1535`). The registry is per flow and keyed by definition
  identity: two definitions with one name are refused, and so is a fill on a block that doesn't
  declare its point. Fill blocks are walked like any child, so their resources install.
- **The convergence point (tenet 5)** is that resolver. Block config, a capability preset
  (FIX-3134) and a kit slot (FIX-3135) all pass through it, in ER-2's order. A kit's fills reach
  a worker flow the kit didn't define through the flow's session config: `installation.session()`
  carries them, every worker flow already spreads it ([FIX-2145](../FIX-2145/DECISIONS.md#decided-not-asked)),
  and the resolver in `defineFlow` reads them there as the kit source. Their refusals fire as the
  flow is built (ER-1), not at start-up. Selecting at runtime a preset whose `hooks` are on
  (`worker-capabilities.ts:481`) is refused where dynamic `uses` resolves; FIX-3134 builds that
  refusal, in the first PR where a preset can carry `hooks`. A capability that only defines such
  a preset is not refused.
- **`requestStarted`'s value stays `{ requestId, actionName }`** (`runAction.ts:2442-2445`).
  FIX-3135's user-turn fill keys on `actionName`.
- **Fills are taps.** Output dropped; input is the point's value, checked by the fill's own
  schema; each fill runs as a block with its own trace.
- **Background work a fill starts** drains with the request and is handed on as today, so
  FIX-2088's goal (leg c, a step `onFinished` starts) keeps passing with `hooks` syntax.
- **`blockCompleted`'s value leaves out `GeneratorCompletedMeta`.** No fill in the set reads the
  model, so the value is the block's output and nothing generator-specific.
- **`blockErrored` skips a suspension**, as `.rescue()` does; the harness manager's own
  `instanceof SuspensionError` guard (`manager.ts:3474`) goes.
- **Old names are refused, not aliased** (ER-6, BP-034): `request.on*`, an entry's `onCompleted`
  / `onErrored`, a block's `onCompleted` / `onErrored`, `tools.onTool*`. The three with no
  point (epic D4) name `request.hooks.requestFinished`; their two goal fixtures move to it. `HookHandler` and
  `ToolLifecycleEvent` leave core's exports. The glossary's **Hook** entry sweeps the deleted
  identifiers so none comes back, and says what a hook is not: a React hook, a view, a kit's
  `onStarted`, the request-end list's type.
- **A flow copy adds no fills of its own and keeps its definition's.** Hire copies every worker
  flow (`workers/register.ts:115`), so a copy carries the fills its definition resolved, the kit's
  included. PR #6209 limits a copy to `id`, `config` and `resources`. FIX-3099 is Done in Linear
  but #6209 is still open, so the seam is not resolved on `main`: whichever lands second rebases.
  The definition is the one source of fills.
- **The write-time report stays outside the hook.** FIX-3135 asked for a point to be raisable
  from any block of a flow that declares it, so orchestration could raise `taskSettled` where an
  ending is written. Refused: ER-2 lets only a declaring block raise a point, and widening it for
  one site would make every point raisable from anywhere. That report stays in the
  `onUndeliverable` Workforce supplies (FIX-3135).
- **`ctx.hook()` only mid-handler** (`takeFinishedTasks`' loop, `settleRefusedSession`); a
  sequencer step uses `.hook()`.
- **New goals use the goal DSL**, as every goal in the set does. The DSL lands with PR #6149
  (FIX-3098), still open on 2026-12-07; FIX-3132, in Backlog, migrates the older goals. A goal
  written before #6149 merges stacks on it.
- **`mechanisms.yaml` gains a `hook` row** (anchor `defineHook`, doc `docs/architecture/hooks.md`),
  and the middleware section's replacement table moves into that doc.
- **`middleware` is not refused by name** (amended in PR 3, #6249). No code ever refused it,
  and it was retracted early in Phase 1 with no consumer, so no one holds the key a refusal would catch.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A `runFills` runner beside `runObserver` | Two runners for one job; the reviewer note that asked for one |
| Fills resolved at run time | ER-1 and ER-2 resolve at build, so a misplaced fill fails at definition |
| Migrating tool observers to a tool point | No user outside core; the epic deletes them |
| Every point rescued | A worker resolver that fails would start a turn with no worker |
| Keeping block callbacks as functions beside hooks | A second way to attach at the same point |

## Analysis

Not run here: as a spec-set member, `epic-agent` runs `analysis` and `reuse-review` over the
whole set. Step 3.5's verdict was **build as scoped**: the epic's direction, a composition with
lifecycle and scopes that user code can't reach, and five mechanisms removed for one added.

## How it got here

- **Draft (Dec 7)** — the epic's mechanism child, read on `main` at 9745fb55f: one runner, the
  second walk, today's failure modes kept until the action's block returns, three stacked PRs.
- **Spec set (Dec 7)** — the EM's rulings over the set: the kit-fill channel through
  `installation.session()`, the write-time raise refused, `GeneratorCompletedMeta` left out,
  each child writing its own rows of `hooks.md`, and #6209's state re-checked.
- **Review round 1 (Dec 7)** — three unused points dropped; BP-011 named.

**Open: none.**
