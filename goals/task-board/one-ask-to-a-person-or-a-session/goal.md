# task-board › one ask to a person or a session

**Issue:** FIX-3300 (the FIX-3298 epic). Replaces `asks-a-person-one-way` (FIX-2131). Its spec's goal: `specs/issues/FIX-3300/SPEC.md` → "The goal, and how we'll know it's met".

**Outcome:** a worker asks the person with one tool, `askUser`, and the person gets exactly one Inbox card for each question, whichever way the worker waited: a stop in a turn with no task, a task's own hold midway, or a question put on a task as it is filed. Each answer reaches a turn that states it.

This PR ships the person's half (`askUser`). The `askSession` half, a teammate's quick fact through the pair's message board, lands with the next PR on this check, which adds its step and its control (`GOAL_CONTROL=session-on-user-stop`).

**Input:** synthetic, `fixtures/input.json`. Each run draws a city, a tone and a region, the person's answers. **Held out**: no prompt, worker file or tool text names them.

**Signal:** Teammates served over a fresh folder, driven over HTTP as the user, the Inbox read through Workforce's inbox view and answered through orchestration's Inbox client.

- **1 · no task:** the user asks the chief of staff, in its long session, to ask which city they want. The Inbox gains exactly one card, with no task, an input. Answered with the drawn city, the asking turn resumes in place and its reply names the city.
- **2 · a task's own hold:** the user asks the chief of staff to file a tagline task for writer whose worker must ask the tone first. The Inbox gains exactly one card, on writer's task, which has started. Answered with the drawn tone, the task's next turn names the tone and the task completes.
- **3 · at filing:** the user asks the chief of staff to file a task for researcher held on one question, the region, put on the task as it is filed. The Inbox gains exactly one card, on researcher's task, which has not started. Answered with the drawn region, the task's first turn names the region and the task completes.

**Anti-game:** graded on the Inbox, the board and each session's items, never on a tool's return or a prompt. A reply must state the drawn answer.

**Model:** real: the lab's default.

**Run:** `pnpm tsx goals/task-board/one-ask-to-a-person-or-a-session/run.mts` (needs `AI_GATEWAY_API_KEY`; unset `FSDEV_*`). `GOAL_STEPS=1,3` runs some steps.

**Controls:** on the same command, as scratch patches to the code under test:

- `GOAL_CONTROL=no-ask-user`: no turn is offered `askUser` and `createTask` drops its `askUser` field, as on `main`, where neither exists. Must FAIL steps 1, 2 and 3 on *one Inbox card*.

The spec named today's `main` as the control; the patch removes the two surfaces this change adds from this checkout, so no second built checkout is needed (FIX-3300 DECISIONS, *Changed in the build*).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-18 | fix-3300-ask-user (working tree, equal to f069470cd) | lab default | PASS | Steps 1-3 green. 1: no-task input card, reply names Valparaiso. 2: writer's own question (asked after it started), answered "playful", task completed with a playful tagline. 3: researcher held at filing, answered Patagonia, task completed citing it |
| 2026-12-18 | fix-3300-ask-user (working tree, equal to f069470cd) | lab default | FAIL (control `no-ask-user`, as required) | Steps 1, 2 and 3 each: "one Inbox card · wanted exactly one, the Inbox gained 0" |
| 2026-12-18 | fix-3300-ask-user 644a127dc | lab default | PASS | Re-run on the committed branch. Region Scandinavia this time; all three tasks/replies named the answer |
