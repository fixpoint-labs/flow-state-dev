# Hooks

A hook is a named point a block declares. Config fills it with an ordered list
of blocks, and the engine runs them there. It replaces an option threaded by
hand for each job that wants to run at a point.

```mermaid
flowchart LR
  subgraph sources["Sources, in ER-2 order"]
    S1["1 · the declaring block's own hooks config"]
    S2["2 · capabilities in the block's own uses, in uses order"]
    S3["3 · kit fills in install order (FIX-3135)"]
  end
  sources --> R["the resolver, in defineFlow's second walk"]
  R -->|"refuses"| X1["two hooks with one name"]
  R -->|"refuses"| X2["a fill on a block that does not declare the point"]
  R --> L["each declaring block · each declaration · its ordered list"]
  L --> E["runObserver, the engine's one list runner"]
  E -->|"wait (default)"| W["each fill in order"]
  E -->|"alongside"| A["the request's side-chain pool"]
  W -->|"a fill fails"| M{"the declaration's rescue"}
  M -->|"none"| F["fails the step, as .tap() does"]
  M -->|"report"| G["one warn on the request's RuntimeLogger; the next fill runs"]
  M -->|"handlers"| H[".rescue()'s handlers; no match fails the step"]
```

Two sources fill today: the block's own config, then the capabilities its own
`uses` lists. Kit fills join the resolver in their ER-2 position and change
neither placement nor order.

## Defining and declaring a point

`defineHook({ name, inputSchema })` makes a point. The result is compared by
identity: a flow refuses two different hooks with one name, because a fill is
listed by name.

**Naming.** A hook a package defines carries the package's prefix:
`memory.captured`, `workforce.taskSettled`. A point generic enough to be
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
