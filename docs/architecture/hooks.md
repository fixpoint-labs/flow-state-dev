# Hooks

A hook is a named point a block declares. Config fills it with an ordered list
of blocks, and the engine runs them there. It replaces an option threaded by
hand for each job that wants to run at a point.

```mermaid
flowchart LR
  subgraph sources["Sources, in ER-2 order"]
    S1["1 · the declaring block's own hooks config"]
    S2["2 · capabilities in the block's own uses, in uses order"]
    S3["3 · kit fills in install order, the app's last (session config)"]
  end
  sources --> R["the resolver, in defineFlow's second walk"]
  R -->|"refuses"| X1["two hooks with one name"]
  R -->|"refuses"| X2["a fill on a block that does not declare the point"]
  R -->|"refuses"| X3["a kit fill .at(name) that names no declaring block, or two"]
  R --> L["each declaring block · each declaration · its ordered list"]
  L --> E["runObserver, the engine's one list runner"]
  E -->|"wait (default)"| W["each fill in order"]
  E -->|"alongside"| A["the request's side-chain pool"]
  W -->|"a fill fails"| M{"the declaration's rescue"}
  M -->|"none"| F["fails the step, as .tap() does"]
  M -->|"report"| G["one warn on the request's RuntimeLogger; the next fill runs"]
  M -->|"handlers"| H[".rescue()'s handlers; no match fails the step"]
```

All three sources fill: the block's own config, then the capabilities its own
`uses` lists, then a kit's fills. Each keeps its ER-2 position and changes
neither placement nor order.

## Defining and declaring a point

`defineHook({ name, inputSchema })` makes a point. The result is compared by
identity: a flow refuses two different hooks with one name, because a fill is
listed by name.

**Naming.** A hook a package defines carries the package's prefix:
`memory.captured`, `orchestration.taskSettled`. A point generic enough to be
framework-wide stays unprefixed, as the lifecycle points do (owner, 2026-12-07).

A block declares a point in one of two ways:

- **A sequencer** adds a step: `.hook(h, options?)`. The step raises the point
  with the running value and passes the value on. Fills are taps; their output
  is dropped.
- **A handler** lists it: `declares: [h | { hook: h, ...options }]`, then raises
  it mid-execute with `await ctx.hook(h, value)`. A handler can raise only what
  it declares. Only a handler raises with `ctx.hook()`; any other block's
  `ctx.hook` refuses, and a sequencer uses `.hook()`. A handler's raise runs its
  fills as its children; its `alongside` fills drain when the request ends.

The raised value is checked against the hook's `inputSchema`. Each fill also
checks it against its own input schema.

## How a point runs

The declaration decides; a fill never does (epic ER-3).

| Option | Effect |
|---|---|
| none | Wait for each fill, in order. A failure fails the step, the `.tap()` rule |
| `alongside: true` | Each fill runs as side-chain work and joins the request's side-chain pool, so it drains before the request ends. Raised by a sequencer's `.hook()`, the fills join under that sequencer's scope, so a later `.waitForSideChain()` waits for them, as for `.sideChain()`. Raised by a handler's `ctx.hook()`, they join the request's pool only: a handler has no sequencer scope, so no barrier waits for them, and they drain when the request ends |
| `rescue: "report"` | A failed fill writes one `warn` to the request's `RuntimeLogger`, naming the point, the fill and the raising block, and the next fill runs. With no logger, nothing is written; there is no console fallback |
| `rescue: [handlers]` | `.rescue()`'s handlers: the first whose `when` matches runs with the error. An error no handler matches fails the step |

A `SuspensionError` is never rescued.

## Filling a point

A block's `hooks` config fills the points that block declares:

```ts
const reviewed = defineHook({ name: "reviewed", inputSchema: reviewSchema });

sequencer({ name: "review", hooks: { reviewed: [notify, audit] } })
  .step(judge)
  .hook(reviewed, { rescue: "report" });
```

A fill for a point the block doesn't declare is refused as the flow is built,
naming the block and the point. Fills are the declaring block's children: the
flow walks them like any child, so their resources install.

## Filling a point from a capability

A capability preset carries `hooks` beside `tools` and `context`:

```ts
const audit = defineCapability({
  name: "audit",
  presets: { record: { hooks: { reviewed: [notify] } } }
});

sequencer({ name: "review", uses: [audit] }).step(judge).hook(reviewed);
```

A capability fills only a block whose own `uses` lists it and that declares the
point (epic D2). It never reaches an outer or inner block, and a block that
lists it without declaring the point is refused as the flow is built, naming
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
generator surface (`context`, `tools`), and a generator usually declares no
point. A flow that answers with a generator inside a sequencer that declares the
point lists a fill-carrying capability twice: on the sequencer with its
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
character. It narrows the fill to the one declaring block with that name. Block
names can repeat, so a flow with two declaring blocks of that name refuses it,
naming both, and a flow with none refuses it too. `.at()` on a request point is
refused: the request raises it, not a block. A point more than one block
raises (`taskSettled`: the notice entry's `task-settled` step and a running
turn's take) runs an `.at()` fill on that block's raises only; leave `.at()` off
to reach every raise.

The engine merges the slot as it merges a list: kits in install order, the
app's last (`planKits`, `engine/src/flowstate/kits.ts`). A kit installs flows
it never defined, so the fills reach a flow on its session config, under the
framework-only `SESSION_HOOK_FILLS` (`core/src/hooks/kit-fills.ts`), and
`defineFlow` reads them there. Workforce's `installation.session()`, which every
worker flow spreads, carries Workforce's own fills, then the slot's. A kit's
request-point fills join `lifecycleFills` after the flow's own `request.hooks`;
the rest join each declaring block's list after its own config. The flow keeps
the kit fills it joined (`joinedKitFills`); a fill none of its kit's flows
joined refuses start-up ([`kits.md`](./kits.md)). A kit's slot
takes only points no capability sits under: the request points and its own
(epic ER-5). An answer point comes through a capability instead.

## Where it runs

`defineFlow` resolves every fill in the walk it already runs for resources
(`resolveHookFills`, `core/src/hooks/resolve.ts`) and keeps the result on the
flow instance (`hookFills`). The registry is per flow; there is no module-global
state.

At run time a raise goes through `ctx._runHook`, which the engine's execution
context provides. It finds the fills for the raising block and declaration and
hands them to `runObserver` (`engine/src/execution/run-observer.ts`), the one
runner. Fills run as children of the raising block, so they appear in the trace
under it. A hand-built context resolved no fills, so a raise there runs nothing.

A handler's `ctx.hook` is bound to that handler while it runs and put back
after. The engine gives every block its own context, so concurrent handlers
never share one. A hand-built context (a unit test running blocks directly) is
one object shared by every block in it, so two handlers raising concurrently
there, under `.parallel()`, can check a raise against the other handler's
declarations. Hand-built contexts do not support concurrent raises. They
resolve no fills, so the only effect is which declarations a refusal checks.
Binding per invocation would mean running the handler against a derived
context, which splits the writes the runtime reads back off `ctx` after a block
returns.

A route a router selects at run time may be an adapted copy
(`route.connectInput(...)`) that no build walk saw. A copy made by
`.connectInput()`, `.connectOutput()`, `.rescue()` or `.mapModelOutput()` keeps
its original as `hookOwner`, and raises with the original's fills. An `.as()`
copy is a block of its own, so a copy no build walk saw has no resolved
entry. A raise from a block with no entry fails closed: it throws, naming the
block and the hook, and says to list the block in its parent's children or a
router's routes. A block the walk reached whose point nothing fills raises and
runs nothing.

A handler's raises land at `hook[<name>][<n>]` under the handler: the hook's
name, escaped as a branch name is, and how many times the handler raised that
hook before. A resumed request that skips an earlier raise of another hook
therefore never injects that raise's recorded output into a later one. Raises
of one hook still rely on call order. A declaration's own `rescue` handlers are children
of the declaring block, so the walk installs their resources.

## No middleware

A hook is the one way to attach blocks at a point. There is no middleware, no
tool observer and no execution seam.

| Former middleware use | Use instead |
|---|---|
| Timing, logging | A structured `logger`, or a fill on a point the block declares |
| Per-generator metrics | `block_trace` and `TraceStore` |
| Input or output transformation | `.tap()`, handler logic |
| Authentication, policy | The HTTP layer, or explicit block logic |
| Rate limiting, short-circuit | Router branching, handler guards |
| Error reporting | The `errorCapture` sink |

## Points and the doors that fill them

| Point | Declared by | Filled through | Runs | A fill's failure |
|---|---|---|---|---|
| any `defineHook` point | a sequencer's `.hook()`, a handler's `declares` | the declaring block's `hooks` config | as declared | as declared |
| `requestStarted` | the request, before the action's block, with `{ requestId, actionName }` | `request.hooks` | wait | fails the request |
| `requestFinished` | the request, once its run has ended and the record is terminal, with `{ requestId, actionName, status }` plus `output` or `error` | `request.hooks` | wait | rescued and reported |
| `actionErrored` | the request, when it fails, with `{ requestId, actionName, error }` | an entry's `hooks` | wait | rescued and reported |
| `blockCompleted` | every block, once its output passes its schema, with the output | the block's `hooks` | wait | fails the block, and `blockErrored` then runs |
| `blockErrored` | every block, when it throws anything but a suspension, with the error | the block's `hooks` | wait | rescued and reported |
| `answerStarted` | Workforce's `agent-run`, before the worker answers, with the turn's input | the agent option `hooks`, then capabilities in `agent.uses` | wait | fails the turn |
| `answerCompleted` | Workforce's `agent-run`, after the worker answers, with the answer text; Kitchen Sink's `run` sequencer | the agent option `hooks`, then capabilities (memory's `capture`) | alongside | in a task, fails the attempt unless its result goes to the conversation; never fails a conversation turn |
| `orchestration.taskSettled` | orchestration's `onTaskSettled` entry (its `task-settled` step, after the notice is taken and before the flow's block), and Workforce's running-turn take (`take-finished.ts`), with `{ notice, task, board }` | the declaring block's `hooks`, a kit's `hooks` slot (`workforce.slots.hooks.taskSettled`) | wait | fails the step, so the notice stays owed and is sent again |

`orchestration.taskSettled` is defined in orchestration (`taskSettledHook`, on `@flow-state-dev/orchestration/internal`,
`tasks/notice/task-settled-entry.ts`), where it is declared, and carries the
package's prefix. Workforce fills it with a final failure's report
(`workforce-report-task-failure`) and a failed or cancelled task's subscriptions
ending (`workforce-end-task-subscriptions`), so the board's own settle paths
call neither. An ending no conversation hears (a filer that is gone while its
board remains, a notice aged out) raises nothing: the board's `onUndeliverable`
reports it (`conversation-board/delivery.ts`, still importing the report until
the ledger is built per installation). Deleting a conversation deletes its board
and the tasks on it, so a task that fails after the delete has no row to end and
is not reported. A refused turn's failures are reported through the
same report function before its notices are settled
(`error-reporter/refused-failures.ts`), and raise nothing either: the refused
turn runs inside whichever block loads the worker.

Workforce also fills the request points on every worker flow: `requestStarted`
marks a request on the flow's door (`respond`, the worker-door contract hire
checks) as a user's turn, and `requestFinished` seeds the app's declared
routines.

The lifecycle points live in `core/src/hooks/lifecycle.ts`, each with its
declaration. The answer points live in `core/src/hooks/points.ts` and are
public (`@flow-state-dev/core/hooks`): a capability package fills them and
depends only on core, and the declaring block chooses how they run. Once the action's block has returned, no fill fails the request
(FIX-3133 D1); only `requestStarted`, which runs before anything else, can. A
request or action point's fill runs on a top-level path beside the action's
block (`observer[requestFinished]`, then `observer[requestFinished.1]`); a
block point's fills run as children of the block, at `<block path>/hook[blockCompleted][0]`.
Their names are reserved: a flow refuses a `defineHook` of its own under one.

Every block declares `blockCompleted` and `blockErrored` without saying so. A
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
