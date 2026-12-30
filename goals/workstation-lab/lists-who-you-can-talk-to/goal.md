# workstation-lab › it lists who you can talk to

**Issue:** FIX-3349.

**Outcome:** A worker says how apps offer it (`userSession`: `ongoing`, `as-needed` or `none`), and Workstation lists by it. The setting refuses nothing: a session opens with any worker, a `none` worker answers in one, and it still does the tasks it is given.

**Input:** `fixtures/input.json`: two folders of four workers each, with different ids, names, places in the folder and wordings of the task. One worker is `ongoing`, one `as-needed` (said in one folder, left out in the other), one `none`, and one a coder, whose file says nothing about it. **Held out:** the second folder. No worker's id or name is in Workstation's code.

**Signal:** `flow-state start` over each folder, its page in a real browser, the coding agents scripted.

- `list`: the page's list has the `ongoing` and the `as-needed` worker (`list:offered`) and neither the `none` one nor the coder (`list:background`). Of the built-in team, Plugin Manager is listed and Plugin Builder, on the same flow, isn't (`list:built-in`).
- `open`: two sessions opened with each worker by the plain API client, naming the worker by id. All eight are in the session store, each under its worker (`open:stored`).
- `talk`: a message to each worker's second session is answered with the word it asks for (`talk:answered`), except the coder's, whose own flow takes your message only once a task has started there (`talk:coder`).
- `task`: the `ongoing` worker is asked to file a task on the `none` one, and it ends done (`task:done`).

3 runs of each folder (`GOAL_RUNS`, default 3).

**Anti-game:** The roster's field is never read in place of the page. No session is opened through `startSession` or `ensureWorkerSession`, which could pick a session for you and hide a server that refuses.

**Model:** real, `openai/gpt-6-luna` (Workstation's default), for the messages and the task.

**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/lists-who-you-can-talk-to/run.mts`. It needs `AI_GATEWAY_API_KEY` and the pages built (`pnpm --filter @flow-state-dev/workstation build`).

**Controls:** on the same command, one run each.

| Control | Perturbs | Must fail |
|---|---|---|
| `ignore-user-session` | the roster says `as-needed` for every worker | `list:background`, `list:built-in`: all four are listed |
| `refuse-open` | the server refuses to open a session with a `none` worker | `open:stored` |
| `refuse-message` | the session opens, but the worker's door refuses a `none` worker's message | `talk:answered` |

`list:offered`, `talk:coder` and `task:done` have no control of their own. They were seen red by breaking the fixture: the `ongoing` worker made `none`, the coder put on the agent flow, and a message that asks for no task.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | FIX-3349 branch @ 9c27ccc92 | lab default | PASS (3 runs on each folder, 6 graded per leg) | *list*: the lead and each `ongoing` worker listed, the `as-needed` ones too, the `none` ones and Plugin Builder not. *open*: a session opens on every worker, `none` included. *talk*: the ongoing and the `none` worker both answer with the drawn word. *task*: the `none` worker's task ends done. The coder's own talk turn fails, with no coding task behind it, and is graded only on being sent |
| 2026-12-23 | same | lab default | control `ignore-user-session`: FAIL as required | `list:background` and `list:built-in` only |
| 2026-12-23 | same | lab default | control `refuse-open`: FAIL as required | `open:stored` only |
| 2026-12-23 | same | lab default | control `refuse-message`: FAIL as required | `talk:answered` only |
| 2026-12-30 | FIX-3460 (pre-push) | lab default | PASS (leg list only, 1 run on each folder) | Ines and Bram are now under *Sessions*; the `none` workers and Plugin Builder in neither list |
