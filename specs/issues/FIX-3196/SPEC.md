# FIX-3196 · A hook is placed as a block: defineHook().block and .handler()

**Spec** · [Decisions](DECISIONS.md)

## Seven people, before and after

| Someone who… | Today | After |
|---|---|---|
| **places a point in a sequencer** | Writes `.hook(h, { alongside, rescue })`, options that repeat `.tap`, `.sideChain` and `.rescue` | Writes `.tap(h.block)` or `.sideChain(h.block)`: the verbs they use for every block |
| **raises a point in the middle of a handler's work** (Workforce takes finished tasks and raises `taskSettled` once per task) | Lists the point under `declares`, then calls `ctx.hook(h, value)` | Writes the handler as the placement: `h.handler({ execute(input, ctx, { fills, hook }) })`, and calls `hook(fill, value)` for each fill |
| **wants a point to decide something** (a fill that can stop an answer going out) | Can't. Hooks are observe-only by rule | Gives the hook an `outputSchema`: `defineHook({ name, inputSchema, outputSchema })`. Every fill returns that shape, and the default block returns its fill's answer. A `.handler()` can combine or change the answers instead |
| **has a fill that fails** | With no `rescue`, the step fails. With `rescue: "report"`, one line in the log | One line in the log and a failed node in the DevTool, always. With several fills, the others still run. With one fill, the hook block fails, and `.rescue` on the step can recover |
| **reads a trace in the DevTool** | A sequencer's point has no node. Its fills sit among the steps | One node per placement, named for the hook, with its fills under it |
| **fills a point** (an app's `hooks` option, a capability preset, a kit or plugin slot) | Fills reach the block that declares the point | Writes the same thing; fills arrive in the same order. `.at(name)` names the hook block |
| **upgrades with the old forms** | n/a | `.hook()`, `declares` and `ctx.hook` are refused by name as the flow is built, each naming `h.block` or `h.handler()` |

The sequencer already has verbs for "run these blocks here". This spec removes the hook's
second set. It lets a hook say what its fills answer, and one placement decide, without making
either the rule.

## The goal, and how we'll know it's met

**An author places a hook with the same verbs as any other block, and one placement can gate or
transform with it, while every fill still runs as a traced child that resumes by name.**

| Is it the right goal? | |
|---|---|
| **The real need** | "A sequencer places a hook with `.hook(h, { alongside, rescue })`, a second small DSL … Hooks are also fenced to observe-only." Owner direction, Dec 11 ([FIX-3196](https://linear.app/fixpoint-labs/issue/FIX-3196)) |
| **Smaller, and rejected** | "`.hook()` becomes sugar for `.tap(h.block)`." Removes no options and no `ctx.hook`, and nothing can gate |
| **Bigger, and not this issue's** | Engine-raised points (`requestStarted`, `blockCompleted`, …) as blocks. The engine raises them and no block places them. A `when` condition on a fill: [FIX-3147](https://linear.app/fixpoint-labs/issue/FIX-3147) |
| **Not done if** | A fill called from `.handler()` runs outside the child runner and has no trace node · a failed fill leaves no log line or no failed node · a fill's answer reaches the chain unchecked against the hook's `outputSchema` · fills resume by position, so a fill added by a later deploy gets an earlier fill's recorded output · an old form fails with "is not a function" instead of a refusal by name · kit or plugin fills stop reaching a handler placement |

```mermaid
flowchart LR
  F["one flow · observe · answering · take-style placements · a kit fill · a failing fill"] --> R["a real createFlowState host"]
  R --> P["proofs the fills wrote · stored items"]
  P -->|"order · answers checked · fill nodes under the hook block · failures logged"| OK["PASS"]
  C["control · hook() runs the fill body directly"] -.-> R
  P -.->|"under the control"| X["must FAIL · fill-nests"]
```

The check reads what the fills wrote and the stored trace items, never the resolver's list.
Under the control, the fills still run but have no trace node, and the check must fail.

| How we verify | |
|---|---|
| **Goal check** | `goals/hooks/a-hook-is-placed-as-a-block/` · model `n/a` · run by the implementer at completion · verdict in the implementation PR. It replaces the `.hook()` and `ctx.hook()` legs of `goals/hooks/a-lifecycle-point-takes-a-list` |
| **Signal** | **a** on an observe-only hook, `.tap(h.block)` and `.sideChain(h.block)` run every fill in order and the next step gets the value unchanged · **b** on a hook with an `outputSchema`, `.step(h.block)` hands the next step its fill's answer, a `.handler()` combines two fills' answers into its own `outputSchema`, a fill that answers the wrong shape is refused by name · **c** every fill's trace node has the hook block as parent, at `fill[<fill name>][<n>]` · **d** a kit fill reaches a `.handler()` placement · **e** the old forms and a `hook()` call with a block not in `fills` are refused by name · **f** of two fills, one throws: one `warn` naming the hook, the fill and the placing block, a failed node for that fill, the other fill runs and the hook block succeeds; a single throwing fill fails the hook block, and `.rescue` on the step recovers it |
| **Implementation tests** (red first, each, in the implementation PR, through the real default block and the real flow build; the spec's POC does not cover them) | **g** zero fills on the default block of a hook with an `outputSchema` hand the next step `outputSchema.parse({})`, the schema's defaults ([O2](DECISIONS.md#o2)) · **h** a hook whose `outputSchema` can't parse `{}` (a required field with no default), placed with the default block and zero fills, is refused at flow build, naming the hook and the placement · **i** two fills on the default block of a hook with an `outputSchema` are refused at flow build, naming both fillers ([O1](DECISIONS.md#o1)) |
| **Input** | Fill names and fill order drawn per run. A placement in a branch arm or a rescue handler must pass too |
| **Anti-game** | Don't assert on the resolver's output or spy on `hook()`. A fill counts only when it wrote its proof, and nesting counts only from `parentBlockInstanceId` on stored items |
| **Control that must fail** | `GOAL_CONTROL=raw-fill`: `hook()` calls the fill's body directly. Must FAIL **`c:fill-nests`**. Today's `main` fails every leg: `h.block` does not exist |

## What changes

![Before and after for one point in a sequencer: before, a .hook() step with its own options and fills that sit among the steps with no node of their own; after, a hook block placed with .tap or .sideChain, one trace node with each fill under it at a name-keyed path, and a handler placement that calls hook(fill, value) and returns a value](figures/what-changes.svg)

The point stops being a special step and becomes a block. Its fills move under it in the trace.
A hook can say what its fills answer, and a placement can be a handler that decides what the
point returns.

**Placing a point, as an author writes it:**

```diff
  sequencer({ name: "agent-run", uses: [memory], hooks: { answerCompleted: [notify] } })
    .tap(appendWorkerDefaults)
-   .hook(answerStarted)
+   .tap(answerStarted.block)
    .branch({ ... })
-   .hook(answerCompleted, { alongside: true, rescue: [{ block: keepTheAnswer }] })
+   .sideChain(answerCompletedKeepingTheAnswer) // a .handler(): in a task, a failed fill still fails the attempt
```

**A hook whose fills answer:**

```diff
  const reviewed = defineHook({
    name: "reviewed",
    inputSchema: reviewSchema,
+   outputSchema: z.object({ allow: z.boolean() }),
  })
- sequencer({ ... }).step(judge).hook(reviewed)
+ sequencer({ ... }).step(judge).step(reviewed.block) // the next step gets { allow }
```

**A handler that raises mid-work becomes the placement:**

```diff
- export const takeFinishedTasks = handler({
-   name: "workforce-take-finished-tasks",
-   inputSchema: z.unknown(),
-   declares: [taskSettledHook],
-   execute: async (_input, ctx) => {
-     await ctx.hook(taskSettledHook, value);
+ export const takeFinishedTasks = taskSettledHook.handler({
+   name: "workforce-take-finished-tasks",
+   outputSchema: z.array(finishedTaskSchema),
+   execute: async (_input, ctx, { fills, hook }) => {
+     for (const fill of fills) await hook(fill, value);
```

**Docs:** no published page documents hooks yet, so no user page changes. The changeset on
`core`, `workforce` and `orchestration` records the move for `/release-docs`. Contributor docs
change in the implementation PR: `docs/architecture/hooks.md`, BP-011, the glossary's Hook
entry and the `hook` row in `docs/mechanisms/mechanisms.yaml`.

## How a fill reaches the trace

```mermaid
flowchart LR
  S["the placing block · hooks config · uses"] -->|"its fills, then kit fills"| RES["resolver · defineFlow"]
  K["kit and plugin fills · SESSION_HOOK_FILLS"] --> RES
  RES -->|"fills for this placement"| HB["hook block · h.block or h.handler()"]
  HB -->|"hook(fill, value)"| CR["the child runner"]
  CR -->|"fill[name][n] · parent = hook block"| T["trace and replay log"]
```

All three sources still pass through one resolver in one order. The hook block gets its list and
can run a fill only through `hook()`, which uses the same child runner as a sequencer step.

## What stays as it is

- The engine-raised points (`requestStarted`, `requestFinished`, `actionErrored`,
  `blockCompleted`, `blockErrored`) and their failure rules.
- Every way to fill a point: a block's `hooks` config, a capability preset in `uses`, a kit's
  `slots.hooks`, and plugin `hooks/` files through `SESSION_HOOK_FILLS`. Fill order is unchanged.
- FIX-3185's refusal of a kit fill that no flow joins.
- `defineHook({ name, inputSchema })` and the hook names. `outputSchema` is optional, and a hook
  without one behaves as an observe-only hook does today.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| **Other ways to run blocks at a point** | `hook` in `mechanisms.yaml`, the closest and only entry: **amended**, its job reads "placed as a block" in the implementation PR. Searched `hook`, `raise`, `observer`, `fill` across `packages/`: no other. The engine's `runObserver` runs engine-raised points and stays. The job keeps one mechanism |
| `.hook(h, options)` on a sequencer | **Removes.** Replaced by `h.block` placed with the existing verbs |
| `declares` and `ctx.hook` on a handler | **Removes.** Replaced by `h.handler()` |
| `handler()`, the child runner (`executeChildBlock`) | **Builds on.** A hook block is a handler; `hook()` runs a fill as a step runs |
| `resolveHookFills`, `hookSourcesOf`, `SESSION_HOOK_FILLS` | **Extends.** The declarer becomes the hook block. Sources and order stay |
| Epic FIX-3130 [ER-3](../../epics/FIX-3130/DECISIONS.md#who-owns-what) and its out-of-scope "pipe hooks, decision gates" | **Superseded in part.** The placement, not a declaration, picks how a point runs. Fills are taps only on a hook with no `outputSchema` ([D3](DECISIONS.md#d3)); a hook with one answers, and a `.handler()` placement may gate |
| Epic FIX-3130 [D4](../../epics/FIX-3130/DECISIONS.md#d4): "`declares` declares; a sequencer uses `.hook(h)`" | **Superseded in part.** `hooks` still fills. The two declaring forms retire |
| Epic FIX-3130 [ER-2](../../epics/FIX-3130/DECISIONS.md#who-owns-what), [D2](../../epics/FIX-3130/DECISIONS.md#d2) | **Kept**, with "the declaring block" read as "the block that places the hook block" ([D1](DECISIONS.md#d1)) |
| FIX-3133 [D2](../FIX-3133/DECISIONS.md#d2): `alongside` and `rescue` on the declaration | **Superseded whole** by [D2](DECISIONS.md#d2). Its `"report"` rule becomes the default when a point has several fills |
| FIX-3185 [D1](../FIX-3185/DECISIONS.md#d1): a kit fill no flow joins is refused | **Kept.** "Declares" now means "places a hook block" |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `h.block`, `h.handler()` | `.hook()` (replaced); a sequencer built from the fills | A sequencer can't hold the fills: `defineFlow` resolves them after the block exists, and one block can sit in many flows. Composed: a hook block is a `handler()` |
| `hook(fill, value)`, the third `execute` argument | `ctx.hook` (removed); the child runner | Composed: `hook()` is the child runner, limited to this placement's fills |
| The path segment `fill[<name>][<n>]` | `blockPathSegment("fill", i)` (replaced); `blockPathTool(name, callId)` | Composed: the tool-call segment's shape, keyed by fill name |
| `outputSchema` on `defineHook` | `defineHook`'s own `inputSchema`; a block's `outputSchema` | Extends: the same schema field, on the contract every fill already reads ([D3](DECISIONS.md#d3)) |
| The BP-011 exception for a hook handler | BP-011's `ctx.hook` exception | Moved, not added |

| The debt | |
|---|---|
| **Removes** | `.hook()` and its options; `declares`, `ctx.hook` and the bound-`ctx.hook` code; the public `HookDeclarationOptions`, `HookRescue` and `HookDeclarationInput`; the `hook[<name>][<n>]` path; the alongside branch of the runner; orchestration's wrapper sequencer `task-settled`; the shared-context caveat in `hooks.md` |
| **Adds** | One refusal by name per retired form. Permanent by design (BP-034). A rule that turns on how many fills a point has (D2): permanent by design, the owner's call |
| **Leaves** | Engine-raised points keep an internal declaration with `rescue: "report"`. Permanent by design: the engine raises them and no block places them. `when` on fills stays [FIX-3147](https://linear.app/fixpoint-labs/issue/FIX-3147) |

**Net: down.** A second set of placement verbs, a handler raise path and three public types go.
One small builder, one optional schema field and a name-keyed path segment are added.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the same verbs, an opt-in gate,
and fills that stay traced and resumable. If wrong: we ship a rename that keeps the second DSL,
or a gate that hides its fills from the trace.

**[The debt](#whats-already-here-and-the-debt), net down:** `.hook()`, `declares`, `ctx.hook`
and three public types go; `h.block`, `h.handler()`, `outputSchema` on `defineHook` and one path
segment come in. If wrong: two ways to place a point, if the old forms are kept as aliases.

1. **[D1](DECISIONS.md#d1) · A hook block takes its fills from the block that places it, then
   kit fills; `.at(name)` names the hook block.** Approved. If wrong: fillers learn a new place to
   put fills, or a plugin's `.at()` fill stops reaching its point.
2. **[D2](DECISIONS.md#d2) · A failed fill is logged and its node shows failed. With several
   fills the others run and the block succeeds; with one, the block fails and `.rescue`
   recovers.** Approved with the owner's amendment. If wrong: a second fill quietly changes what
   the first fill's failure does.
3. **[D3](DECISIONS.md#d3) · A hook may declare what its fills return (`outputSchema`). The default
   block returns it; a `.handler()` may change it.** The owner's call. If wrong: a new public
   field that breaks published fills when it is added to an existing hook.

**Open: none.** The owner answered D3's two consequences:
[O1](DECISIONS.md#o1), several fills on the default block of a hook with an `outputSchema` are
refused when the flow is built, naming the fillers; [O2](DECISIONS.md#o2), no fills returns the
schema's empty value with its defaults applied. Reasoning, what lost and what each locks in:
[DECISIONS.md](DECISIONS.md).

Feature · `core` + `engine` + `workforce` + `orchestration` + kitchen-sink · medium (3 public forms removed, 3 added, 5 call sites, 3 goals) · no epic (follows FIX-3130)
