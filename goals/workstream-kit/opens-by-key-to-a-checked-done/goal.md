# workstream-kit › it opens by key to a checked done

**Issue:** FIX-3309
**Outcome:** An app opens a workstream by key from its own event. It runs milestone by milestone to a done that only a judge or the person gives, anyone in the organization reads where it stands, and only its owner can change it.
**Input:** `fixtures/input.json` (three milestones, the review loop capped at one round) and `fixtures/cap-two.json` (other milestone names, other verdict names, a cap of two). Held-out: the config is built from the fixture (its milestone names, the cap, the event the last judge says done on, the person's verdict), and every assertion reads those values back from the fixture. Both must pass.
**Signal:** the real engine and HTTP routes in process (`createInProcessFetch`), on durable in-memory stores, with the kit installed by `createFlowState({ kits })`. Alice's `recorder` flow opens workstreams with `openWorkstream` (the app's own event); bob is a second user in the same organization.
- **a:** a repeat open lands on the same session, adopted (`a:same-session`), and runs no judge (`a:repeat-runs-no-judge`, by a count of judge runs); two opens of one key at once run one opening turn (`a:concurrent-one-turn`); an open whose enqueue the request store refused (`dispatch-rejected`) leaves its session born, and the retry runs the opening turn once (`a:retry-runs-turn`); the same key from a second recording session is a second workstream (`a:second-session-own`); the session store lists exactly one workstream session per key per recording session (`a:one-session-per-key`).
- **b:** at its cap the workstream stops for the person, the stop the engine lists for a user (`b:asks-at-cap`), and bob reads that question in the entry before alice answers (`b:question-readable`); an event sent while it is asked is kept, not judged (`b:event-kept`); a finish then is refused (`b:finish-refused`); bob's upsert of alice's entry is refused and the entry is unchanged (`b:write-refused`); alice's answer through the answer route moves it on, and the kept event is judged after it (`b:answer-moves-on`); every read bob made before the answer says open, and done appears right after the last judge's verdict (`b:done-only-after-verdict`); bob's read of the history shows every milestone entered (`b:milestones-readable`).

**Anti-game:** no assertion reads the flow's own view or the dispatch handle's claim beyond where it landed: progress is what bob reads through `GET /api/flows/resources/org/<pattern>/entries`, sessions are the session store's own list, and "ran once" is a count each scripted block keeps of its own runs, by session. The person's answer goes through the public answer route with the stop the engine listed. The failed enqueue is a real refusal from the request store, not a skipped call.
**Model:** n/a. The act and judge blocks are scripted; the path under test is the kit, keyed dispatch, the stop for a person and the entry.
**Run:** `pnpm tsx goals/workstream-kit/opens-by-key-to-a-checked-done/run.mts`, and again with `GOAL_FIXTURE=cap-two.json` (unset `FSDEV_*` first).
**Controls:**
- `GOAL_CONTROL=finish-writes-done` patches `finish` to write done itself: must fail `b:done-only-after-verdict`. Also red, as documented: `b:finish-refused` (it isn't refused), `b:answer-moves-on` (the answer finds it already done, question still set) and `b:milestones-readable` (it never entered the last milestone).
- Today's `main`: the package has no kit, so the check can't open a workstream at all.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
