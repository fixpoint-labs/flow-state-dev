# workstation-lab › keeps several sessions with a teammate

**Issue:** FIX-3168
**Outcome:** A person keeps several sessions with one teammate. Each has its own history and a name, can be found again whether closed or not, and says when something in it waits on them. A direct report stays one conversation.
**Input:** `fixtures/`: a folder with an `as-needed` worker (Mira, under *Sessions*) and an `ongoing` one (Otto, under *Direct Reports*), and the plugin `quay-crew` (packed and added through the real `add`) with an `as-needed` one (Pia). Every line, name, task and remembered fact carries a word made for that run. The scripted model (`lab.config.mts`) answers each line, files a task with the teammate's own `createTask`, names a session by a rule of its own, and asks from that task with the worker's own `askUser` once the run lets it. Held-out: other names and counts must pass too.
**Signal:**
- `a:apart`: two sessions started with one teammate each draw only their own lines. After a reload, the model's input in each holds that session's earlier words and none of the other's or of *Main*'s, while what it was told to remember in the first is in the second's. For Mira and Pia.
- `a:switched`: the composer's menu starts a session and moves between two, and the next line's input has the history of the one it names.
- `a:named`: a session stays unnamed after a greeting and takes the name the server's title model gives it after a line that says what it is about; a name you type holds after two more lines and a reload. For Mira and Pia.
- `a:pinned`: two of Mira's sessions, pinned from the list, are both on the rail after a reload, and each pin opens its own.
- `a:found`: with 12 open sessions the list is short, *Show all* lists 12 with *Main* first, and the oldest opens from it and from ⌘K. A closed one leaves the list, still after a reload, opens from ⌘K with its line there, and is listed again after the next line. For Mira and Pia.
- `a:waits`: a task that asks, filed in a session that isn't open and then in one closed since, marks that session and Mira and nothing else. Picking the session shows the task; answering it clears both marks.
- `a:linked`: that task's address, in a new window, opens the session that filed it, open or closed.
- `a:direct`: Otto has no list, no menu and no *New session*. Mira, moved to *Direct Reports* with *Edit*, still opens a session it had from its menu, which has no *New session*.

**Anti-game:** Every step goes through the page in headless Chromium, never a client. Whose history a session has is read from what the model was handed, not from which lines are drawn. Words are new on each run. The model inputs read are floored with `tell.over`.
**Model:** scripted
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/keeps-several-sessions-with-a-teammate/run.mts`
**Controls:**
- `GOAL_CONTROL=one-conversation`: *New session* opens the teammate's one conversation, as before. Must fail `a:apart` and `a:switched`; the rest have no second session to be about and may fail with them.
- `GOAL_CONTROL=name-from-latest-line`: every line renames its session. Must fail `a:named`.
- `GOAL_CONTROL=pins-the-teammate`: a session's *Pin* pins its teammate. Must fail `a:pinned`.
- `GOAL_CONTROL=latest-few`: only the latest few are listed, *Show all* or not. Must fail `a:found`.
- `GOAL_CONTROL=close-deletes`: *Close* deletes the session. Must fail `a:found`; `a:waits` and `a:linked` lose their closed session too.
- `GOAL_CONTROL=watch-only-main`: only the main session's waits are marked. Must fail `a:waits`; the closed session never comes back to the list, so `a:linked` has no address for it.
- `GOAL_CONTROL=link-opens-main`: a task's address opens the main session. Must fail `a:linked`.
- `GOAL_CONTROL=sessions-for-everyone`: a direct report offers sessions too. Must fail `a:direct`.

Not here yet: a thread started from a direct report's reply gives it the menu, and closing that thread closes it there too. It lands with whichever of this and the Threads plugin merges second.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-30 | FIX-3168 (pre-push) | scripted | PASS | all seven signals |
| 2026-12-30 | FIX-3168 (pre-push) | scripted | FAIL (expected) | `one-conversation`: a:apart and a:switched, and with them the other five |
| 2026-12-30 | FIX-3168 (pre-push) | scripted | FAIL (expected) | `name-from-latest-line`: a:named only |
| 2026-12-30 | FIX-3168 (pre-push) | scripted | FAIL (expected) | `latest-few`: a:found only |
| 2026-12-30 | FIX-3168 (pre-push) | scripted | FAIL (expected) | `close-deletes`: a:found, and with it a:waits and a:linked |
| 2026-12-30 | FIX-3168 (pre-push) | scripted | FAIL (expected) | `watch-only-main`: a:waits, and with it a:linked |
| 2026-12-30 | FIX-3168 (pre-push) | scripted | FAIL (expected) | `link-opens-main`: a:linked only |
| 2026-12-30 | FIX-3168 (pre-push) | scripted | FAIL (expected) | `sessions-for-everyone`: a:direct only |
| 2026-12-30 | FIX-3168 (pre-push) | scripted | PASS | all eight signals, with names written by the title model and pinned sessions |
| 2026-12-30 | FIX-3168 (pre-push) | scripted | FAIL (expected) | `pins-the-teammate`: a:pinned only |
| 2026-12-30 | FIX-3168 (pre-push) | scripted | FAIL (expected) | `name-from-latest-line`, now a page that renames after each line: a:named only |
| 2026-12-30 | FIX-3168 (pre-push) | scripted | PASS | all eight signals, with names as topics |
