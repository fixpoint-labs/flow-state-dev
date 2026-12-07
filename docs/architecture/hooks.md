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
  it declares. A sequencer's own `ctx.hook` refuses; it uses `.hook()`.

The raised value is checked against the hook's `inputSchema`. Each fill also
checks it against its own input schema.

## How a point runs

The declaration decides; a fill never does (epic ER-3).

| Option | Effect |
|---|---|
| none | Wait for each fill, in order. A failure fails the step, the `.tap()` rule |
| `alongside: true` | Each fill runs as side-chain work and joins the request's side-chain pool, so it drains before the request ends, as `.sideChain()` does |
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

## Points and the doors that fill them

| Point | Declared by | Filled through | Runs | A fill's failure |
|---|---|---|---|---|
| any `defineHook` point | a sequencer's `.hook()`, a handler's `declares` | the declaring block's `hooks` config | as declared | as declared |
| `requestStarted` | the request, before the action's block, with `{ requestId, actionName }` | `request.hooks` | wait | fails the request |
| `requestFinished` | the request, once its run has ended and the record is terminal, with `{ requestId, actionName, status }` plus `output` or `error` | `request.hooks` | wait | rescued and reported |
| `actionErrored` | the request, when it fails, with `{ requestId, actionName, error }` | an entry's `hooks` | wait | rescued and reported |
| `blockCompleted` | every block, once its output passes its schema, with the output | the block's `hooks` | wait | fails the block, and `blockErrored` then runs |
| `blockErrored` | every block, when it throws anything but a suspension, with the error | the block's `hooks` | wait | rescued and reported |

The lifecycle points live in `core/src/hooks/lifecycle.ts`, each with its
declaration. Once the action's block has returned, no fill fails the request
(FIX-3133 D1); only `requestStarted`, which runs before anything else, can. A
request or action point's fill runs on a top-level path beside the action's
block (`observer[requestFinished]`, then `observer[requestFinished.1]`); a
block point's fills run as children of the block, at `<block path>/blockCompleted[0]`.
Their names are reserved: a flow refuses a `defineHook` of its own under one.

Every block declares `blockCompleted` and `blockErrored` without saying so. A
block the flow's walk cannot reach (a tool a capability contributes at run
time, or one a `tools` function returned) was never resolved, so the runtime
reads its own `hooks` config when it raises a point.

The fields these replace are refused by name, each naming its replacement:
`request.onStarted`, `onCompleted`, `onErrored`, `onFinished`, an entry's
`onCompleted` and `onErrored`, a block's `onCompleted` and `onErrored`. So is
`middleware`, on a flow, a flow copy, a block and `createFlowState`: there is
none, and a key that was accepted and ignored left work silently unattached.
