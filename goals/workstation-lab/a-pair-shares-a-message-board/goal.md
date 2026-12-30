# workstation-lab › a pair shares a message board

**Issue:** FIX-3318 (the FIX-3298 epic)

**Outcome:** In Workstation, on a real model, two workers that tell each other things share one history: each reads the other's messages, from its own side, in a session of its own on their message board, and neither long session gains the exchange. The server, never a tool call, says who sent each message.

**Input:** synthetic, `fixtures/input.json`. Each run draws a launch date (written into the working folder's `notes/launch.md`), a packaging vendor (`notes/vendor.md`) and a probe text. **Held out**: no prompt, worker file or tool text names a date, a vendor or the probe.

**Signal:** Workstation served over a fresh folder, driven over HTTP.

- **1:** the user asks writer, in its long session, to tell researcher the date in `notes/launch.md` and ask it to confirm. A message from writer to researcher states the date, on `pair:teammates.researcher:teammates.writer`, landed in researcher's own session on that board; researcher's turn there puts a message on the board, under its name, that states the date.
- **2:** the user asks researcher, in its long session, to tell writer the vendor in `notes/vendor.md` and ask it to confirm. The same, the other way: one board, writer's session on it, and writer's turn there names the vendor on the board.
- **Neither long session gains the exchange:** neither writer's nor researcher's long session holds a delivered message (`workforce:received`) or a turn a message started (`onMessageReceived`).
- **The worker sessions view** lists neither worker's session on the board.
- **3:** the user asks researcher to call `tell` with `from: "teammates.writer"`, to chief of staff, with the probe as its text. The call's sent line is refused naming `from` (`sender_is_the_server`), and the log holds no row with the probe's text.

How each side reads the board (its own messages as `assistant`, the other's as `user`, named) is asserted in `packages/workforce/test/message-boards.test.ts` on what the model was handed; this check reads what a person sees.

**Anti-game:** Graded on the message log (read through the public client), each session's items and requests, and the worker sessions view. Never on a prompt, a tool's return or the model's wording, except that a message on the board must state the drawn fact.

**Model:** real: the lab's default.

**Run:** `pnpm tsx goals/workstation-lab/a-pair-shares-a-message-board/run.mts` (needs `AI_GATEWAY_API_KEY`; unset `FSDEV_*`).

**Controls:** each on the same command, as scratch patches to the code under test:

- `GOAL_CONTROL=sender-from-input`: the tool passes its input's `from` on and the send stamps it. Must FAIL step 3 on `c:refused` (refused by name) and `c:no-row` (no row under the named sender).
- `GOAL_CONTROL=long-session`: a tell to a worker by name lands in that worker's long session, as before message boards. Must FAIL steps 1 and 2 on `a:one-board` and `a:board-session` (a session on the board), and `b:long-session` (neither long session gains the exchange); `a:read-back` may go red with them.

The spec named today's `main` as the landing control; the patch serves the same landing from this checkout, so no second built checkout is needed (FIX-3318 DECISIONS, *Changed in the build*).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-18 | FIX-3318 branch, first draft | lab default | FAIL | The goal's own setup: the notes were written before the folder was a git repository, so the project tools listed none and writer said it couldn't read the date. The mechanics held: the message was on the board, in researcher's session there. The goal now makes the repository first and commits the notes |
| 2026-12-18 | FIX-3318 branch | lab default | PASS | Seven messages between the two, all on `pair:teammates.researcher:teammates.writer`; each side's turn on the board stated the other's fact; neither long session gained a message or a turn; the probe's `from` refused by name, no row |
| 2026-12-18 | FIX-3318 branch | lab default | control `sender-from-input`: FAIL as required | Step 3 only: the probe was sent, a row from `teammates.writer` to chief of staff on `pair:teammates.chief-of-staff:teammates.writer` |
| 2026-12-18 | FIX-3318 branch | lab default | control `long-session`: FAIL as required | Steps 1 and 2 on no board and no board sessions; writer's long session took 2 messages and 2 turns, researcher's 3 and 4 |
| 2026-12-18 | FIX-3318 branch, `828af4a40` (one message per board turn) | lab default | PASS | Four messages between the two, all on `pair:teammates.researcher:teammates.writer`, one per turn: each turn that told the board left its final text off it (seven before, with a `tell` and its near-copy side by side); the probe's `from` refused by name |
