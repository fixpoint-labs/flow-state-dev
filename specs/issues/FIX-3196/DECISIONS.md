# FIX-3196 · Decisions

[Spec](SPEC.md) · **Decisions**

The owner set the direction on Dec 11: a hook is placed as a block, `.handler()` customises one
placement, the old forms go, and BP-011 gets one narrow exception. This document settles what
that direction left open. Two decisions are the sign-off surface. Everything else is context.

## The tree

```mermaid
flowchart TD
  I["FIX-3196 · a hook is placed as a block"] --> D1["D1 · fills come from the block that places it<br/>then kit fills · .at() names the hook block"]
  D1 -.->|"rejected"| X1["the hook block carries its own fills<br/>every filler moves, and a capability in uses fills nothing"]
  I --> D2["D2 · the default block takes no options<br/>.rescue on the step · per-fill isolation is a .handler()"]
  D2 -.->|"rejected"| X2["keep rescue and report as options on .block<br/>the second set of verbs comes back"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A hook block takes its fills from the block that places it (its `hooks` config, then the capabilities in its `uses`), then kit fills; `.at(name)` names the hook block

| | |
|---|---|
| **Instead of** | The hook block carries its own fills, for example `h.block.with({ fills })` or a `hooks` key on `.handler()` |
| **Because** | Every filler keeps writing what it writes today. The app's `hooks` option on `agent-run`, memory's `capture` preset in that sequencer's `uses`, and the kit and plugin slots all land on the same point in the same order. Only the line that places the point changes. Fills that rode on the hook block would make every filler find the placement, and a capability in the sequencer's `uses` would fill nothing |
| **Locks in** | One `h.block` placed in two sequencers gets each sequencer's fills, so the fills are looked up per placement, not per hook. `.at(name)` reaches a hook block by its name. A placement that must be targeted by name gets one (`h.block.as({ name })`, or `name` on `.handler()`), which is how the notice entry keeps `.at("task-settled")` working. A hook block that nothing places (an action's own block) gets kit fills only |

![D1, where a hook block's fills come from: the placing block then kit fills, chosen, beside fills on the hook block itself. Decides it: fillers that exist today keep working unchanged. Price: fills are looked up per placement, not per hook. Locks in .at() naming the hook block; flips if fills are ever placed by authors at the point itself](figures/d1-fill-owner.svg)

It comes down to the fillers that exist today: fills on the hook block would move every one of them.

**What would change my mind:** an author who wants the fills at the point itself, next to the
`.tap()`, more often than in the sequencer's config. No call site does that today.

<a name="d2"></a>
## D2 · The default block takes no options. A failing fill fails it, as a `.tap()` step fails; the placement recovers with `.rescue`, and per-fill isolation is a `.handler()`

| | |
|---|---|
| **Instead of** | Keeping `rescue: "report"` (log the failed fill, run the next one) or a per-fill rescue list as options on `h.block` |
| **Because** | Options on the block are the second set of verbs that this issue removes. No author placement uses `"report"` today: only the engine-raised points do, and they stay. The one per-fill rescue in use (Workforce's `answerCompleted`) is five lines as a `.handler()` that wraps each `hook()` call |
| **Locks in** | A placement that recovers with `.rescue` stops at the first failed fill, and the later fills don't run. Workforce keeps today's behaviour, where each fill fails on its own, by a `.handler()` placement. An app that wants "log and continue" writes the same five lines |

![D2, what a failing fill does in the default block: fails the block, chosen, beside report and per-fill rescue as options on the block. Decides it: no second set of verbs. Price: per-fill isolation is a handler the author writes. Locks in .rescue stopping at the first failed fill; flips if many placements need log-and-continue](figures/d2-default-block.svg)

It comes down to the verbs: an option on the block brings the second set of verbs back.

**What would change my mind:** three or more placements that each write the same
log-and-continue `.handler()`. Then that handler ships as a helper, still not an option.

## Decided, not asked

- **Owner direction (Dec 11), taken as decided.** `h.block` is the default observe-only placement;
  `.handler({ outputSchema?, execute(input, ctx, { fills, hook }) })` customises one; `.hook()`,
  its options, `ctx.hook` and `declares` go and are refused by name; BP-011 gets one exception; a
  handler, not a sequencer, because fills are known only when the flow is built (see *Settled*).
- **The three guards have one convergence point: `hook()`.** The default block is itself a
  `.handler()` that calls `hook()` for each fill, so nothing else runs a fill. `hook()` refuses a
  block not in this placement's `fills` (guard 1), runs it through the child runner with the hook
  block as parent (guard 2), at `fill[<fill name>][<n>]`, where `n` counts earlier calls of that
  fill name in this run of the hook block (guard 3). FIX-3147's `when`, if it lands, is checked
  in `hook()` too, so a custom placement can't skip it.
- **Resume paths change shape.** A request suspended before the upgrade has its fills at
  `hook[…]/fill[i]`. On resume after the upgrade, those fills run again. Before 1.0 an old record
  is abandoned, not migrated (BP-034).
- **`hook()` returns the fill's output.** That is what lets a `.handler()` gate. The default block
  drops it.
- **Typing.** `h.block` returns the hook's value (`z.output` of its `inputSchema`), so
  `.step(h.block)` passes the value on, typed. `.tap()` is the form the docs show. `.handler()`
  with an `outputSchema` types the step's output from it. Without one, it passes its input on.
- **`.handler()` takes what `handler()` takes**, except `inputSchema`, which is the hook's:
  `name` (default: the hook's name), `resources`, the state schemas. The finished-tasks take needs
  all of them.
- **"Declared" means placed.** A flow declares a hook when its build walk reaches a hook block of
  it. FIX-3185's refusal then works unchanged: a kit fill that joins no placement in any of its
  kit's flows is refused at start-up. A `hooks` config entry for a point the block places nowhere
  is refused as today, with "places" in the message.
- **Background is `.sideChain(h.block)`.** The fills run one after another inside one side chain,
  not as one side-chain task each. `.waitForSideChain()` waits for them, as for any side chain.
- **BP-011's wording.** The `ctx.hook` exception is replaced with: "A hook's `.handler()` may call
  `hook(fill, value)` for a fill in its own `fills`, and nothing else. The child runner runs it as
  a traced child of the hook block."
- **The glossary's Hook entry is rewritten** in the implementation PR: "a named point, placed in a
  flow as a block (`h.block`, or `h.handler()` for a placement that decides)", filled as today.
  It retires `declares` (as a block config key), `ctx.hook`, the sequencer's `.hook()`,
  `HookDeclarationOptions`, `HookRescue` and `HookDeclarationInput` with a code sweep, each
  refusal line carrying the refusal marker.
- **FIX-3147 stays its own issue.** `when` is the filler's condition and `.handler()` is the
  placer's choice: two authors. Its retirements may now use `.tapIf(cond, h.block)` where the
  whole point is conditional.

## Considered and dropped

| Alternative | Why not |
|---|---|
| `.hook()` as sugar for `.tap(h.block)` | Keeps a second way to place a point, and its options |
| A hook as a sequencer built from its fills | `defineFlow` resolves fills after the block is built, and one block can sit in flows with different kit fills |
| Fills at `fill[i]` under the hook block | A fill added by a later deploy takes an earlier fill's recorded output on resume |
| Let `hook()` run any block | That is a handler calling blocks, which BP-011 forbids for good reason |

## Settled

- **The child runner nests a fill under whatever block calls it, so the DevTool needs no
  change.** **CONFIRMED** by [`poc/fill-nesting/`](poc/fill-nesting/check.mts) on a real host
  ([run output](poc/fill-nesting/OUTPUT.md)). A handler's `ctx.hook` fill has the handler as
  parent. A sequencer's `.hook()` fill has the sequencer as parent, and the point itself has no
  node. A stand-in hook block that calls one fill twice through `executeChildBlock` gets two
  children under itself, at `fill[<name>][0]` and `fill[<name>][1]`. Under `POC_CONTROL=raw` (the
  fill's body called directly), `as-block-nests` and `same-fill-twice` fail with no trace node.
  **What this does not show:** that the hook block needs no new code. The stand-in builds the path
  and counts calls by hand. With a hard-coded `[0]`, the two calls fell onto one trace node (the
  red run in the output). That path building and per-name count are new code in `hook()`, which
  the implementation builds and tests.
- **Kit fills are known when the flow is built, not per request.** The issue's reason says
  they arrive per request. `defineFlow` reads `SESSION_HOOK_FILLS` from the flow's own `session`
  config (`core/src/flow/defineFlow.ts:1414`), which a kit sets in `install`
  (`goals/kits/slots-fill-from-files/fixture/kits.mts:55`). The conclusion holds anyway: the
  hook block is built before `defineFlow` sees any fill.

## Analysis

2026-12-11 · watermark 2026-12-07 (epic FIX-3130's analysis) · **Right approach.** Run in the
authoring session, not by a fresh agent: this dispatch had no sub-agent tool. A reviewer should
weigh it as the author's own pass.

1. **Reuse** — `reuse-review` on [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt):
   `h.block` and `h.handler()` **extend** `handler()`; `hook()` **reuses** the child runner;
   `fill[<name>][<n>]` **extends** the tool-call path shape. None is genuinely new.
2. **Prior art** — WordPress splits [actions and filters](https://developer.wordpress.org/plugins/hooks/)
   (observe versus transform), and webpack's [tapable](https://github.com/webpack/tapable) makes the
   *declarer* pick a hook type (`SyncHook`, `SyncBailHook`, `SyncWaterfallHook`). Here the
   *placement* picks, with observe as the default. Same split, chosen per placement.
3. **Other shapes** — `.hook()` as sugar; a sequencer of fills; fills on the hook block. All in
   *Considered and dropped* or D1.
4. **New factors** — FIX-3185 (done) reads "declared"; covered in *Decided, not asked*. FIX-3166's
   plugin `hooks/` files ride `SESSION_HOOK_FILLS`, unchanged. Open PRs #6353 and #6358 touch
   `glossary.mjs` only.
5. **Necessity** — earns its place: it removes a set of verbs and a raise path, and the
   finished-tasks take needs a placement that returns a value.
6. **Ergonomics** — one WTF to watch: `.step(h.block)` passes its input on, which BP-012 tells
   authors never to write. Recorded: the docs show `.tap()`.
7. **Concerns** — a recovered `.sideChain(h.block)` stops at the first failed fill, where today's
   `alongside` fills fail one by one. Recorded in D2's *Locks in*; Workforce keeps today's
   behaviour with a `.handler()`.

Nothing folded. Two findings recorded (6 and 7).

## How it got here

- **Draft** — framed as removing the second set of placement verbs; a hook becomes a handler
  placed with the sequencer's own verbs, its fills resolved per placement by the existing
  resolver, run through the child runner at name-keyed paths.

**Open: none.**
