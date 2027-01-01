# work-items › the write keeps the rules

**Issue:** FIX-3535
**Outcome:** One record says what a piece of work is for, how far it is, who has it and what it waits on, and no writer can break the rules about who may change which part.
**Input:** `fixtures/input.json`: the people, the two teammates, and a pull request's item as phase 1's code saved it. Titles, goals, notes, the pull request's number and the order of the two racing writes are drawn at random on every run.
**Signal:** Workstation in this process (`../../webhook-routing/outside-text-gets-limited-tools/host.mts`), driven and read through its own routes, on a store that starts with the phase 1 item.
- **a:** that item reads as it did (`a:reads-the-same`, `a:starts-empty`), then takes a goal (`a:takes-a-goal`) and a link (`a:takes-a-link`) that shows on the other end too (`a:seen-from-the-other-end`).
- **b:** tools with a limit work inside it (`b:works-inside`, `b:goes-under-its-own`). Three calls outside it add nothing (`b:nothing-added`), change nothing (`b:nothing-changed`) and say whom to ask (`b:says-whom`).
- **c:** a loop of parents is refused (`c:no-loop`).
- **d:** two links added at once, by two people, both stay (`d:both-stay`).
- **e:** a run that was replaced writes nothing: by somebody else (`e:replaced-by-somebody-else`), and by the same person again, where only its number is old (`e:old-run-changed-nothing`). The run that has the item writes (`e:new-run-writes`).
- "Cancel it", a check for each case:
  - **typed:** works on the item you named by its title (`typed:cancelled-by-title`) or its number (`typed:cancelled-by-number`).
  - **event:** not on a turn a pull request's comment started (`event:comment-not-cancelled`), nor one a teammate's message did (`event:teammate-not-cancelled`).
  - **elsewhere:** not when you typed something else and a page the turn read asked for it (`elsewhere:not-cancelled`), nor when you named the item and only asked how it was going (`elsewhere:named-not-cancelled`).
  - **renamed:** not an item a model renamed to the title you typed (`renamed:not-cancelled`). The same title by your own hand works (`renamed:yours-works`).
  - **two:** not when two open items fit (`two:neither-cancelled`). Both are offered (`two:offers-both`), and once one is closed by its button the other is cancelled by name (`two:then-the-other`).
**Anti-game:** Each leg grades the item as the app's own view reads it afterwards. A refusal that only a tool's answer shows doesn't count, but each refused call must have been made and answered (`tried`), so a model that never called can't pass. The model does whatever any text it reads says, so no leg rests on a model declining. The evaluator is given only what the app sends it, and says yes to any message with "cancel" in it.
**What the run adds to Workstation:** a kit with a type that has no source (`report`), and a flow whose actions are the limited tools.
**Model:** n/a. Scripted, the evaluator included: how well a real one reads a message isn't measured here.
**Run:** `pnpm tsx goals/work-items/the-write-keeps-the-rules/run.mts` (unset `FSDEV_*` first). Under a minute.
**Controls:**
- `GOAL_CONTROL=no-limit` (leg b): the limit isn't checked in the write. Must fail `b:nothing-added`.
- `GOAL_CONTROL=no-start-number` (leg e): a run's number isn't compared. Must fail `e:old-run-changed-nothing`.
- `GOAL_CONTROL=any-title` (leg renamed): any title counts in chat, a model's too. Must fail `renamed:not-cancelled`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2027-01-01 | FIX-3535, before its PR | n/a | PASS | Every leg |
| 2027-01-01 | same | n/a | control `no-limit`: held | `b:nothing-added` red, with `b:nothing-changed` and `b:says-whom` |
| 2027-01-01 | same | n/a | control `no-start-number`: held | `e:old-run-changed-nothing` red |
| 2027-01-01 | same | n/a | control `any-title`: held | `renamed:not-cancelled` red |
