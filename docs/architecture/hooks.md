# Hooks

A hook is a named point a block declares. Config fills it with an ordered list
of blocks, and the engine runs them there. It replaces an option threaded by
hand for each job that wants to run at a point.

```mermaid
flowchart LR
  subgraph sources["Sources, in ER-2 order"]
    S1["1 · the declaring block's own hooks config"]
    S2["2 · capabilities in uses order (FIX-3134)"]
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

Today the block's own config is the one source. Later sources join the resolver
in their ER-2 position and change neither placement nor order.

## Defining and declaring a point

`defineHook({ name, inputSchema })` makes a point. The result is compared by
identity: a flow refuses two different hooks with one name, because a fill is
listed by name.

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

A hook is the one way to attach blocks at a point. There is no block
middleware: a public contract with global, flow and block tiers shipped early
in Phase 1 with no consumer and was retracted, and the engine's internal
execution seams that outlived it are deleted too (`executeBlock` refuses
`internalSeams` by name). Tool observers went the same way:
`tools.onToolStarted`, `onToolCompleted` and `onToolErrored` are refused by
name on a flow, a flow copy and a generator's `flowTools`.

`middleware` is not a supported property of `createFlowState`, `defineFlow`, a
flow copy or a block factory. No code reads it, and nothing refuses it yet: a
`middleware` key is silently ignored.

| Former middleware use | Use instead |
|---|---|
| Timing, logging | A structured `logger`, or a fill on a point the block declares |
| Per-generator metrics | `block_trace` and `TraceStore` |
| Input or output transformation | `.tap()`, handler logic |
| Authentication, policy | The HTTP layer, or explicit block logic |
| Rate limiting, short-circuit | Router branching, handler guards |
| Error reporting | The `errorCapture` sink |

If a framework-owned, around-execution need lands later (durability
checkpointing as a wrapper, a token or cost guardrail on generator calls),
it comes back as one narrow guardrail scoped to generators, against a real
first consumer, not as a registration API.

## Points and the doors that fill them

| Point | Declared by | Filled through | Runs | A fill's failure |
|---|---|---|---|---|
| any `defineHook` point | a sequencer's `.hook()`, a handler's `declares` | the declaring block's `hooks` config | as declared | as declared |
