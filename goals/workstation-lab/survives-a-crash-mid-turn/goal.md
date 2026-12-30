# workstation-lab › survives a crash mid-turn

**Issue:** FIX-2407

**Outcome:** Someone runs the Workstation lab under `fsdev dev`, and every save restarts the host. When the host dies while a coding task is running and is served again on the same store, the conversation with Lead is still there, the cut turn is listed as interrupted, and the coding task carries on by itself on a new attempt or ends with its reason. That is the lab's own claim (`host.mts`: "a restart keeps every conversation").

**Input:** `flow-state start` over a scratch git repository holding one commit, as its folder (its store in `.flow-state/data/workstation/`). The person says one line to Lead, then files one coding task for `teammates.cursor` through the conversation's `createTask_tasks`. **Held out:** the code word in the line is fresh per run, and nothing in the lab names the task.

**Signal:** the coding workers run on the lab's goal-only scripted harness (`GOAL_HARNESS=stub`, harness-manager's `harnessStub`), its five steps 30 s apart (`GOAL_HARNESS_STEP_MS`), so its run is still going when the host is killed. The goal kills only after it reads the task `in_progress` and its run session holding an `in_progress` request, never on a timer. The crash is `crashAndRestart`: SIGKILL to the whole process group, checked gone, then the lab served again on the same store. Then, through the public client only:

- `conversation`: the conversation lists the person's message holding the code word, and both earlier requests (the turn and the filing).
- `cut-turn`: within 150 s, `requests.interrupted()` lists the coding run's request, and its status does not read as running.
- `task`: within 240 s (the board's two-minute lease, plus a sweep), the task's row reads a later attempt than before the kill, or an ending with a reason. The row is read with the board's `listTasks_tasks` read, which stores nothing and touches no board.

**Anti-game:** every read goes through `@flow-state-dev/client`. A fresh store fails `conversation`. A group member left alive fails the crash itself (`crashAndRestart` throws; proven once in Shift Manager's `every-stop-is-one-inbox-item`, `wrapper-kill`). A row still on its first attempt, or ended with no reason, fails `task`. The lease and the sweep are the board's and the engine's own.

**Model:** real, for the person's turn: the lab's default, `openai/gpt-6-luna`. The coding run is scripted.

**Shared:** the lab's boot is `goals/workstation-lab/lab.mts`; the reads are `goals/lib/crash-reads.mts`.

**Run:** `pnpm tsx goals/workstation-lab/survives-a-crash-mid-turn/run.mts`. It needs `AI_GATEWAY_API_KEY` and the lab's pages built (`pnpm --filter @flow-state-dev/workstation build`).

**Controls:** on the same command:

- `GOAL_CONTROL=fresh-store`: the folder's `.flow-state/data/workstation/` is moved aside before the second serve, so it starts on a new store. `conversation` must FAIL; `cut-turn` and `task` may go red with it (they read the conversation the fresh store lost).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-03 | 9f53530 on 1b5ce5a | openai/gpt-6-luna (the turn), scripted harness | control `fresh-store`: FAIL as required | `conversation`: the conversation is 404 on the fresh store (and so `cut-turn` lists nothing, `task` is 404) |
| 2026-11-03 | same | same | PASS | Killed with the task on attempt 1, its run request `in_progress`. After the restart: conversation kept with both earlier requests; the run request listed interrupted and not running; the task re-claimed by itself onto attempt 2 about 2 min later |
