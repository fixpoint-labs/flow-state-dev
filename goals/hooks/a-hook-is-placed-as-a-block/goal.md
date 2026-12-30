# hooks › a hook is placed as a block

**Issue:** FIX-3196. The spec's goal check (`specs/issues/FIX-3196/SPEC.md` → "How we verify"). It replaces the `.hook()` and `ctx.hook()` legs of `goals/hooks/a-lifecycle-point-takes-a-list`.

**Outcome:** An author places a hook with the same verbs as any other block (`.tap(h.block)`, `.sideChain(h.block)`, `.step(h.block)`), and one placement can gate or transform with it (`h.handler()`, a hook's `outputSchema`), while every fill still runs as a traced child of the hook block that resumes by name.

**Input:** A real `createFlowState` host on SQLite, driven through its own router, with no model. Fill names and the order of each placement's fills are drawn per run; either order must pass. Placements include one in a branch arm and one that is a rescue handler.

**Signal:** Each check reads the proofs the blocks wrote from inside their own runs, the stored request record and its trace items, never the resolver's output.

- **a.** On an observe-only hook, `.tap(h.block)` and `.sideChain(h.block)` run every fill in order. `a:tap-order`, `a:side-order`: the proofs in the drawn order. `a:value-passes`: the step after `.tap()` was handed the value unchanged.
- **b.** On a hook with an `outputSchema`: `b:answer-handed-on`, `.step(h.block)` hands the next step its one fill's answer; `b:combined`, a `.handler()` combines two fills' answers into its own `outputSchema`; `b:wrong-shape-refused`, a fill that answers the wrong shape fails the request, naming the fill and the hook.
- **c.** `c:fill-nests`: every fill's trace node has its hook block as parent (`parentBlockInstanceId`), at `<hook block path>/fill[<fill name>][0]`, the branch arm's and the rescue handler's included.
- **d.** A kit's fill (on the session config, as a kit hands it) reaches a `.handler()` placement: `d:kit-fill-ran`, `d:kit-fill-nests`.
- **e.** Refused by name: a sequencer's `.hook()` (naming `h.block`), a handler's `declares` and `ctx.hook()` (naming `h.handler(`), and `hook()` called with a block that is not one of the placement's fills.
- **f.** Of two fills, one throws: `f:several-completed` (the other ran, the request completed), `f:one-warn` (exactly one warn, naming the hook, the fill and the placing block), `f:failed-node` (the failed fill's node reads failed, under the hook block), `f:block-succeeded`. A single throwing fill fails the hook block (`f:one-fails-block`), and `.rescue` on the step recovers it (`f:rescue-recovers`).

**Anti-game:** The hollow pass is a hook block that runs each fill's body directly: the fills write their proofs, but nothing in the trace says they ran under the point. The check never asserts on the resolver's output or spies on `hook()`; nesting counts only from `parentBlockInstanceId` on stored items.

**Model:** n/a. Every block is a deterministic handler.

**Run:** `pnpm tsx goals/hooks/a-hook-is-placed-as-a-block/run.mts`

**Controls:** Each must FAIL at exactly the legs named, and the run checks that itself.

- `GOAL_CONTROL=raw-fill`: `hook()` calls the fill's body directly instead of the child runner. Must fail **`c:fill-nests`** (also red: `f:failed-node`, since the failed fill then has no node).

Before this change, `h.block` does not exist: the setup throws reading it, and every leg fails.

## Verdict log

| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-11 | `fix/FIX-3196-hook-placed-as-block` | n/a | **PASS** | a: two `.tap()` and two `.sideChain()` fills in their drawn order, value unchanged. b: `{ allow: false }` handed on; the handler combined two answers; the wrong shape refused naming fill and hook. c: six fills each under its hook block at `fill[<name>][0]`, arm and rescue handler included. d: the kit fill ran under the `.handler()`. e: all four refused by name. f: one warn, failed node, next fill ran, block completed; one fill failed the block; `.rescue` recovered it. |
| 2026-12-11 | `fix/FIX-3196-hook-placed-as-block` | n/a | CONTROL HELD | `raw-fill`: failed `c:fill-nests` (also red `f:failed-node`). |
