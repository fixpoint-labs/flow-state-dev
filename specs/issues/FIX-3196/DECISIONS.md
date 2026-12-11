# FIX-3196 · Decisions

[Spec](SPEC.md) · **Decisions**

The owner set the direction on Dec 11: a hook is placed as a block, `.handler()` customises one
placement, the old forms go, and BP-011 gets one narrow exception. The owner then approved D1,
approved D2 with an amendment, and added D3. Two consequences of D3 are still open, each with a
recommendation for the owner to confirm. Everything else here is context.

## The tree

```mermaid
flowchart TD
  I["FIX-3196 · a hook is placed as a block"] --> D1["D1 · fills come from the block that places it<br/>then kit fills · .at() names the hook block"]
  D1 -.->|"rejected"| X1["the hook block carries its own fills<br/>every filler moves"]
  I --> D2["D2 · a failed fill is logged and shown failed<br/>several fills: the rest run · one fill: the block fails"]
  D2 -.->|"rejected"| X2["rescue and report as options on .block<br/>the second set of verbs comes back"]
  I --> D3["D3 · outputSchema on defineHook<br/>the default block returns its fill's output"]
  D3 -.->|"rejected"| X3["outputSchema only on a .handler()<br/>a fill can't know what to return"]
  D3 --> O1["Open · several fills, one return value"]
  D3 --> O2["Open · no fills, nothing to return"]
```

Solid edges are what the owner signed. Dashed edges lost, and the label says why. The two open
nodes follow from D3 and wait for the owner.

<a name="d1"></a>
## D1 · A hook block takes its fills from the block that places it (its `hooks` config, then the capabilities in its `uses`), then kit fills; `.at(name)` names the hook block

**Approved by the owner, Dec 11.**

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
## D2 · The default block takes no options. A failed fill is logged and its own node shows failed. With several fills, the others still run and the block succeeds; with one, its failure fails the block, and `.rescue` on the step recovers

**Approved by the owner with an amendment, Dec 11.** The amendment is the logging, the failed
node, and the rule that turns on the number of fills.

| | |
|---|---|
| **Instead of** | Keeping `rescue: "report"` (log the failed fill, run the next one) or a per-fill rescue list as options on `h.block` |
| **Because** | Options on the block are the second set of verbs that this issue removes. The owner's rule makes today's `"report"` the default where it fits: when several fills observe a point, one failure should not stop the others. When there is only one fill, its failure is the point's failure, and `.rescue` is the verb that already recovers a step |
| **Locks in** | Every failed fill writes one `warn` to the request's `RuntimeLogger`, naming the hook, the fill and the placing block (today's `"report"` wording), and its own trace node shows failed under the hook block. With several fills the hook block succeeds, so `.rescue` on the step never runs for them. With one fill, the hook block fails. When `.rescue` recovers it, the fill's node stays failed and the hook block reads completed, with the rescue handler under it ([POC](poc/fill-nesting/OUTPUT.md)). So adding a second fill to a point changes what the first fill's failure does |

![D2, what a failed fill does in the default block: logged and shown failed; with several fills the rest run, with one the block fails, chosen, beside report and rescue as options on the block. Decides it: no second set of verbs. Price: what a failure does depends on how many fills there are. Locks in: every failed fill is logged once and shown failed; flips if authors are surprised when a second fill changes the first's failure](figures/d2-default-block.svg)

It comes down to the verbs: an option on the block brings the second set of verbs back.

**What would change my mind:** authors surprised that a second fill changes what the first fill's
failure does. Then the rule becomes "always report" and a one-fill point that must fail uses a
`.handler()`.

**Workforce's `answerCompleted` still needs its own `.handler()`.** Today, in a task whose result
does not go to the conversation, a failed fill fails the attempt, and in a conversation it does
not (`keepTheAnswer`). Under the default rule that would depend on how many fills the app and its
capabilities add: with several, a failed fill never fails the attempt. A `.handler()` keeps
today's rule whatever the count, in about five lines.

<a name="d3"></a>
## D3 · A hook may declare what its fills return: `defineHook({ name, inputSchema, outputSchema? })`. The default block returns that value; a `.handler()` receives each fill's output and chooses what it returns

**The owner's call, Dec 11:** "we need to define the outputSchema on the defineHook call, because
if it is expected to be used in a non-observe only way, we need to set the expectation on what a
hook should return."

| | |
|---|---|
| **Instead of** | An `outputSchema` only on a `.handler()` placement, where a fill author never sees it |
| **Because** | A fill is written once and reaches every placement of its hook, from a capability, a kit or a plugin file. If the return shape lived on one placement, a fill author could not know what to return, and two placements could expect two shapes. On the hook, it is one contract that every fill and every placement reads |
| **Locks in** | A fill of a hook with an `outputSchema` must return a value that matches it. Each `hook(fill, value)` call checks the value and returns it, typed; a value that fails the check fails that call as a throw does, naming the hook and the fill. **The default `h.block` returns the hook's `outputSchema`**, not its input. A `.handler()` receives each fill's output in that schema and may pass it on, transform it or return something else; its own `outputSchema` overrides what it returns to the chain. **A hook with no `outputSchema` stays observe-only:** fills are taps, `hook()` returns nothing, and `h.block` passes its input on. Adding an `outputSchema` to a published hook later breaks its existing fills and changes what its default placements return |

![D3, where a hook's return shape is set: on defineHook, chosen, beside only on a .handler() placement. Decides it: a fill author must know what to return. Price: a new public field, and adding it to a published hook later breaks its fills. Locks in the hook as the contract; flips if no hook ever needs fills written apart from their placement](figures/d3-output-schema.svg)

It comes down to the fill author: only a contract on the hook tells them what to return.

**What would change my mind:** no hook ever has fills written apart from the placement that reads
them. No hook with an `outputSchema` exists yet; the finished-tasks take reads none.

## Open — two consequences of D3, for the owner to confirm

Both follow from the owner's words but were not stated. Each is a recommendation until the owner
confirms it on the PR. The spec PR does not merge until then.

<a name="o1"></a>
### O1 · A hook with an `outputSchema`, placed with the default block, gets several fills

- **In plain terms.** The default block returns one value: its fill's output. If an app, a
  capability and a plugin each fill the same point, there are several outputs and one place to
  put them.
- **The trade-off.** Refuse it when the flow is built, naming every filler, or pick a rule (the
  last fill wins, or the first). A rule ships quietly and picks for the author; a refusal makes
  the author write a `.handler()` that combines the outputs.
- **Recommendation: refuse it at build, naming the fillers.** The default block takes at most one
  fill for such a hook, and a `.handler()` is the way to combine several. The owner framed several
  fills as the error the default resolves by refusing and a custom handler overrides ("instead of
  raising an error… provide our own logic").
- **What would change my mind.** A hook whose fills are all of one kind (a list of votes, say)
  where "collect every output into a list" is the only sensible combination. Then the default
  could return a list, but that is a second return shape, and I would still refuse first.
- **If wrong.** A plugin that adds a fill to a point an app already fills stops the app from
  starting, with a refusal that names both fillers. Loud, early and fixed in one place, which is
  the cheap way to be wrong. A silent "last wins" would be the expensive way: a decision made by
  whichever kit installed last.

![O1, several fills on a hook with an outputSchema, in the default block: refuse at build naming the fillers, recommended, beside last fill wins. Decides it: who chooses the value, the author or install order. Price: the author writes a .handler() to combine. Flips if a hook's outputs only ever combine one way](figures/open-several-fills.svg)

<a name="o2"></a>
### O2 · A hook with an `outputSchema`, placed with the default block, gets no fills

- **In plain terms.** The default block has to return the hook's `outputSchema`, and with no fill
  there is nothing to return.
- **The trade-off.** Refuse it when the flow is built, or return the input or nothing. Returning
  the input breaks the type the next step was promised; returning nothing breaks it too.
- **Recommendation: refuse it at build, naming the hook and the placement.** A `.handler()` can
  supply its own fallback. A point that may have no fill and still must answer is a `.handler()`
  placement by nature.
- **What would change my mind.** A hook whose `outputSchema` has a natural empty value (an empty
  list, `{ allow: true }`) that every author would choose. Then a default on `defineHook` could
  supply it, as an explicit field, never an implicit one.
- **If wrong.** An app that places such a hook before any kit fills it stops at start-up, with the
  refusal naming the hook. The fix is a fill or a `.handler()` with a fallback. Cheap to be wrong.

![O2, no fills on a hook with an outputSchema, in the default block: refuse at build, recommended, beside pass the input on. Decides it: the next step's type. Price: an app must fill the point or write a handler before it starts. Flips if the hook's schema has an empty value every author would choose](figures/open-no-fills.svg)

## Decided, not asked

- **Owner direction (Dec 11), taken as decided.** `h.block` is the default placement;
  `.handler({ outputSchema?, execute(input, ctx, { fills, hook }) })` customises one; `.hook()`,
  its options, `ctx.hook` and `declares` go and are refused by name; BP-011 gets one exception; a
  handler, not a sequencer, because fills are known only when the flow is built (see *Settled*).
  D3 does not change the list of forms refused by name.
- **The three guards, and D2's log, have one convergence point: `hook()`.** The default block is
  itself a `.handler()` that calls `hook()` for each fill, so nothing else runs a fill. `hook()`
  refuses a block not in this placement's `fills` (guard 1); runs it through the child runner with
  the hook block as parent (guard 2), at `fill[<fill name>][<n>]`, where `n` counts earlier calls
  of that fill name in this run of the hook block (guard 3); checks the output against the hook's
  `outputSchema` (D3); and writes the one `warn` when the fill fails, before it rethrows (D2). The
  default block then applies D2's count rule. A `.handler()` that catches the failure and carries
  on does not log it again. FIX-3147's `when`, if it lands, is checked in `hook()` too.
- **Resume paths change shape.** A request suspended before the upgrade has its fills at
  `hook[…]/fill[i]`. On resume after the upgrade, those fills run again. Before 1.0 an old record
  is abandoned, not migrated (BP-034).
- **Typing.** With no `outputSchema`, `h.block` returns the hook's value (`z.output` of its
  `inputSchema`), so `.step(h.block)` passes it on, typed; `.tap()` is the form the docs show.
  With one, `h.block` returns `z.output` of the hook's `outputSchema`, and `.step(h.block)` is the
  form that uses it. A `.handler()` with its own `outputSchema` types the step from that; without
  one, it returns the same as `h.block` would.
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
  flow as a block (`h.block`, or `h.handler()` for a placement that decides). It declares the value
  it is raised with and, when its fills answer, the value they return (`outputSchema`)." A fill is
  a tap only on a hook with no `outputSchema`. The entry retires `declares` (as a block config
  key), `ctx.hook`, the sequencer's `.hook()`, `HookDeclarationOptions`, `HookRescue` and
  `HookDeclarationInput` with a code sweep, each refusal line carrying the refusal marker.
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
| The failed fill fails the hook block whatever the count | The owner's amendment: with several observing fills, one failure must not stop the others |
| `h.block` passes its input on even when the hook has an `outputSchema` | The coordinator's first reading; the owner corrected it. A hook that declares a return is asked for that return |

## Settled

- **The child runner nests a fill under whatever block calls it, so the DevTool needs no
  change.** **CONFIRMED** by [`poc/fill-nesting/`](poc/fill-nesting/check.mts) on a real host
  ([run output](poc/fill-nesting/OUTPUT.md)). A handler's `ctx.hook` fill has the handler as
  parent. A sequencer's `.hook()` fill has the sequencer as parent, and the point itself has no
  node. A stand-in hook block that calls one fill twice through `executeChildBlock` gets two
  children under itself, at `fill[<name>][0]` and `fill[<name>][1]`. **Not shown:** that the hook
  block needs no new code. With a hard-coded `[0]`, the two calls fell onto one trace node (a red
  run in the output). Path building and the per-name count are new code in `hook()`, which the
  implementation builds and tests.
- **A failed fill's own node shows failed under the hook block, with no DevTool change, and
  D2's rule produces the owner's outcomes.** **CONFIRMED** by the same POC. The DevTool marks a
  node failed from its `block_trace` item's `status` (`devtool/src/react/lib/trace-tree.ts`), so
  it reads these as they are:
  - one fill that throws: the fill's node is `failed`, and so are the hook block and the request;
  - the same, with `.rescue()` on the block: the fill's node stays `failed`, the hook block reads
    `completed` with the rescue handler under it at `rescue[0]`, and the next step runs;
  - two fills, the first throws: the fill's node is `failed`, the second fill runs, the hook block
    and request complete, and exactly one warn names the point, the fill and the placing block.

  Red first, each: a stand-in that swallowed a single failure left the hook block `completed`; a
  stand-in that stopped at the first of two failed the block and logged nothing. Under
  `POC_CONTROL=raw`, the six trace checks fail with no trace node. **Not shown:** the framework's
  own warn. The stand-in writes it to the console where the default logger would; the warn in
  `hook()` is new code.
- **Kit fills are known when the flow is built, not per request.** The issue's reason says
  they arrive per request. `defineFlow` reads `SESSION_HOOK_FILLS` from the flow's own `session`
  config (`core/src/flow/defineFlow.ts:1414`), which a kit sets in `install`
  (`goals/kits/slots-fill-from-files/fixture/kits.mts:55`). The conclusion holds anyway: the
  hook block is built before `defineFlow` sees any fill.

## Analysis

2026-12-11 · watermark 2026-12-07 (epic FIX-3130's analysis) · **Right approach.** Run in the
authoring session, not by a fresh agent: this dispatch had no sub-agent tool. A reviewer should
weigh it as the author's own pass. Written for the draft; D3 and the D2 amendment came after it
from the owner, and their consequences are O1 and O2.

1. **Reuse** — `reuse-review` on [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt):
   `h.block` and `h.handler()` **extend** `handler()`; `hook()` **reuses** the child runner;
   `fill[<name>][<n>]` **extends** the tool-call path shape; `outputSchema` on `defineHook`
   **extends** `defineHook`'s own `inputSchema`. None is genuinely new.
2. **Prior art** — WordPress splits [actions and filters](https://developer.wordpress.org/plugins/hooks/)
   (observe versus transform), and webpack's [tapable](https://github.com/webpack/tapable) makes the
   *declarer* pick a hook type (`SyncHook`, `SyncBailHook`, `SyncWaterfallHook`). D3 now does the
   same: the hook says whether fills answer, and the placement decides how answers combine.
3. **Other shapes** — `.hook()` as sugar; a sequencer of fills; fills on the hook block. All in
   *Considered and dropped* or D1.
4. **New factors** — FIX-3185 (done) reads "declared"; covered in *Decided, not asked*. FIX-3166's
   plugin `hooks/` files ride `SESSION_HOOK_FILLS`, unchanged. Open PRs #6353 and #6358 touch
   `glossary.mjs` only.
5. **Necessity** — earns its place: it removes a set of verbs and a raise path, and the
   finished-tasks take needs a placement that returns a value.
6. **Ergonomics** — one WTF to watch: on an observe-only hook, `.step(h.block)` passes its input
   on, which BP-012 tells authors never to write. Recorded: the docs show `.tap()`. A second, from
   D2: adding a second fill changes what the first fill's failure does.
7. **Concerns** — Workforce's `answerCompleted` keeps today's failure rule only through a
   `.handler()` (D2).

Nothing folded. Findings 6 and 7 recorded.

## How it got here

- **Draft** — framed as removing the second set of placement verbs; a hook becomes a handler
  placed with the sequencer's own verbs, its fills resolved per placement by the existing
  resolver, run through the child runner at name-keyed paths.
- **Review** — a reviewer showed the POC's first claim was wider than its evidence; the claim
  narrowed, and the POC gained a fill called twice.
- **Owner approval (Dec 11, relayed by the coordinator)** — D1 approved. D2 approved with an
  amendment: every failed fill is logged once and its own node shows failed; with several fills
  the rest run, and with one the block fails. D3 added: `outputSchema` on `defineHook`, which the
  default block returns and a `.handler()` may transform. O1 and O2 opened as D3's consequences.
  The POC gained the failure checks.

**Open: O1 and O2**, each with a recommendation, for the owner to confirm.
