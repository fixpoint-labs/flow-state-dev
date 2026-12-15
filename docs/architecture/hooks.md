# Hooks

A hook is a named point a flow places as a block. Config fills it with an
ordered list of blocks, and the hook block runs them there, as its own traced
children. It replaces an option threaded by hand for each job that wants to run
at a point.

```mermaid
flowchart LR
  subgraph sources["Sources, in ER-2 order"]
    S1["1 · the placing block's own hooks config"]
    S2["2 · capabilities in the placing block's own uses, in uses order"]
    S3["3 · kit fills in install order, the app's last (session config)"]
  end
  sources --> R["the resolver, in defineFlow's second walk"]
  R -->|"refuses"| X1["two hooks with one name"]
  R -->|"refuses"| X2["a fill for a hook its block places nowhere"]
  R -->|"refuses"| X3["a kit fill .at(name) that names no hook block, or two"]
  R -->|"refuses"| X4["on a hook with an outputSchema: a default block with two fills, or none and a schema that can't parse {}"]
  R --> L["each placement · its ordered list"]
  L --> HB["the hook block · h.block or h.handler()"]
  HB -->|"hook(fill, value)"| CR["the child runner: a traced child at fill[name][n]"]
```

All three sources fill: the placing block's config, then the capabilities its
own `uses` lists, then a kit's fills. Each keeps its ER-2 position and changes
neither placement nor order.

## Defining and placing a point

`defineHook({ name, inputSchema, outputSchema? })` makes a point. The result is
compared by identity: a flow refuses two different hooks with one name, because
a fill is listed by name.

**Naming.** A hook a package defines carries the package's prefix:
`memory.captured`, `orchestration.taskSettled`. A point generic enough to be
framework-wide stays unprefixed, as the lifecycle points do (owner, 2026-12-07).

A flow places a point as a block, with the verbs any block uses:

- **`h.block`, the default placement.** `.tap(h.block)` waits for the fills and
  passes the value on; `.sideChain(h.block)` runs them as side-chain work, which
  `.waitForSideChain()` waits for; `.step(h.block)` hands the next step what the
  block returns. It takes no options: a failure's handling is `.rescue()` on the
  step. Each read of `h.block` makes a new block, so each placement gets its own
  fills; one block object placed by two blocks is refused as the flow is built.
  `h.block.as({ name })` names a placement.
- **`h.handler({ execute(input, ctx, { fills, hook }) })`, a placement that
  decides.** It takes what `handler()` takes: `name` (default: the hook's),
  `inputSchema` (default: the hook's; a placement that raises the point
  mid-work may take another input), `outputSchema`, resources, state schemas.
  `execute` gets this placement's `fills`, in order, and `hook(fill, value)`,
  the one way to run one. Workforce's running-turn take is one: it raises
  `orchestration.taskSettled` once per notice it takes.

`hook(fill, value)` refuses a block that is not in `fills`, checks `value`
against the hook's `inputSchema`, runs the fill through the child runner as a
traced child of the hook block at `fill[<fill name>][<n>]` (`n` counts earlier
calls of that fill name in this run), checks its output against the hook's
`outputSchema`, and returns it (nothing on an observe-only hook). Each fill also
checks the value against its own input schema. The old forms are refused by
name, each naming its replacement: a sequencer's `.hook()`, a handler's
`declares`, and `ctx.hook()`.

## What a hook returns

| The hook | Fills | `h.block` returns | A fill's failure |
|---|---|---|---|
| no `outputSchema` (observe-only) | taps; output dropped | its input | one fill: fails the hook block. Several: logged, and the next fill runs; the hook block succeeds |
| an `outputSchema` | each must return it | its one fill's answer; with no fills, `outputSchema.parse({})` | fails the hook block |

On a hook with an `outputSchema`, more than one fill on a default block is
refused as the flow is built, naming every filler: a `.handler()` is the way to
combine answers. A default block with no fills whose schema can't parse `{}` is
refused too, naming the hook and the placement. A `.handler()` decides for
itself: it may pass an answer on, transform it, or return something else under
its own `outputSchema`.

Every failed fill writes one `warn` to the request's `RuntimeLogger`
(`[flow-state] a hook fill failed`), naming the point, the fill and the placing
block, and its own trace node shows failed under the hook block. `hook()` writes
it before it rethrows, so a `.handler()` placement logs too; one that catches
the failure and goes on does not log it again. With no logger, nothing is
written. A `SuspensionError` is never caught or logged. Adding a second fill to
an observe-only point changes what the first fill's failure does: a placement
that must fail on any fill uses a `.handler()` (Workforce's `answerCompleted`,
orchestration's `task-settled`).

## Filling a point

A block's `hooks` config fills the hook blocks that block places:

```ts
const reviewed = defineHook({ name: "reviewed", inputSchema: reviewSchema });

sequencer({ name: "review", hooks: { reviewed: [notify, audit] } })
  .step(judge)
  .tap(reviewed.block);
```

A fill for a hook the block places nowhere is refused as the flow is built,
naming the block and the point. "Places" means the hook block is one of its
children: a step, a branch arm, a rescue handler. Fills are the placing block's
children: the flow walks them like any child, so their resources install. A
hook block nothing places (an action's own block) gets kit fills only.

## Filling a point from a capability

A capability preset carries `hooks` beside `tools` and `context`:

```ts
const audit = defineCapability({
  name: "audit",
  presets: { record: { hooks: { reviewed: [notify] } } }
});

sequencer({ name: "review", uses: [audit] }).step(judge).tap(reviewed.block);
```

A capability fills only a block whose own `uses` lists it and that places the
point (epic D2). It never reaches an outer or inner block, and a block that
lists it without placing the point is refused as the flow is built, naming
the capability, the preset and the point. `.with({ record: false })` turns the
fills off. The resolver reads the block's resolved capabilities, so a
capability reached twice fills once, and their fills run after the block's own
config, in `uses` order. The fills are the block's children, walked like the
config's.

Fills resolve only when the flow is built. A preset carrying `hooks` that a
dynamic `uses` entry has on is refused by name when the entry resolves; a
worker file in Workforce naming one is refused at the mint. A capability that
only defines such a preset is not refused.

A block's lifecycle points are raised when either source fills them (`filledPoints`,
which `filledPointsOf` computes from the same two sources the resolver reads), so a capability-only fill on
`blockCompleted` runs.

**Listing one capability on two blocks.** A sequencer refuses a capability's
generator surface (`context`, `tools`), and a generator places no point. A flow
that answers with a generator inside a sequencer that places the point lists a
fill-carrying capability twice: on the sequencer with its
generator presets off, on the generator with its hooks presets off.
`splitHookCapabilities` (`core/internal`) writes both copies for Workforce's
agent flow; a hand-built flow writes them itself. `.with()` keeps the base
identity, so resources install once.

### From a kit

A kit declares a `hooks` slot over the points it lets other kits and the app
fill (`slot.hooks({ taskSettled: taskSettledHook, ... })`), and the factory
gives one slot key per point:

```ts
createFlowState({
  kits: [workforce({ agent: { model } })],
  fill: {
    [workforce.slots.hooks.taskSettled]: [notifyOnCall],
    [workforce.slots.hooks.at("task-settled").taskSettled]: [audit],
  },
});
```

`.at(name)` sits before the point because a slot key is a string, and a
string's own `.at()` would answer `slots.hooks.taskSettled.at("x")` with a
character. It narrows the fill to the one hook block with that name (the
placement's name, not the placing block's). Block names can repeat, so a flow
with two hook blocks of that name refuses it, and a flow with none refuses it
too. `.at()` on a request point is refused: the request raises it, not a block.
A point placed more than once (`taskSettled`: the notice entry's `task-settled`
handler and a running turn's take) runs an `.at()` fill at that placement only;
leave `.at()` off to reach every placement.

The engine merges the slot as it merges a list: kits in install order, the
app's last (`planKits`, `engine/src/flowstate/kits.ts`). A kit installs flows
it never defined, so the fills reach a flow on its session config, under the
framework-only `SESSION_HOOK_FILLS` (`core/src/hooks/kit-fills.ts`), and
`defineFlow` reads them there. Workforce's `installation.session()`, which every
worker flow spreads, carries Workforce's own fills, then the slot's. A kit's
request-point fills join `lifecycleFills` after the flow's own `request.hooks`;
the rest join each placement's list after its placing block's own. The flow keeps
the kit fills it joined (`joinedKitFills`); a fill none of its kit's flows
joined refuses start-up ([`kits.md`](./kits.md)). A kit's slot
takes only points no capability sits under: the request points and its own
(epic ER-5). An answer point comes through a capability instead.

## Where it runs

`defineFlow` resolves every fill in the walk it already runs for resources
(`resolveHookFills`, `core/src/hooks/resolve.ts`) and keeps the result on the
flow instance (`hookFills`, and `hookPlacers`, the name of each placement's
placing block). The registry is per flow; there is no module-global state.

A hook block is a handler (`core/src/blocks/hook-block.ts`). At run time it
reads its fills through `ctx._hookFills`, which the engine's execution context
provides, and runs each through `hook()`, which uses the same child runner as a
sequencer step (`executeChildBlock`), so the fills appear in the trace under it
and the DevTool needs nothing of its own. A hand-built context resolved no
fills, so a hook block there runs none.

A route a router selects at run time may be an adapted copy
(`route.connectInput(...)`) that no build walk saw. A copy made by
`.connectInput()`, `.connectOutput()`, `.rescue()` or `.mapModelOutput()` keeps
its original as `hookOwner`, and runs with the original's fills. An `.as()`
copy is a block of its own, so a copy no build walk saw has no resolved
entry. A hook block with no entry fails closed: it throws, naming the block,
and says to list it in its parent's children or a router's routes.

Fills land at `fill[<fill name>][<n>]` under the hook block. A resumed request
that skips an earlier call of another fill therefore never injects that call's
recorded output into a later one, and a fill a later deploy adds never takes an
earlier fill's recorded output. Calls of one fill still rely on call order. A
request suspended before FIX-3196 recorded its fills at `hook[…]/fill[i]`; on
resume after it those fills run again (before 1.0 an old record is abandoned,
not migrated).

## No middleware

A hook is the one way to attach blocks at a point. There is no middleware, no
tool observer and no execution seam.

| Former middleware use | Use instead |
|---|---|
| Timing, logging | A structured `logger`, or a fill on a point the flow places |
| Per-generator metrics | `block_trace` and `TraceStore` |
| Input or output transformation | `.tap()`, handler logic |
| Authentication, policy | The HTTP layer, or explicit block logic |
| Rate limiting, short-circuit | Router branching, handler guards |
| Error reporting | The `errorCapture` sink |

## Points and the doors that fill them

| Point | Raised or placed by | Filled through | Runs | A fill's failure |
|---|---|---|---|---|
| any `defineHook` point | its hook block: `h.block` or `h.handler()`, placed in a flow | the placing block's `hooks` and `uses`, then kits | as placed (`.tap`, `.sideChain`, `.step`) | see "What a hook returns" |
| `requestStarted` | the request, before the action's block, with `{ requestId, actionName }` | `request.hooks` | wait | fails the request |
| `requestFinished` | the request, once its run has ended and the record is terminal, with `{ requestId, actionName, status }` plus `output` or `error` | `request.hooks` | wait | rescued and reported |
| `actionErrored` | the request, when it fails, with `{ requestId, actionName, error }` | an entry's `hooks` | wait | rescued and reported |
| `blockCompleted` | every block, once its output passes its schema, with the output | the block's `hooks` | wait | fails the block, and `blockErrored` then runs |
| `blockErrored` | every block, when it throws anything but a suspension, with the error | the block's `hooks` | wait | rescued and reported |
| `answerStarted` | Workforce's `agent-run`, before the worker answers, with the turn's input | the agent option `hooks`, then capabilities in `agent.uses` | wait (`.tap(answerStarted.block)`) | one fill: fails the turn. Several: logged, the next runs |
| `answerCompleted` | Workforce's `agent-run`, after the worker answers, with the answer text; Kitchen Sink's `run` sequencer | the agent option `hooks`, then capabilities (memory's `capture`) | alongside (`.sideChain()`; Workforce's is a `.handler()`) | in a task, fails the attempt unless its result goes to the conversation; never fails a conversation turn |
| `orchestration.taskSettled` | orchestration's `onTaskSettled` entry (its `task-settled` `.handler()`, after the notice is taken and before the flow's block), and Workforce's running-turn take (`take-finished.ts`, a `.handler()` that raises it once per notice), with `{ notice, task, board }` | the placing block's `hooks`, a kit's `hooks` slot (`workforce.slots.hooks.taskSettled`) | wait | any fill fails the step, so the notice stays owed and is sent again |
| `orchestration.taskUndeliverable` | a hook block the ledger carries, raised by orchestration where a notice is settled undeliverable (the ending's write, whose filer's session is gone; the filer's pass, past the maximum debt age), right after the board's `onUndeliverable`, with `taskSettled`'s value naming the board it read the row from | a kit's fills only (Workforce's own, on `installation.session()`); not on the kit's `hooks` slot | wait | logged; the settle it follows stands, and nothing resends it |
| `orchestration.midwayQuestionAsked` | a hook block the ledger carries, raised by `askMidway` once the question is written and the row has a filer, with `{ boardId, task, holds }` (the row's open midway questions); a durable replay raises it again by the same hold ids | a kit's fills only (Workforce's own); not on the kit's `hooks` slot | wait | logged; the question stands in the Inbox |

`orchestration.taskSettled` is defined in orchestration (`taskSettledHook`, on `@flow-state-dev/orchestration/internal`,
`tasks/notice/points.ts`; placed by `tasks/notice/task-settled-entry.ts`), and carries the
package's prefix. Workforce fills it with a final failure's report
(`workforce-report-task-failure`) and a failed or cancelled task's subscriptions
ending (`workforce-end-task-subscriptions`), so the board's own settle paths
call neither. An ending no conversation hears (a filer that is gone while its
board remains, a notice aged out) raises `orchestration.taskUndeliverable`
instead, and Workforce's fill reports it once (`workforce-report-undeliverable`),
best effort: a report the Error Reporter doesn't take is logged and lost. The
board's `onUndeliverable` only says, in the writing session, that the
conversation couldn't be told; the board imports neither the reporter nor
subscriptions (FIX-3143). Deleting a conversation deletes its board
and the tasks on it, so a task that fails after the delete has no row to end and
is not reported. A refused turn's failures are reported through the
same report function before its notices are settled
(`error-reporter/refused-failures.ts`), and raise nothing either: the refused
turn runs inside whichever block loads the worker.

**A point a ledger carries.** `orchestration.taskUndeliverable` (beside
`taskSettledHook`) and `orchestration.midwayQuestionAsked`
(`tasks/notice/points.ts`) are raised from many blocks: the claim gate,
the result recorder, a cancel tool, the filer's pass, each block that opens a
midway question. What they share is the ledger, so the ledger carries the points
(`defineTaskCollection({ carries })`, which puts one hook block per point on
the collection), and core's walk places a collection's hook blocks in every
flow that declares it (`helpers/block-graph.ts`, `carriedHookBlocks`). Each has
no placing block, so only a kit's fills reach it: a block's or a capability's
`hooks` config that names it is refused, as any fill for a point its block
places nowhere is. Orchestration raises one with `raiseCarriedHook`
(`blocks/hook-block.ts`), which runs it as a traced child of the writing block
at `hook[<name>][<key>…]`, keyed by the board (an undeliverable raise adds the
board's session, since two boards of one ledger may share a task id), the task
and the attempt or hold ids, so a durable replay finds its recorded run. The conversation ledger
carries both; the plan ledger only the midway point; no other ledger carries
any.

Workforce also fills the request points on every worker flow: `requestStarted`
marks a request on the flow's door (`respond`, the worker-door contract hire
checks) as a user's turn, and `requestFinished` seeds the app's declared
routines.

The lifecycle points live in `core/src/hooks/lifecycle.ts`, each with the
internal declaration it runs by (`rescue: "report"` or none): the framework
raises them, no flow places them, and they run through the engine's list runner
(`engine/src/execution/run-observer.ts`), not a hook block. The answer points live in `core/src/hooks/points.ts` and are
public (`@flow-state-dev/core/hooks`): a capability package fills them and
depends only on core, and the placement chooses how they run. Once the action's block has returned, no fill fails the request
(FIX-3133 D1); only `requestStarted`, which runs before anything else, can. A
request or action point's fill runs on a top-level path beside the action's
block (`observer[requestFinished]`, then `observer[requestFinished.1]`); a
block point's fills run as children of the block, at `<block path>/hook[blockCompleted][0]`.
Their names are reserved: a flow refuses a `defineHook` of its own under one.

Every block has `blockCompleted` and `blockErrored` without saying so. A
block with no fills of its own on them raises neither, so a block the flow's
walk cannot reach (a tool a function returns at run time) runs as before. One
that has fills and was not reached is refused when it raises, as any point is:
fills resolve when the flow is built, never at run time. A generator's
capability tools given as an array are walked like its own `tools`, so a
capability's tool (Claude Code's workspace agent) is reached. A
`.connectOutput()` copy raises `blockCompleted` on the authored output, before
its mapper.

The request and action points are resolved by `defineFlow` into the instance
(`lifecycleFills`); the runtime reads only that, never `request.hooks` or an
entry's `hooks`. A dispatch-time action core that carries fills was never
resolved and is refused when it is adopted.

The fields these replace are refused by name, each naming its replacement:
`request.onStarted`, `onCompleted`, `onErrored`, `onFinished`, an entry's
`onCompleted` and `onErrored`, a block's `onCompleted` and `onErrored`.
