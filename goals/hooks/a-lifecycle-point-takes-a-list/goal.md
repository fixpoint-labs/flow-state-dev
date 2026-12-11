# hooks › a lifecycle point takes a list

**Issue:** FIX-3133. The spec's goal check.

**Outcome:** Every lifecycle point in the framework takes an ordered list of blocks through one mechanism. Two fills on a point both run, in the order listed. A fill that throws once the action's block has returned never fails the request: it is reported once, and the next fill runs. An old lifecycle field is refused as the flow is built, naming what replaces it.

**Input:** A real `createFlowState` host on SQLite, driven through its own router, with no model. Fill names and the order of each point's two fills are drawn per run; either order must pass.

**Signal:** Each check reads the proofs the fills wrote from inside their own runs and the stored request record, never the resolver's output.

- **a.** One request that completes and one whose action throws. `requestStarted`, `requestFinished`, `actionErrored`, `blockCompleted` and `blockErrored` each run two fills. (A hook a flow places as a block, which this leg covered through `.hook()` and `ctx.hook()` until FIX-3196 removed them, is `goals/hooks/a-hook-is-placed-as-a-block`.) `a:all-fills-ran`: every fill wrote a proof. `a:order`: the proofs are in the order listed, point after point. `a:finished-sees-terminal`: each `requestFinished` fill read the record already holding the status it was handed.
- **b.** A `requestFinished` fill that throws, then one that proves it ran. `b:still-completed`: the record reads `completed` with no error. `b:next-ran`: the second fill's proof is present. `b:one-warn`: exactly one warn for the request, naming `requestFinished` and the fill that threw.
- **c.** `request.onFinished` and `request.onCompleted` are refused, naming `request.hooks.requestFinished`; a fill for a hook its block places nowhere is refused, naming both. (Tool observers are refused in FIX-3133's third PR, which removes them.)

**Anti-game:** The hollow pass is a resolver that lists every fill and a runner that runs only the first. The check never reads the resolved list or spies on the runner: a fill counts only if it wrote its proof.

**Model:** n/a. Every block is a deterministic handler.

**Run:** `pnpm tsx goals/hooks/a-lifecycle-point-takes-a-list/run.mts`

**Controls:** Each must FAIL at exactly the legs named, and the run checks that itself.

- `GOAL_CONTROL=first-fill-only`: the runner stops after a point's first fill. Must fail **`a:all-fills-ran`** (also red: `a:order`, `b:next-ran`).
- `GOAL_CONTROL=report-rethrows`: a reported fill's failure is rethrown. Must fail **`b:still-completed`** (also red: `b:next-ran`, `b:one-warn`).

Before this change (PR 1's head), the flow is refused as it is built: a block filling `blockErrored` does not declare it. Every leg fails.

## Verdict log

| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-07 | `572d54972` (FIX-3133 PR 1) + this goal | n/a | FAIL (expected) | Setup refused: `block "breaks" fills hook "blockErrored", but "breaks" does not declare "blockErrored"`. No leg ran. |
| 2026-12-07 | `fix/fix-3133-lifecycle` | n/a | **PASS** | a: ok ran 10 fills, bad ran 8, each list in its drawn order; `requestFinished` read the record already completed / failed. b: record completed, the next fill ran, one warn naming `requestFinished` and the fill. c: both old fields and the undeclared fill refused by name. |
| 2026-12-07 | `fix/fix-3133-lifecycle` | n/a | CONTROL HELD | `first-fill-only`: failed `a:all-fills-ran` (also red `a:order`, `b:next-ran`). `report-rethrows`: failed `b:still-completed` (also red `b:next-ran`, `b:one-warn`). |
| 2026-12-11 | `fix/FIX-3196-hook-placed-as-block` | n/a | **PASS** | FIX-3196 moved the `.hook()` / `ctx.hook()` legs to `goals/hooks/a-hook-is-placed-as-a-block`. a: ok ran 6 fills, bad ran 8, each in its drawn order. b, c as before; c's refusal now reads "places no". |
| 2026-12-11 | `fix/FIX-3196-hook-placed-as-block` | n/a | CONTROL HELD | `first-fill-only` and `report-rethrows` (its patch now targets the runner's one `"report"` check), each red where it must be. |
