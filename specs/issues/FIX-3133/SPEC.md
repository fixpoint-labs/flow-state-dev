# FIX-3133 · Hooks: define one, declare it in any block, fill it from the block's config; the lifecycle points become hooks

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **cleans up when a request ends** (Kitchen Sink's bash sandbox, the harness manager's turn end) | One block in `request.onFinished`. A second cleanup means a wrapper sequencer | A list: `request: { hooks: { requestFinished: [bash.cleanupBlock, flushLogs] } }` |
| **owns a block that must clean up when it fails** (Claude Code's workspace, the harness manager's screenshots) | A function, which composes the caller's own by hand in a `try / finally` | A block on `blockErrored`; the caller's fills join the same list |
| **has a cleanup that throws** | On success the throw lands in the failure path after the client was told *completed*; on failure it is swallowed with nothing said | The request ends as it ended. One `warn` on the request's logger names the point and the block |
| **writes a block others should attach work to** | Adds an option per job, threaded by hand (`afterAnswer`) | `.hook(point)` in a sequencer, `declares` and `ctx.hook()` in a handler; its config fills it (capabilities and kits: FIX-3134, FIX-3135) |
| **upgrades a flow that set `request.onFinished` or `tools.onToolStarted`** | n/a | The build refuses it by name and names the replacement |

## The goal, and how we'll know it's met

**Every lifecycle point in the framework takes an ordered list of blocks through one mechanism,
and any block can declare a point of its own that its config fills.**

| Is it the right goal? | |
|---|---|
| **The real need** | Behaviour at a point attaches only through an option threaded by hand ([FIX-3130](../../epics/FIX-3130/SPEC.md#the-goal-and-how-well-know-its-met)) |
| **Smaller, and rejected** | "Ship `defineHook` and `.hook()`." Meets the issue title, and leaves the five lifecycle mechanisms beside it: two ways to attach, not one |
| **Bigger, and not this issue's** | Capability fills and the memory move (FIX-3134); kit fills, the board, the seed and the user turn (FIX-3135) |
| **Not done if** | An old field still works · one fill per point is all that runs · a rescued fill leaves no log line · fill resolution adds a third walk · tool observers or the engine seams survive |

```mermaid
flowchart LR
  H["a real engine · SQLite · no model"] --> A["leg a · two fills on each request and block point"]
  H --> B["leg b · a requestFinished fill that throws"]
  H --> C["leg c · an old field and an undeclared fill"]
  A -->|"every proof written, in order"| P["PASS"]
  B -->|"record stays completed · one warn · next fill ran"| P
  C -->|"build refuses, naming the replacement"| P
  X["controls · first fill only · report rethrows · today's main"] -.->|"must FAIL"| H
```

The check reads proofs each fill wrote from inside its own run and the stored request record,
never the resolver's output.

| How we verify | |
|---|---|
| **Goal check** | `goals/hooks/a-lifecycle-point-takes-a-list/`, written on the goal DSL (`goals/lib/goal.mts`) · model-free, real `createFlowState` on SQLite · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | a: over one request that completes and one whose action throws, `requestStarted`, `requestFinished`, `actionErrored`, `blockCompleted` and `blockErrored` each run two fills, plus a sequencer's own `.hook()` and a handler's `ctx.hook()`; every proof present, in ER-2 order; the `requestFinished` proofs see the record already terminal. b: record `completed`, the second fill's proof present, exactly one `warn` naming `requestFinished` and the fill. c: `request.onFinished` and `request.onCompleted` refused, naming `request.hooks.requestFinished`; `tools.onToolStarted` refused, naming a tool block's own `hooks`; a fill on a block that doesn't declare the point refused, naming both |
| **Input** | Fill names and proof values drawn per run; a different order of fills must pass too |
| **Anti-game** | Never assert on the resolved list or a spy on the runner: both pass while only one fill runs |
| **Control that must fail** | `GOAL_CONTROL=first-fill-only` must fail **`a:all-fills-ran`**. `GOAL_CONTROL=report-rethrows` must fail **`b:still-completed`**. Today's `main` fails every leg |

## What changes

![Before and after, row by row: today five ways in, a request observer and an action observer each taking one block, block callbacks taking one function, tool observers and the engine seams; after, one row of hooks taking lists at the same points, tool observers and seams gone, and two new ways for any block to declare a point](figures/what-changes.svg)

Same points, same rows. The left column is five mechanisms with one owner each; the right is one, and its two bottom rows are new.

```diff
  defineFlow({
-   request: { onFinished: bashCap.cleanupBlock },
+   request: { hooks: { requestFinished: [bashCap.cleanupBlock, flushLogs] } },
    actions: {
-     report: { block: report, onErrored: releaseClaim },
+     report: { block: report, hooks: { actionErrored: [releaseClaim] } },
    },
  })

  claudeCodeAgent({
-   onErrored: async (error, ctx) => { try { await reconcile(ctx) } finally { await caller?.(error, ctx) } },
+   hooks: { blockErrored: [flushWorkspace, ...(options.hooks?.blockErrored ?? [])] },
  })

+ export const reviewed = defineHook({ name: "reviewed", inputSchema: reviewSchema })
+ sequencer({ name: "review", hooks: { reviewed: [notify] } }).step(judge).hook(reviewed)
+ handler({ name: "settle", declares: [reviewed], execute: async (r, ctx) => { await ctx.hook(reviewed, r) } })
```

**Docs:** through FIX-3133's changeset for `/release-docs`, carrying the epic's one story:
create *Hooks* concept (after *Composition*) and reference (after *Flows*) pages; update the
reference pages for flows, blocks, generators, sequencer methods, tools, errors and background
work, *When something fails* and its figure, the bash catalog page, core's README. In this PR:
one line in BP-011 (`docs/contributing/best-practices/blocks.md`): `ctx.hook(point)` is the
sanctioned way for a handler to run fills, and they run through the engine's runner, so they stay
visible. And `docs/architecture/hooks.md`, with a table of each point and the door that fills it, holding
this issue's rows (the request, action and block points); FIX-3134 and FIX-3135 add their own
rows in their PRs. `internal-execution-seams.md` deleted, its five referrers re-pointed.

## How a point runs

```mermaid
flowchart LR
  D["defineHook · a name and its input schema"] --> W["defineFlow's second walk · one registry, by identity"]
  F["fills · block config · FIX-3134 and 3135 add theirs"] --> W
  W -->|"refuses an undeclared fill or a second definition"| R["each declaring block · its ordered list"]
  R --> E["the engine's one list runner"]
  E -->|"wait · a tap"| T["fills in order"]
  E -->|"alongside · a side chain"| S["the request's side-chain pool"]
  T -.->|"rescued failure"| L["the request's RuntimeLogger · warn"]
```

Fills resolve in a walk `defineFlow` already runs; `runObserver` becomes the one runner.

## What stays as it is

- **The request-end list** and `SESSION_REQUEST_END_HOOK`; `requestFinished` runs outside them, where `onFinished` runs today (epic D3).
- **Background work a fill queues.** A side chain a fill starts still drains with the request and still fails a task's attempt ([FIX-2088 D1](../FIX-2088/DECISIONS.md#d1)).
- **A kit's `onStarted`**, `.tap()`, `.sideChain()`, `.rescue()`, and refusing `middleware` by name.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The [epic's fourteen attach mechanisms](../../epics/FIX-3130/SPEC.md#whats-already-here-and-the-debt); no `mechanisms.yaml` row (searched `hook`, `observer`, `on(Started\|Completed\|Errored\|Finished)`, `seams`) | Rows 1–5 go here; a new `hook` row |
| Request observers, one block each (`core/src/types/flow.ts:403-406`); six production users, three of them worker resolvers on `onStarted`, and about fifteen goal sites | **Replaced** by `request.hooks` |
| Action observers (`flow.ts:174-175`); one user, the error reporter | **Replaced** by an entry's `hooks` |
| Block `onCompleted` / `onErrored` (`types/block.ts:1112-1113`); two users | **Replaced** by `blockCompleted` / `blockErrored` |
| Tool observers (`flow.ts:60-62`) and the public `HookHandler`, `ToolLifecycleEvent` | **Removed**; no user outside core |
| Engine seams (`engine/src/execution/internal/seams.ts`); set only by engine tests | **Removed**, with `internal-execution-seams.md` |
| `runObserver` / `runObserverSafely` (`runAction.ts:830`, :866) | **Extended** / **removed**: one runner over a list; the silent swallow goes |
| `walkBlockGraph`, run twice by `defineFlow` (`defineFlow.ts:1507`, :1535) | **Builds on**: resolution joins the second walk |
| Epic [ER-1 to ER-4, ER-6, D3, D4](../../epics/FIX-3130/DECISIONS.md#who-owns-what) | **Kept**; this spec is their owner or follows them |
| [FIX-2077](../FIX-2077/DECISIONS.md), [FIX-2145](../FIX-2145/DECISIONS.md#decided-not-asked): the request-end list and its slot | **Kept** |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `defineHook` and a per-flow registry | `walkBlockGraph`; capabilities' identity refusal (`capability/merge.ts:321`) | **Reuse**: built and checked in the existing second walk; no module global (ER-1) |
| `.hook()`, `declares`, `ctx.hook()` | `sequencer-dsl` · `.tap`, `.sideChain`, `.rescue`; the request side-chain pool | **Composed**: a point lowers to a tap or a side chain, its failure mode onto `.rescue` ([D2](DECISIONS.md#d2)) |
| A block config's `hooks` | The fields it replaces | **Replaces** five fields with one |
| The list runner | `runObserver` | **Extended**, not a second runner |

| The debt | |
|---|---|
| **Removes** | Five mechanisms (request, action, block and tool observers; the engine seams), `runObserverSafely`'s silent swallow, the hand-composed `try / finally` in Claude Code's workspace, one architecture doc |
| **Adds** | One mechanism and a `hooks` field on block, entry and request config. Permanent by design |
| **Leaves** | The word *hook* on the request-end list's type and a kit's `onStarted`; the glossary entry exempts both (epic) |

**Net: down.** Fourteen attach mechanisms become ten on this issue alone: five out, hooks in.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** every lifecycle point on one
mechanism, and any block can declare one. If wrong: hooks sit beside the five mechanisms they replace.

**[The debt](#whats-already-here-and-the-debt), net down:** fourteen to ten here; delivers
that if FIX-3134 slips, and FIX-3135 still has the doors it needs. If wrong: a mechanism with no user.

**Not put to you.** Engineering calls the epic's EM records ([D1](DECISIONS.md#d1) a fill never
fails a request whose work is done · [D2](DECISIONS.md#d2) the declaring block picks *alongside*
and *rescue* · [D3](DECISIONS.md#d3) one issue, three stacked PRs).

**Open: none.**

Feature · `core`, `engine`, `claude-code`, `harness-manager`, `workforce`, `tools`, Kitchen Sink, goals · large · epic [FIX-3130](../../epics/FIX-3130/SPEC.md)
