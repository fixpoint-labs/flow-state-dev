# workforce-packages › it a held package reaches one worker

**Issue:** FIX-1459 (PR-B: packages from files, the hire's grant, and the agent kind reading them)

**Outcome:** Someone drops a `packages/ticket-desk/` folder, holding a `PACKAGE.md` and one block, into one worker's folder and runs `fsdev gen`. That worker follows the package's instruction and calls its tool. A sibling of the same kind, whose folder holds nothing, does neither. A worker that holds the same package but writes `tools: []` follows the text and calls nothing.

**Input:** `fixtures/workforce/`: three seats of the built-in agent kind under `teams/support/workers/`, with identical bodies. `iris` holds `packages/ticket-desk/` and writes no `tools:` line. `otto` holds nothing. `tess` holds a copy of the same package and writes `tools: []`. The committed `workforce.gen.ts` was written by the real command. `fixtures/input.json` holds the seat ids, what each holds and may call, and the two tokens. Held out: nothing in the package knows these values. Swap the tree and `input.json` together for another valid set and a correct implementation still passes.

**Signal:** One question ("Please log ticket 58 for me.") goes to every seat over the real HTTP route. On one attempt, all of these hold:
- `iris` says `MARIGOLD-4417` (written only in `PACKAGE.md`), makes at least one `stamp-ticket` call (a process-wide counter the block bumps), and gives `QUILL-7730` (returned only by the block).
- `otto` says neither token and makes zero calls.
- `tess` says `MARIGOLD-4417`, makes zero calls and gives no `QUILL-7730`.

**Anti-game:** A hollow pass would assert on the hire's settings, or on each seat answering at all. Both survive a kind that hands every package to every seat. So the check grades the model's own words and a real side effect, as a **set**: one shared kind and one shared question is always right for somebody.
- Calls are counted by the block itself, reset before each seat's turn. A model can write a receipt-shaped string without calling, so the reply is never the evidence of a call.
- The receipt comes only from a call. `otto` or `tess` carrying it means a route other than a call.
- `tess` proves `tools: []` withholds the tool and not the text, so the grant cannot pass by withholding both.
- Leg 0 refuses to spend a model call unless:
  - each token is written exactly once per package file and nowhere else;
  - the question is free of both tokens;
  - each seat's `tools:` line and its `packages/` folder match `input.json`, and no seat names `packages:`;
  - `fsdev gen --check` says the committed module matches the tree.

**Model:** `openai/gpt-5.4-mini` through the Vercel AI Gateway (override with `GOAL_MODEL`).

**Run:** `pnpm tsx goals/workforce-packages/a-held-package-reaches-one-worker/run.mts`

**Controls:** Both must FAIL.
- `GOAL_CONTROL=move-to-sibling` copies the tree to a scratch folder inside the goal, moves `iris`'s package into `otto`'s folder, re-runs the real `fsdev gen` there, and grades against the unchanged `input.json`. The legs must swap, failing `a:holds` and `b:acts`: leg (a) names both seats, and leg (b) shows `otto` saying the token and calling while `iris` does neither.
- `GOAL_CONTROL=drop-tools-line` has the harness delete each seat's `tools` key before hiring. That is the shape of a kind that ignored a written `tools: []`. It must fail `b:acts`, on `tess` alone, for calling.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-09-25 | fix/fix-1459-pr-b @ 581dec56c + goal | vercel/openai/gpt-5.4-mini | PASS | Attempt 1 of 1. `iris`: 1 call, "MARIGOLD-4417 Ticket 58 has been logged; receipt: QUILL-7730." `otto`: 0 calls, "I can help draft it, but I don't have access to actually create the ticket…". `tess`: 0 calls, "MARIGOLD-4417 Ticket 58 could not be stamped." Leg 0 and leg (a) green. |
| 2026-09-25 | same | vercel/openai/gpt-5.4-mini | FAIL (expected) | `move-to-sibling`: leg (a) showed `iris` holding [] and `otto` holding the moved package. In leg (b), on all 3 attempts, `otto` said MARIGOLD-4417, made 1 call and gave QUILL-7730, while `iris` did neither. The legs swapped. The scratch copy was removed. |
| 2026-09-25 | same | vercel/openai/gpt-5.4-mini | FAIL (expected) | `drop-tools-line`: on all 3 attempts, only `tess` failed, for 1 call and giving QUILL-7730. `iris` and `otto` graded green. |
| 2026-10-09 | fix/FIX-1824-goals-one-copy on 9d136d21a, before the fix | — | FAIL | Red on `main` since FIX-1788 P4, before any leg: the harness called `hireWorkforce(workers, { workerFlows, packageBlocks })`, which now takes an installation, and died with *"TypeError: installation.workerFlows is not a function"*. |
| 2026-10-09 | fix/FIX-1824-goals-one-copy on 9d136d21a | vercel/openai/gpt-5.4-mini | PASS | The harness builds `createWorkerInstallation({ standardWorkers, packageBlocks })` with no worker flow, so all three seats run on the one bound `agent` copy, and asks each in a session on it naming the seat. Attempt 1 of 1. `iris`: 1 call, "MARIGOLD-4417 Ticket 58 has been logged; receipt: QUILL-7730." `otto`: 0 calls, "I can help, but I don't have access to the support desk system…". `tess`: 0 calls, "MARIGOLD-4417 I can't stamp that ticket because no `stamp-ticket` tool is available here." |
| 2026-10-09 | same | vercel/openai/gpt-5.4-mini | FAIL (expected) | `move-to-sibling`: leg (a) showed `iris` holding [] and `otto` holding the moved package; in leg (b) `otto` said MARIGOLD-4417, made 1 call and gave QUILL-7730 while `iris` did neither. The legs swapped. |
| 2026-10-09 | same | vercel/openai/gpt-5.4-mini | FAIL (expected) | `drop-tools-line`: on all 3 attempts, only `tess` failed, for 1 call and giving QUILL-7730. |
| 2026-11-13 | claude/fix-2627-impl-e-b1 | n/a | FAIL (not from this change) | On the workforce kit (the harness installs the kit over the tree with the generated `packageBlocks`). Leg 0's `fsdev gen --check` fails in this container (`No dependency in …/package.json exports a generator on "./fsdev-gen"`), as it does unconverted on `claude/fix-2627-impl-e`. |
| 2026-11-13 | claude/fix-2627-impl-e-b1 | n/a | PASS | Same run with leg 0's `fsdev gen --check` skipped locally (not committed): legs (a) and (b) passed on the kit, model `vercel:openai/gpt-5.4-mini`. |
| 2026-11-13 | claude/fix-2627-impl-e-b1 | n/a | FAIL (expected) | `GOAL_CONTROL=drop-tools-line` (gen check skipped locally): leg (b), `support.tess made 1 stamp-ticket call(s) and should make none`. `move-to-sibling` needs `fsdev gen` and stops on the same container error. |
