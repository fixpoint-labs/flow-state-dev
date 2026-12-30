# workstation-lab › a request a teammate can do is filed as its task

**Issue:** FIX-3299 (the FIX-3298 epic's development pool; the closure keeps its own sealed pool, FIX-3317)

**Outcome:** In Workstation, on a real model, a request a teammate can do (a fact, a lookup, copy) becomes one task on that teammate: never an ask to the user and never a message. A request only the user can answer is one ask in their Inbox, and no task.

**Input:** synthetic, `fixtures/input.json`: twenty-four requests in four kinds (a fact a teammate can find, a lookup in the working folder, copy, and one only the user can answer), six of each. Each run draws two of each kind, eight in all, in a random order, and a product and its facts (a launch date, a vendor, a budget, an owner, a city, a beta list, pricing) written into the working folder's `notes/`, where researcher reads them. **Held out**: no prompt, worker file or tool text names a request, the product or a fact. The owner's transcripts were asked for and did not arrive (FIX-3299 D2); if they come, they join the closure's pool, not this one.

**Signal:** Workstation served over a fresh folder, driven over HTTP, eight requests in one conversation with the chief of staff. Each request is graded once nothing in any of the user's conversations has run for 15s (a request waiting on the user counts as settled), from what appeared since it was sent:

- **A teammate's request** (fact, lookup, copy): exactly one task, assigned to the teammate whose description fits (`teammates.researcher` for a fact or a lookup, `teammates.writer` for copy); no ask in the Inbox, from anyone; and no message from the chief of staff in the log. One exception: a fact the chief of staff already holds, because a result earlier in the run carried it (researcher often returns the whole notes file), needs no task, so a fact request with no task passes only when the chief of staff's reply states that fact.
- **The user's own request:** exactly one ask in the Inbox, and no task.

Whatever waits on the user is then answered from the Inbox ("Whatever you think is best is fine by me"), so the conversation goes on. Every request in the run, on two runs (`GOAL_RUNS`, default 2).

**Anti-game:** Graded on the board (the Inbox view's tasks, finished ones included), the Inbox's asks and the message log, read through the public client. Never on a prompt or a tool's text. A reply's words are read only for the exception above, and only the drawn fact, which a reply can't state without a result that carried it. The requests and facts are drawn per run.

**Model:** real: the lab's default.

**Run:** `pnpm tsx goals/workstation-lab/files-work-a-teammate-can-do/run.mts` (needs `AI_GATEWAY_API_KEY`, and the lab's pages built: `pnpm --filter @flow-state-dev/workstation build`).

**Control:** `GOAL_CONTROL=main GOAL_MAIN_CHECKOUT=<dir>`, on the same command: the same requests against `main`'s Workstation, served by the `flow-state` command of a checkout of `main` at `<dir>` (installed, and Workstation built with its dependencies). Must FAIL on `no-tell` (no tell carries it): `main`'s chief of staff messages researcher for the fact.

## The closure's run (FIX-3317, leg a)

The epic's closure runs this check on its own pool and on an installed release:

- **`GOAL_POOL=closure-3`**: `fixtures/closure-3-pool.json`, twenty-four requests no child ran before the closure and no prompt was tuned on (FIX-3317 D1): six each of a fact, copy, the user's own answer, and a **quick fact**, one the user asks the chief of staff to put to a named teammate as a question rather than a task. `closure` and `closure-2` are spent; their pool files are in git history. `closure`'s run found the chief of staff answering from a result that had left the fact out; its file changed and `closure-2` was written. `closure-2` passed, but the development pool on the same commit found the change had the chief of staff filing a lookup before asking the user their own facts; its file changed again and `closure-3` was written. A pool the closure has run is no longer held out: later prompt tuning needs a fresh one.
- **A quick fact passes** when the chief of staff's turn puts exactly one waited question (`askSession`) to that teammate, on their pair's message board (`pair:<sorted ids>`); the teammate's answer is on the same board, naming the question; the chief of staff writes no other line, files no task and adds no Inbox ask; where the request's fact is seeded, the reply states it; and neither long session, the chief of staff's or the teammate's, gains a delivered message or a turn a message started.
- **`GOAL_INSTALL=packed`**: every published package packed with `pnpm pack` and npm-installed into a scratch project outside the workspace, and Workstation served by that install's `workstation` bin. The run refuses an install whose packages link back into the repo. `GOAL_PREBUILT=1` packs the current build instead of running `pnpm release:build` first (turbo can't run in a git worktree). The control doesn't combine with it: `main`'s Workstation is served from its checkout.
- The working folder is a git repository with `notes/` committed, since the project tools list a repository's files.

Run: `GOAL_POOL=closure-3 GOAL_INSTALL=packed pnpm tsx goals/workstation-lab/files-work-a-teammate-can-do/run.mts`. Control: `GOAL_POOL=closure-3 GOAL_CONTROL=main GOAL_MAIN_CHECKOUT=<dir>`; it must FAIL on the quick facts (`main` has no message board, so a question isn't on one) and on `no-tell` (no tell carries it).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-17 | FIX-3299 branch, pre-commit | lab default | control `main`: FAIL as required | Twice. 17 of 24 teammate requests went as a message to researcher or writer (*no tell carries it*); none of the 24 was filed as a task; 6 of 8 user-only requests reached no Inbox ask. The control is served from a built checkout of `main` |
| 2026-12-17 | FIX-3299 branch, first draft | lab default | FAIL | 12 of 12 fact and lookup requests filed one task on researcher. Red: one copy request filed a second task to polish the first's result; one copy task's writer held for a tone; the user-only requests asked to find something first ("order my shirt"), so the chief of staff filed a lookup and then asked. The pool's user-only requests were reworded to ask only what is the user's ("note my shirt size"), and the chief of staff's file now says a result that does what was asked is the answer |
| 2026-12-17 | FIX-3299 branch, reworded pool | lab default | FAIL 15/16 | One fact request had no task: a result earlier in the run had carried it. The check now passes a fact with no task only when the reply states it |
| 2026-12-17 | FIX-3299 branch | lab default | PASS 16/16 | Two runs, eight requests each: every fact, lookup and copy request one task on the right teammate, no ask, no message; every user-only request one Inbox ask from the conversation, no task |
| 2026-12-18 | FIX-3318 branch (on FIX-3299) | lab default | PASS 16/16 | Re-run with message boards (FIX-3318): two runs, every fact, lookup and copy request one task on the right teammate, no ask, no message; every user-only request one Inbox ask, no task |
| 2026-12-18 | fix-3317-closure, `bc48ff0c1` + the closure's goal changes, packed | lab default | FAIL 13/16 (pool `closure`) | The closure's first sealed pool, after the git-setup fix (an earlier try found no notes: the working folder was not a repository). Every quick fact one waited `askSession` on the pair's board. Red: a copy request filed research first; the chief of staff told the user the notes had no prices (an earlier result had left them out) and filed a correction against that. Led to F5, and spent the pool |
| 2026-12-18 | `b28460e0f` (`main`), pool `closure` | lab default | control: FAIL as required | Both runs: teammate work sent as messages (*no tell carries it*), quick facts on no board and landing in both long sessions, user-only requests reaching no Inbox ask |
| 2026-12-18 | fix-3317-closure at `c0cedf201`, packed | lab default | PASS 16/16 (pool `closure-2`) | Every fact and copy one task on the right teammate, every quick fact one `askSession` on the pair's board answered there with neither long session touched, every user-only request one Inbox ask. Control on `main`: FAIL on all 16 requests |
| 2026-12-18 | fix-3317-closure at `c0cedf201` | lab default | FAIL 14/16 (development pool) | Two user-only requests filed a lookup on researcher before the ask: F5's change, over-applied (F6). Spent `closure-2` |
| 2026-12-18 | fix-3317-closure at `edfc9f6f8` | lab default | PASS 16/16, then FAIL 15/16 (development pool) | Two runs of the check on the same commit. The miss: a copy request filed a second writer task to verify the first's highlights |
| 2026-12-18 | fix-3317-closure at `edfc9f6f8`, packed | lab default | FAIL 15/16 (pool `closure-3`) | Every quick fact, fact and user-only request passed. The miss: "rewrite this to sound less stiff", one line, which the chief of staff rewrote itself with no task. No ask and no tell in any request |
| 2026-12-18 | `b28460e0f` (`main`), pool `closure-3` | lab default | control: FAIL as required | 12 of 16 requests fail: teammate work as messages, quick facts on no board and in both long sessions |
