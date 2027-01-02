# workstation-lab › a workgroup talks on its own board

**Issue:** FIX-3311 (the FIX-3307 epic)

**Outcome:** In Workstation, on a real model, a work item's act opens a workgroup of writer, researcher and reviewer, and its members talk on one message board of their own. Each member works in a session of its own for the workgroup: a tell, a question and its answer, and a task filed for a member all land there. None of their long sessions gains any of it.

**Input:** synthetic, `fixtures/input.json`. Each run draws a launch date (`notes/launch.md`), a packaging vendor (`notes/vendor.md`) and a packaging budget (`notes/budget.md`), committed to a fresh working folder. **Held out**: no prompt, worker file or tool text names a date, a vendor or a budget. The kickoff names the tools to use (`tell`, `askSession`, a task's `target`), not what they carry.

**Signal:** Workstation served over a fresh folder with the goal's `lab.config.mts` (a work item type, `launch`, with one milestone), driven by adding an item and starting it, all over HTTP. The act calls `openWorkgroup` and starts the workgroup with a task for writer, filed by chief of staff.

- **One board with three members:** every message a member sends another from its workgroup session is on the one `workgroup:` board the item opened, and each member has a session on it. Chief of staff filed the first task from its own session and hears it settle there; if it then messages a member itself, what follows belongs on a pair's board and isn't graded.
- **Writer's tell:** a message from writer to researcher states the date.
- **Researcher's ask:** researcher puts a question to reviewer, from researcher's own workgroup session; **reviewer's answer** states the budget. All three are on the workgroup's board.
- **Researcher's turn** in its workgroup session states the date or the budget.
- **The workgroup's first task** ran in writer's workgroup session (`onTaskReceived`), and **the task for reviewer**, filed by writer with the workgroup as its target, ran in reviewer's workgroup session.
- **No long session gains a turn:** none of the three members' long sessions ran a request.
- **The worker sessions view** lists none of the three workgroup sessions.

Who may ask whom from which turn (a workgroup turn may ask unless it answers a waited question; a pair's board never may), and the refusals of `target` and of `openWorkgroup`, are asserted in `packages/workforce/test/workgroups.test.ts`; this check reads what a person sees.

**Anti-game:** Graded on the message log (read through the public client), the sessions on the board, each session's requests and the worker sessions view. Never on a prompt, a tool's return or the model's wording, except that a message must state the drawn fact.

**Model:** real: the lab's default.

**Run:** `pnpm tsx goals/workstation-lab/a-workgroup-talks-on-its-own-board/run.mts` (needs `AI_GATEWAY_API_KEY` and Workstation's pages built; unset `FSDEV_*`).

**Controls:** on the same command, as a scratch patch to the code under test:

- `GOAL_CONTROL=no-workgroup`: inside a workgroup's session, a tell or ask to a member by id goes on the pair's board, as before workgroups. Must fail `board` (*one board with three members*). `tell`, `sessions`, `ask`, `answer` and `long-sessions` may go red with it: writer's tell leaves the workgroup, so researcher is never woken in a session there, and whatever it then asks reviewer, and the answer, are off the workgroup's board too. A pair's board has no `askSession`, so the question goes unasked, and writer or chief of staff may chase it with a message addressed to researcher's long session, the only session of researcher's it is shown.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-21 | FIX-3311 branch, first draft | lab default | FAIL | The goal's own setup: it read the message log through the opener's flow, which doesn't declare it (404). Now read through a long session |
| 2026-12-21 | FIX-3311 branch | lab default | PASS | Ten messages between the three, all on one `workgroup:` board; researcher asked reviewer from its workgroup session and reviewer's answer stated the budget; reviewer's task ran in its workgroup session; no long session ran a request. Writer told researcher the date twice: see the last row |
| 2026-12-21 | FIX-3311 branch | lab default | control `no-workgroup`: FAIL as required | The members' messages on two pair boards (`researcher:writer`, `reviewer:writer`); on the pair's board researcher had no `askSession`, so it put no question to reviewer |
| 2026-12-21 | FIX-3311 branch | lab default | PASS | Seven messages, all on one `workgroup:` board. Writer's workgroup session ran two task turns: the start, and the follow-up the board files writer once reviewer's task settles (`<task>-f1`), in which writer checked back with researcher. The repeated tell in the first PASS is that follow-up, not a second start |
| 2026-12-21 | FIX-3311 branch, after the vocabulary renames | lab default | PASS | Ten messages, all on one `workgroup:` board; reviewer's workgroup session ran three task turns (writer filed it more than one check), all there; no long session ran a request |
| 2026-12-22 | FIX-3311 branch, on the goal DSL | lab default | FAIL | `board`: the check's own reach. Chief of staff heard its first task settle and messaged researcher from its own session, and what researcher then sent went on pair boards, as it should. The check graded every message between members; it now grades those sent from the workgroup's sessions |
| 2026-12-22 | FIX-3311 branch | lab default | PASS, three runs | Every message sent from the workgroup's sessions on its one board; researcher asked reviewer there and the answer stated the budget |
| 2026-12-22 | FIX-3311 branch | lab default | control `no-workgroup`: `board` red | `sessions`, `tell`, `ask` and `answer` red with it; `answer` was then missing from the control's allowed set, and is added |
| 2026-12-22 | main at d53fda2db2, `long-sessions` allowed in the control | lab default | control `no-workgroup`: held, three runs | `board`, `sessions`, `ask` and `tell` red; `long-sessions` stayed green in these three. It went red in two earlier runs, whose stores show the message to researcher's long session described under Controls |
| 2027-01-01 | FIX-3536, before its PR: the workgroup is opened by a work item's act | lab default | PASS | The members' messages all on the one board the item opened |
