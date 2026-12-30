# workstation-lab › a run report shows once

**Issue:** FIX-3019

**Outcome:** A coding run's report reads one way on every Workstation surface: the review popup, the
ended popup's Result, the conversation's result line unfolded, and the registry review card Shift
Manager draws. Each draws the answer's own parts (lead, What
changed, each check, each note, any other section such as Next steps) in the answer's order; only
density differs. A task's popup shows its own work: its latest round's report once, on top, each
earlier round one line that unfolds to its report, and each earlier task of the same run one line
that opens that task's popup.

**Input:** `fixtures/input.json`: one coding task, the words of one revise, a follow-up of it, and
the three answers the runs end with (round one, round two, the follow-up). Round two's answer is
long (a lead of `filler.times` lines over 8,000 characters), so the stored answer is cut and must
keep its report. **Held out**: nothing in the lab's workers, flows or pages names any of it.

**Fixture, plainly:** this is not a captured real run. The runs are the lab's own scripted coder
(`GOAL_HARNESS=stub`), and a scratch patch, applied on every run of this goal and printed at its
start, has its last message read from the file this goal writes before each round (the fixture's
answer), and stamps the file it commits so a revise round commits too. Everything else is the lab
as it ships: the board, the review stops, the revise in the same request, the follow-up in its
root's session, and the answer's cut.

**Signal:** `fsdev dev --app @flow-state-dev/workstation/app` on a fresh store over a scratch git
checkout with one commit, no model credential. The task is filed on Chief of Staff's board,
revised and accepted through the Inbox client; the follow-up is filed with `followUpOf`, and
accepted. The surfaces are the lab's components drawn over the live lab in happy-dom by
`../screen.mts` (`drawInLab`); the registry card is `ReviewSuspension` with `reviewDetail` of the
stop, as Shift Manager's `AskCard` draws it.

- **one-way**: while round two waits on you, the review popup (full) and the registry card each
  draw round two's parts in order; once ended, the root's
  Result, the follow-up's Result and the conversation's result line unfolded draw theirs; the
  root's Round 1 line, unfolded, draws round one's. Parts are read off `[data-run-report]`: each
  fixture part's text, white space aside, after the one before it, and the `data-report-part`
  sequence equal to the answer's.
- **one-line**: in the conversation the waiting review is one line, `Review: <title>`, that draws
  none of the report; pressing Open opens the review.
- **shown-once**: with every round line unfolded, the latest What changed shows exactly once on the
  review popup, the ended root popup (and round one's once, in its line) and the follow-up's popup;
  neither of the root's rounds shows in the follow-up's popup, nor the follow-up's in the root's.
- **reachable**: the ended root popup draws steps of its own, one earlier-round line, no
  earlier-task line, and round one's report only once its line is opened; the follow-up's popup has
  the line "Earlier in this run: Rename the retry flag", which opens the root's popup.
- **result-first**: the Result is the first step of each ended popup.
- **old-record**: the round-one stop's data as stored (it holds the answer, and no `report` field),
  read back with `reviewDetail`, draws round one's parts on the registry card.

The type sizes are not graded here: `goals/design-system/labs-read-one-type-scale/` signals a and d.

**Anti-game:** graded on what the lab's own components draw over the live lab's views, against
parts read from the fixture's answers (`runReport` of the whole answer, not the stored cut).

**Not covered here:** the popup's "Waiting on you" card. It draws a question's ask only; a review in
the popup is the review body, graded as the review popup. A model run's own report: the scripted
coder writes the fixture's.

**Model:** none.

**Run:** `pnpm tsx --tsconfig "$PWD/goals/workstation-lab/tsconfig.screen.json" goals/workstation-lab/a-run-report-shows-once/run.mts`
(it resolves the lab's `@/` imports). Needs the lab's pages built
(`pnpm --filter @flow-state-dev/workstation build`). About 70 seconds.

**Controls:** on the same command, each a scratch patch printed at the start:

- `GOAL_CONTROL=whole-session-feed`: the popup reads every item of the run session. Must FAIL
  *shown-once*; *reachable* goes red too (the root popup draws two earlier-round lines).
- `GOAL_CONTROL=split-by-request`: rounds split where the request changes, not at review stops.
  Must FAIL *shown-once* (the revise runs in the same request, so round one is never its own round); *reachable* goes red too (no earlier-round line).
- `GOAL_CONTROL=head-cut`: a long answer is cut to its head, as before this change. Must FAIL
  *one-way*; *shown-once* goes red too (the cut takes What changed with it).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-01 | on cad2e428 (#5976), this change pre-commit | none (scripted coder) | PASS | Root: 2 review stops in 1 request; follow-up ran in its root's session. Surfaces 1, 2 (root, follow-up), 4, 5, 6, the Round 1 line and the old record drew their answer's parts in order; each popup showed its latest What changed once; review popup parts lead, changed, checks, notes, extra |
| 2026-12-01 | same | none | FAIL (expected, `whole-session-feed`) | shown-once: round two's What changed 2 times on the root popup; both root rounds drawn in the follow-up's popup. reachable: 2 earlier-round lines |
| 2026-12-01 | same | none | FAIL (expected, `split-by-request`) | shown-once: round one's What changed 0 times on the root popup. reachable: 0 earlier-round lines |
| 2026-12-01 | same | none | FAIL (expected, `head-cut`) | one-way: the review popup lost the What changed, checks, notes and Next steps; the Needs you card, registry card, Result and conversation line drew no report |
| 2026-12-23 | 1c5ea52281 (PR 6817) + this change | none (scripted coder) | PASS | Surfaces 1, 2 (root, follow-up), 5, 6, the Round 1 line and the old record drew their answer's parts in order; the conversation's review is one line that opens the review. Red before: the old word `completed`, a tsconfig that didn't cover the registry's files, and the Needs you card, one line since FIX-3075 |
