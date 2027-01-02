# work-items › an item outlives its orchestrator

**Issue:** FIX-3536
**Outcome:** An item that somebody starts runs by itself from its plan to finished. Everything that says where it is stays on the item, so its run can stop, fail, restart or lose it, and the work goes on from there.
**Input:** `fixtures/input.json`: the two people and the teammates. Titles, plans, reasons, messages and how many rounds a judge wants are drawn at random on every run.
**Signal:** Workstation in this process (`../../webhook-routing/outside-text-gets-limited-tools/host.mts`), driven and read through its own routes. Each leg waits for the item to say something, and never for the run.
- **a:** pressing start twice at once makes one run, and it finishes by itself (`a:finished`, `a:one-run`).
- **b:** a judge that says *not yet* runs the milestone again with its reason (`b:told-why`), and the count is on the item (`b:counted`).
- **c:** out of rounds, it asks (`c:asks`) and says what's missing (`c:says-what`). Only the user it's for can answer (`c:only-yours`), two of the same answer count once (`c:counts-once`), an answer to an earlier question is refused (`c:old-one-refused`), and moving on keeps what was open (`c:moved-on`).
- **d:** stopped, and started again after the app restarted, it's at the same milestone and count (`d:same-place`), goes on with the next round and no new plan (`d:counts-on`), and finishes (`d:finished`).
- **e:** a takeover in the middle of a step: the second person's run works (`e:bob-has-it`), what the first run writes late changes nothing, even once its person has the item back (`e:late-write-refused`), and the item finishes for them (`e:taken-back`).
- **f:** each of 24 events is looked at with the work done once (`f:heard-each`), and the 25th finishes it (`f:acted-on`), though one task takes about twenty messages.
- **g:** a typed message makes it use its type's own tool (`g:used-its-tool`), and is refused when nobody runs the item (`g:not-running`).
- **h:** a task for a hired worker that's filed twice is there once, and the item says where (`h:filed`, `h:there-once`). One for a worker that isn't there says so on the item (`h:says-refused`).
- **i:** finished work that `accept` judges *not yet* goes back to the plan with the reason (`i:planned-again`), and then finishes (`i:then-finished`).
**Anti-game:** What the item says is read from the app's own view, and what ran is counted by the steps themselves, which know nothing of the run that called them. A run that kept its own place would pass every leg but **d**, which restarts the app, and **e**, where two runs of one person meet.
**What the run adds to Workstation:** a kit with one type, `trial`, whose steps this check scripts item by item.
**Model:** n/a. Scripted, and called only in **g** and by the teammates in **h**: how well a real one answers isn't measured here.
**Run:** `pnpm tsx goals/work-items/an-item-outlives-its-orchestrator/run.mts` (unset `FSDEV_*` first). Under a minute.
**Controls:**
- `GOAL_CONTROL=no-start-number` (leg e): a run's number isn't compared. Must fail `e:late-write-refused`.
- `GOAL_CONTROL=rounds-in-session` (leg d): the run keeps the count, and the item doesn't. Must fail `d:counts-on`; `d:same-place` goes red with it.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2027-01-01 | FIX-3536, before its PR | n/a | PASS | Every leg |
| 2027-01-01 | same | n/a | control `no-start-number`: held | `e:late-write-refused` red: `worked #1: late …` in the history |
| 2027-01-01 | same | n/a | control `rounds-in-session`: held | `d:counts-on` and `d:same-place` red |
