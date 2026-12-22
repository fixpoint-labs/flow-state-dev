# shift-manager › it sends a turn into a seat session

**Issue:** FIX-1690

**Outcome:** A person types a line to a worker in Shift Manager: in a task's composer, or as a reply under an ask in Inbox. The line lands in that worker's session, and Shift Manager says *delivered* only once it is there. A line typed into a task that is running is a steer (FIX-2086): the coding run that was working stops, and the same request starts the next run in the same coding session with the line. No attempt is used.

**Input:** two Labs, each served by Shift Manager's command.

- DevTeam's own tree and `openLab`, configured by `lab/fsdev.config.mts`. The coder's harness slot holds this goal's recording harness (`lab/recording-harness.mts`). There is no model: the EM worker's turn is scripted to answer any line with one fixed sentence. Every run writes down what it was handed and holds until it is stopped. Its abort ends the run at once, so the lab sets DevTeam's `stopsOnAbort`: a steer stops the running run. At boot the Lab files two rows (`lab/rows.mts`) through the EM worker's own `file` action, on its own session's board, which starts both on the coder, so the coder has two running tasks. The store is a SQLite file. DevTeam raises the EM worker's ask, as its own config does.
- The fixture Lab under `lab/asker/`: one seat whose kind asks a person, and whose `message` door says what it heard.

**Signal:** each failure is tagged `[<route>] <leg>`. A fresh token is typed for each route.

- **delivered**: the run session the task links to holds a user message item with the token. The moment the composer first reads *delivered*, the check reads the store, and the item must already be there. Read again once the next run has started, the task's run link still names that session and that request.
- **stopped**: the run that was running ended for the line, not its request: once the next run is recorded, the attempt's request still reads `in_progress` through the flow that owns its session.
- **continued**: the harness's own record on disk has a next run whose prompt holds the token, and whose resume id equals the coding session the row's previous run named. (A steer's run is handed the steer alone, with no row line; the resume id ties it to the row.)
- **standing**: the stored row's attempts and retry standing (`attempts − abandonments`) are unchanged: the line used no attempt.
- **only that**: the line reaches the task it was typed on, not the coder's other running task.
- **em door**: on DevTeam's EM ask, Inbox's reply is a user item in the EM's own session, and the EM answers there with its scripted sentence. (Every worker flow has a door since FIX-1789, the EM's included; before it, this leg graded a disabled reply. Since the DevTeam conversion the EM's door is a model turn, which this Lab scripts so the goal stays model-free.)
- **heard**: on the fixture seat's ask, Inbox's reply is a user item in the ask's own session, the seat says *Heard: <token>* there, and Inbox then draws the reply under the ask as the person's own, read back from that session.
- **reach**: the pages throw nothing.

Routes: **task composer** (the first row, reached from Tasks by clicking), **Inbox, EM door** and **Inbox reply**.

The **@coder** route and its **picker** leg are gone (FIX-1792 P4). Their whole subject was the composer of a workstream that was a shared task list, and that level of Shift Manager is removed with no successor: no screen offers `@worker` with a choice of tasks. The second row stays so **only that** can fail.

**Anti-game:** the check never reads Shift Manager's state.
- Its oracles are the stores and the harness's record:
  - each Lab's store, read through its routes with the check's own requests;
  - DevTeam's store file, for the retry counters, which the board's browser view doesn't carry;
  - the file the harness appends each attempt to.
- The resume id and the prompt come from what the harness was handed, not from the manager's record of it.
- Tokens are fresh every run.
- *Delivered* is graded at the instant it is drawn, not after the fact.

**Model:** n/a (the recording harness).

**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/shift-manager/it-sends-a-turn-into-a-worker-session/run.mts`

**Controls** (`--list` prints them; each failure is tagged `<route>:<leg>`, so the composer's is `task composer:delivered`):

- `GOAL_CONTROL=optimistic-turn`: Shift Manager is rebuilt with `src/lib/deliver.ts` (the send path since FIX-2776) swapped for `controls/optimistic-turn.ts`. It reports a line delivered without calling the door. Must fail at **delivered**. **continued**, **em door** and **heard** go red with it, and the fixture seat's reply is red at **delivered** too: nothing reaches any session. The build fails if the swap never fired.
- `GOAL_CONTROL=fresh-session`: the harness drops the resume id it is offered, so every attempt starts a new coding session. Must fail at **continued**, naming the resume id.

**Before-state:** `GOAL_PAGES=<dir>` serves pages built elsewhere instead of building them. Pages built before the composers existed fail every route.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-10-01 | 829c2c2dd+wip (lab) | n/a | FAIL (before-state, expected) | Pages built from the `door` branch (e39b696c3), whose composers were still disabled. Every route fails. The task composer never enables, `@coder` asks nothing, and Inbox shows no reply box. |
| 2026-10-01 | 829c2c2dd+wip (lab) | n/a | PASS | Task composer on turn-1 and `@coder` on turn-2 (chosen from two): each was *delivered* with the line already held, the attempt's request `aborted`, the next attempt resumed the previous attempt's coding session with the line, and standing went 1 → 1 (attempts 2, 1 turn re-entry). EM ask: the reply is disabled, "eng.em takes no message. Answer its ask with Approve or Reject." Fixture ask: the reply was delivered into the ask's session, and the seat heard it. |
| 2026-10-01 | 829c2c2dd+wip (lab) | n/a | FAIL (control `optimistic-turn`, expected) | **delivered** on all three sending routes: *delivered* was drawn while the session held no line. Nothing downstream happened either: the request stayed `in_progress`, there was no next attempt, and the seat heard nothing. |
| 2026-10-01 | 829c2c2dd+wip (lab) | n/a | FAIL (control `fresh-session`, expected) | Only **continued**, on both coding routes: "the next attempt resumed nothing (the resume id), wanted the previous attempt's session sess_turn_goal_…". |
| 2026-10-01 | 829c2c2dd+wip (lab) | n/a | FAIL (planted, expected) | With the turn re-entry not counted (`unparkPatch` planted, then restored), only **standing** fails, on both coding routes: 1 → 2. |
| 2026-10-01 | caf8e92ea+wip (review round) | n/a | PASS | After the shared send state, the tail read and the unconfirmed outcome: both coding routes delivered with the line held, request `aborted`, same coding session resumed, standing 1 → 1; EM reply disabled; fixture reply heard. `optimistic-turn` FAILS at **delivered** on all three routes; `fresh-session` FAILS only at **continued**. |
| 2026-10-01 | f7c87dc2c+wip (door fix: the drain runs in the claiming session) | n/a | PASS | Both coding routes delivered with the line held, and once the next attempt linked, the task still named the session the line went into. Request `aborted`, same coding session resumed, standing 1 → 1. EM reply disabled; fixture reply heard. Planted control (the door drains in the run's own session): FAILS only at **delivered**, on both coding routes ("after delivery the task links session dsx_…, not dsx_… where the line was delivered"). `optimistic-turn` FAILS at **delivered** on all three routes; `fresh-session` FAILS only at **continued**. |
| 2026-10-01 | 475b3cd4b (feat/FIX-1649-shift-manager) | n/a | PASS | After the rename to Shift Manager. DevTeam served from `packages/shift-manager/teams/devteam`; the pages carry the boot-shift code, unset in this run. |
| 2026-10-02 | feat/FIX-1737-d-inbox-tasks-roster (pre-PR) | n/a | PASS | **heard** now also requires Inbox to draw the reply under the ask, read back from the ask's session: drawn. Both coding routes delivered with the line held, request `aborted`, same coding session resumed, standing 1 → 1; EM reply disabled. |
| 2026-10-02 | feat/FIX-1737-d-inbox-tasks-roster (pre-PR), `GOAL_CONTROL=optimistic-turn` | n/a | FAIL (expected) | **delivered** on the sending routes, and on the Inbox reply **heard** now also names the reply never drawn under the ask. |
| 2026-10-09 | fix/closure-children-one-copy (main 57d2c10e9) | n/a | PASS | The asker Lab builds an installation and registers one copy of `asker`, and the ask is raised in a session on `asker` naming `desk.asker` (FIX-1788 P4). Before, the asker config failed to load: "installation.workerFlows is not a function". `optimistic-turn` FAILs at **delivered**; `fresh-session` only at **continued**. |
| 2026-10-09 | `fix/FIX-1792-p1` on fix/closure-children-one-copy 55e02d269, uncommitted | n/a | PASS | FIX-1792 P1: the asker Lab's `front` is a coordinator `WORKER.md` (`delegates: [desk.asker]`, `routing: everyone`), its config registers Workforce's `coordinator` flow and writes the inventory from a flow of its own, and the check finds the asker by its flow rather than as the tree's first worker. Every route delivered; the Inbox reply on `desk.asker` was heard in the ask's session. `optimistic-turn` FAILs at **delivered** (and what follows from no delivery: stopped, continued, standing, em door, heard); `fresh-session` only at **continued**. |
| 2026-10-11 | FIX-1792 P4 on 617aeabb + uncommitted | n/a | FAIL | The check as it stood, on HEAD: `SyntaxError: The requested module '@flow-state-dev/workforce' does not provide an export named` the mailbox board helper. Its Lab also read the roster's removed mailbox list and the removed DevTeam board and notify modules. |
| 2026-10-11 | FIX-1792 P4 on 617aeabb + uncommitted | n/a | PASS | Converted: rows filed through the EM's `file` action on its own session's board (no drain: the held attempts never settle), the coder read as the EM's first delegate on the coder kind, rows read through the EM's conversation and found by their goal (the board mints ids), retry counters read from the lab user's `tasks/<topic>`, and the EM's turn scripted. Task composer: delivered with the line held, request `aborted`, the next attempt resumed the same coding session, standing 1 → 1 (attempts 2, 1 turn re-entry), the other task's session never held the line. EM door delivered into `s_eng_em` and answered; fixture reply heard. |
| 2026-10-11 | FIX-1792 P4 on 617aeabb + uncommitted (controls) | n/a | FAIL (expected) | `fresh-session`: only **continued** ("resumed nothing (the resume id)"). `optimistic-turn`: **delivered** on all three routes, and what follows from no delivery (stopped, continued, standing, em door, heard). **only that** has no named control. |
| 2026-10-28 | main 0c9eb57 + #4102 | n/a | FAIL (before) | Task composer: `stopped` (request `in_progress`, not `aborted`), `continued`, `standing`, `delivered` after. The door steers since FIX-2086 and DevTeam's coder never stopped a run for a steer, so the held run never took it. `em door` failed too: FIX-2299 (FIX-2293) |
| 2026-10-28 | fix/FIX-2293 on #4102, with #4132 (FIX-2299) applied | n/a | PASS | Composer legs graded as a steer: same request `in_progress`, next run resumed the previous session with the line, attempts 1 → 1, link unchanged. EM door answered |
| 2026-10-28 | same (controls) | n/a | FAIL (expected) | `fresh-session`: only **continued** ("resumed nothing (the resume id)"). `optimistic-turn`: **delivered** on every route, with continued/em door/heard following |
| 2026-11-13 | claude/fix-2627-impl-e-b2 (the workforce kit) | n/a | PASS | The asker Lab installs the workforce kit with `asker` and `coordinator` in its slot. *"Shift Manager built with Vite and served by its command over DevTeam (recording harness) and the fixture asker; each line typed in Chromium and graded against the store and the harness's own record."* |
| 2026-11-13 | claude/fix-2627-impl-e-b2 (the workforce kit) | n/a | FAIL (expected) | `fresh-session`: **continued**, *"[task composer] continued: the next run resumed nothing (the resume id), wanted the previous run's session sess_turn_goal_bce02bdc"* |
| 2026-11-13 | claude/fix-2627-impl-e-b2 (the workforce kit) | n/a | FAIL (expected) | `optimistic-turn`: **delivered**, *"[task composer] delivered: the composer read delivered while dsx_e51d5dce… held no user item with the line"* |
