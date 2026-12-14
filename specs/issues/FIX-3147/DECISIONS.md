# FIX-3147 · Decisions

[Spec](SPEC.md) · **Decisions**

The owner decided on Dec 8 that a fill may carry `when`. Hooks have changed since: FIX-3196 made a
hook a block and let fills answer. This set asks the owner one question again, with a
recommendation (the open fork), and records two calls that hold whatever the answer.

## The tree

```mermaid
flowchart TD
  I["FIX-3147 · a fill can carry when"] --> OP["OPEN · should a fill carry its own when"]
  OP -->|"recommended"| W["no · the filler wraps its fill in tapIf"]
  OP -.->|"the other option"| B["yes · block and when on a fill entry"]
  B --> D2["D2 · refused on a hook whose fills answer"]
  I --> D1["D1 · the three named conditions stay"]
  D1 -.->|"rejected"| X1["move each to a fill with when"]
```

Solid edges are the recommendation and the decisions. Dashed edges are what lost or what the
owner may still choose. D2 applies only on the dashed branch.

<a name="open"></a>
## Open · Should a fill carry its own `when` condition?

**In plain terms.** A fill is a block that runs at a hook. Today it always runs. The question is
whether the fill's author can attach a condition to it, so it runs only on some requests, by
writing `{ block, when }` instead of the block. Today the same author can get the same result by
wrapping the block in a small sequencer that runs it only when the condition holds. A real run
shows this works, from a capability, with the placement's other fills unaffected
([POC](poc/wrapped-fill/OUTPUT.md)).

**The trade-off.** `when` saves about three lines per conditional fill and lets the trace say
"skipped" by name. It costs a new entry shape that five fill sources and two run paths must read,
a new trace status the DevTool must show, and a rule for hooks whose fills answer (D2). It would
also be a second way to do what the wrapper does, and the wrapper stays valid.

**My recommendation: don't build it now.** Close FIX-3147. The issue's evidence of need was its
three retirements, and each of those conditions belongs to the placer, not a filler (D1). No fill
in the repo needs a condition today. Memory's capture, the one fill that gates itself, does it
inside its own pipeline. Add one paragraph to the hooks docs showing the wrapper. Build `when`
when a real filler needs it, with the shape below already settled.

**What would change my mind.** Two fillers outside the placer (a capability, a kit or a plugin)
that each need a condition. Or a wish to see skipped fills named in the DevTool. You may know of
plugin or kit fills on the way, for FIX-3166, that need one.

**If I'm wrong.** Cheap to reverse. Fillers write the three-line wrapper until we build `when`;
the shape is recorded here, so adding it later is additive and moves no existing fill.

![Open fork: should a fill carry its own when condition. Recommended: no, the filler wraps its fill. It comes down to call sites: none needs it, because the issue's three conditions are the placer's own](figures/open-when.svg)

It comes down to call sites: none needs `when`, because the issue's three conditions are the placer's own.

<a name="d1"></a>
## D1 · The issue's three hand-placed conditions stay where they are

| | |
|---|---|
| **Instead of** | Moving each to a fill with `when`: Workforce's history-summary fold to a capability-preset fill of `answerStarted`, Kitchen Sink's perspective capture to a `capture` preset fill of `answerCompleted`, and Workforce's `afterPlan` and `onEvaluationFailed` slots to hooks |
| **Because** | In all three the condition is the placer's own, so a placer's conditional step is the tool FIX-3196 gave it, and `when` would only move it. The fold runs on Workforce's `defaults.historySummary` setting, inside `agent-run`, which Workforce places (`workforce/src/agent-worker-flow.ts`, the `.tapIf` before `answerStarted.block`). The capture runs on Kitchen Sink's own `mode`, in the `run` sequencer Kitchen Sink places (`kitchen-sink/flows/chat-agent/run/run.ts`). `afterPlan` and `onEvaluationFailed` each have one caller, in the same package (`conversation-board/board.ts`, `coordinator/coordinator-flow.ts`): a hook there has no outside filler. Moving the fold also changes its order: a capability's fill runs after the block's own fills, so an app's `answerStarted` fill would see unfolded history |
| **Locks in** | FIX-3147 closes without these moves. The history summary's fold stays a hand-placed step beside its capability; its context half stays a per-turn `uses` entry, which may not carry fills. `definePlanning` and `fitCheck` keep their factory options |

![D1, do the three hand-placed conditions move to fills. Chosen: no, each stays. It comes down to who owns the condition: the placer, in all three](figures/d1-retirements.svg)

It comes down to who owns the condition: the placer, in all three, so a fill only relocates it.

**What would change my mind:** a second flow that needs the history summary's fold. Then the fold
becomes a preset fill, gated inside its own block, and the condition is still not a fill's.

<a name="d2"></a>
## D2 · Only if `when` is built: a `when` on a fill of a hook whose fills answer is refused when the flow is built

| | |
|---|---|
| **Instead of** | Letting a skipped fill stand for no answer, so a default block whose one fill is skipped answers `outputSchema.parse({})` (O2's empty value), and O2's build check widens to a single fill with a `when` |
| **Because** | A false condition would silently become an answer, the schema's defaults, that nobody wrote for that case. On an answering hook the answer is the point; choosing which fill answers is routing, which the placer owns (`.handler()`, or a router), as FIX-3196 left it |
| **Locks in** | `when` gates watching fills only. FIX-3196's O1 (several fills on an answering default block are refused) and O2 (no fills answers the defaults) are unchanged, and a `when` never counts toward or against them. No hook with an `outputSchema` exists in the repo yet, so nothing is refused on day one |

![D2, only if when is built: what when does on a hook whose fills answer. Chosen: refused at build on that hook. It comes down to a false condition never becoming an answer](figures/d2-answering.svg)

It comes down to a false condition: refusing it there means it never silently becomes an answer.

**What would change my mind:** an answering hook that gets a filler which must abstain on some
requests. Then the rule becomes "a skipped fill gives no answer" on a `.handler()` only.

## Decided, not asked

These hold the direction if the owner builds `when`. As recommended, none applies.

- **The signature is `when(value, ctx)`, sync or async, returning a boolean.** The issue wrote
  `(ctx, value)`. Every predicate a block sees already takes the value first: `.stepIf`,
  `.tapIf`, `.sideChainIf` and `selectModel`'s `when` are `(input, ctx)`. Read as naming the
  arguments, not ordering them.
- **`when` reads the value, not only `ctx`.** A `.handler()` raises one point with a different
  value per call (Workforce's finished-tasks take raises `taskSettled` once per notice), and a
  condition such as "only failed reviews" reads the value. So `when` is checked per call.
- **One shape, everywhere a fill is written:** a block, or `{ block, when }`, as `reactTo` already
  takes. That is a block's `hooks`, a capability preset, a kit slot fill (`HookSlotFill`, so plugin
  `hooks/` files too), `request.hooks` and an entry's `hooks`. A `when` that is not a function is
  refused where the entry is read, naming the fill.
- **The invariant has two convergence points, and only two.** A fill runs in the hook block's
  shared fill runner (`runParsed` in `placementOf`, `core/src/blocks/hook-block.ts`), which the
  default block calls directly and `hook()` calls after it parses a `.handler()`'s value; or in the
  engine's lifecycle runner (`runObserver`, through `_runHook`, for `requestStarted`,
  `requestFinished`, `actionErrored`, `blockCompleted` and `blockErrored`). Both check `when`
  before the fill starts. FIX-3196 named `hook()`; the default block bypasses it, and the lifecycle
  runner is the second writer. The resolver carries the `when` with each fill; nothing else runs one.
- **A `.handler()` sees every fill in `fills`.** `hook(fill, value)`, through the shared runner, checks that fill's `when`
  against that call's value, records the skip and returns without running it. On a watching hook
  `hook()` returns nothing either way, so no handler's types change. A placer that wants to know
  why a fill did not run reads the trace.
- **A skip is recorded as a trace node.** A skipped fill writes a `block_trace` item at its own
  path (`fill[<name>][<n>]`), with a new status, `skipped`, and the DevTool shows it muted under
  the hook block. A resumed request replays it as skipped. This is the trace's first recorded
  skip: a skipped `.tapIf` writes nothing. The DevTool has no resolved-fills view today, so there
  is nothing else to change; such a view, when built, lists a fill's `when` as "conditional".
- **A `when` that throws fails that fill**, as a fill that throws does: one `warn`, a failed node,
  and FIX-3196's D2 count rule.
- **The off state is today's trace.** A flow with no `when` anywhere writes the same items as
  today; the goal check runs once without `when` to show it.
- **Shared surface with FIX-3166 (plugins, slots filled from files).** A built `when` changes the
  kit fill entry, `HookSlotFill`, which FIX-3166's plugin `hooks/` files fill through
  `SESSION_HOOK_FILLS`. Build it after FIX-3166's open work on that slot lands, or in step with
  its coordinator. FIX-3185 (done) reads fills by hook, and is unaffected.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Build `when` as the issue was written | The open fork. Its evidence of need, the three retirements, does not hold (D1) |
| `when` reads `ctx` only, checked once per hook block run | Simpler, but a `.handler()` that raises with a new value per call could not gate on it |
| An exported helper, `fillIf(cond, block)`, that builds the wrapper | A new public name for three lines of sequencer, and a second way to say `.tapIf` |
| Gate the placement with `.tapIf(cond, h.block)` | That is the placer's tool, and it stops every fill. The POC's control shows it |
| A `capture` preset on the perspective capability, gated by the app | Not this issue: it needs no `when`, and Kitchen Sink is its only user. A filler-side wrapper covers the app's `mode` |

## Settled

- **A filler gates its own fill today, from outside the placer, without stopping the other
  fills.** **CONFIRMED** by [`poc/wrapped-fill/`](poc/wrapped-fill/check.mts) on a real
  `createFlowState` host ([run output](poc/wrapped-fill/OUTPUT.md)). A capability preset fills
  `answered` with a sequencer whose one step is `.tapIf(value starts with "ask:", capture)`. On
  `ask`, both fills complete under the hook block. On `tell`, `capture` has no node, the other fill
  completes, and the wrapper's node completes empty. Under `POC_CONTROL=placer`, the placer's
  `.tapIf` stops both fills, and `tell-other-fill-runs` fails, the only check that does. **Not
  shown:** a skip named in the trace, which only `when` would add; a hook whose fills answer,
  which no code has.

## Notes from review

Recorded for whoever builds `when`, if the owner chooses it; not folded into the design.

- cursor[bot], [`DECISIONS.md` *Decided, not asked*](https://github.com/fixpoint-labs/flow-state-dev/pull/6480#discussion_r4919314231): "Consider compressing to **D2 + 3–5 bullets** and a pointer to FIX-3196 for `hook()`-only baseline, or a one-paragraph 'if revived, reopen with call sites' stub. Not blocking." Kept in full: the coordinator asked that the build path be settled here, so nothing is re-decided if the owner builds it.

## Analysis

2026-12-14 · watermark 2026-12-11 (FIX-3196's analysis) · **Build smaller: don't build.** Run in
the authoring session, not by a fresh agent: this worker had no sub-agent tool. A reviewer should
weigh it as the author's own pass.

1. **Reuse** — `reuse-review` on *Builds on / Adds*: the recommendation **reuses** `.tapIf` inside
   the fill. A built `when` **extends** the fill entry toward `reactTo`'s `{ block, when }`; it is
   not genuinely new, and the wrapper stays beside it.
2. **Prior art** — WordPress actions take no condition; the callback returns early. webpack's
   tapable has none either; a tap checks inside itself. GitHub Actions puts `if:` on each step,
   the step's own author. All three put the condition with the code that runs.
3. **Other shapes** — `when` on `ctx` only; a `fillIf` helper; the placer's `.tapIf`. All in
   *Considered and dropped*.
4. **New factors** — FIX-3196 made the placement a block and let fills answer, after the Dec 8
   decision. FIX-3166 (plugins) is in development and fills the kit slot `when` would change.
5. **Necessity** — the issue's three retirements were its evidence; none needs `when` (D1).
   What is left is ergonomic (three lines) and a named skip in the trace.
6. **Ergonomics** — the wrapper needs a name and an `inputSchema` restated from the hook. Recorded.
7. **Concerns** — reversing the owner's Dec 8 call is the owner's to make; the open fork asks it.

Nothing folded. Findings 6 and 7 recorded.

## How it got here

- **Draft** — framed as re-checking the Dec 8 decision against hooks as blocks; found that the
  issue's three retirements are each the placer's condition and that a filler's wrapper already
  works (POC). Recommends not building `when`, and settles its shape in case the owner does.
