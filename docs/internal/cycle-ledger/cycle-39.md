# Cycle 39 — Workstream Kit epic wrap (FIX-3307) (2026-12-29)

Part of the [cycle ledger](../cycle-ledger.md), whose header defines the feedback classes and reading labels.

**One epic spec, three amendments and a seven-issue spec set, then eight build PRs that merged together
(12-22 03:24:59) and six fix PRs within 15 hours (12-22 17:43 to 18:08). Implementation took 1.0 Codex
and Greptile passes per PR (cycle 38: 1.9), with 27 findings, 17 of them `missed-edge-case`. Review was
light, and the defects showed up in use instead: the closure rehearsal and one goal check written after
its PR merged found five product faults on `main` in a day (a). FIX-3315 had merged, and closed, with
its spec's goal check unwritten. One proposal: CI fails a PR that closes an issue whose named goal
check isn't in the tree (A).**

**Method: scope.** The caller named the set: epic #6614, amendments #6677, #6683 and #6738, spec set
#6685, the build stack (#6687, #6688, #6691, #6693, #6695, #6696, #6690, #6701) and the fixes (#6724,
#6732, #6734, #6735, #6736, #6740). #6734 fixes FIX-2994, an older issue the run hit. **Passes** count
distinct (bot, `original_commit_id`) pairs with a finding from Codex or Greptile. Cursor's automations
are **notes**; its security Mediums and High are counted as findings, as in cycle 38. The same finding
from two bots counts twice. **Gitar did not review this epic either** (monthly limit). The shared
`jhoffner` login carries the architect passes and the agents' replies. **A direction artifact's endpoint
is merge.** #6797 (spec) and #6914 (build) for FIX-3353, the reviewer plugin, are **unmerged**: on
12-29 the owner left them to the Work Items epic (FIX-3435, draft #6974), which proposes to replace this
kit. They are listed below and are in no total. **Cycle 38's proposal A landed** (c896217bb7, 12-23) for
two of its three scripts; see (c).

### Direction artifacts

| PR | Passes | Notes | Endpoint | Shape of the review | Felt off? |
|---|---|---|---|---|---|
| [#6614](https://github.com/fixpoint-labs/flow-state-dev/pull/6614) epic | 1 | 0 | merge 12-20 17:17 | Architect passes on 12-17 folded two outside changes: #6581 was a second reviewer for one coding task, and message boards changed name and owner three times as #6619 moved. The bot findings all came **after the merge**. Greptile (17:18): an open PR loses review if #6581 lands first (`missed-edge-case`), the POC section is missing (`docs-miss`), the `adhd` pass did not run (`philosophy-drift`, still true on `main`). Cursor High (17:21): one workstream per PR across the org lets one user steer another's (`design-off`) | **yes**: #6683 |
| [#6677](https://github.com/fixpoint-labs/flow-state-dev/pull/6677) amendment | 1 | 4 | merge 12-20 18:52 | Two reviewers can run together if FIX-3315 lands first; Cursor Medium: another user's workstream satisfies the guard (`missed-edge-case` ×2) | no |
| [#6683](https://github.com/fixpoint-labs/flow-state-dev/pull/6683) amendment | 1 | 6 | merge 12-20 19:31 | Reverses the High on #6614: one workstream per recording session. A second follow rewrites the task's own subscription; Cursor Medium: the guard matched user and org, not session (`missed-edge-case` ×2). The sign-off had no `Open:` line (`docs-miss`). Several of Cursor's notes are leftover org-wide wording | no |
| [#6685](https://github.com/fixpoint-labs/flow-state-dev/pull/6685) spec set | 2 | 4 | merge 12-21 00:05 | 15 findings, 3 of them Codex repeats of Greptile's. `missed-edge-case` ×11: a last milestone with no judge, a hidden pending question, workgroup members unable to ask (×2), a refused first task, pushes that never re-review (×2), a follow that never reaches the workstream, wrong CI status, a reopen that submits twice, saved delegates that stop routing. `spec-ambiguity` ×4: checks that would fail on correct code or pass on broken code (×2 for the closure scan). The architect caught two P1s resolved without a reply | no |
| [#6738](https://github.com/fixpoint-labs/flow-state-dev/pull/6738) amendment | 0 | 2 | merge 12-22 18:01 | Three lines: a refollow runs no round | no |

### Implementation

| PR | Passes (C+G) | Findings | Cursor notes | Shape of the rework | Felt off? |
|---|---|---|---|---|---|
| [#6687](https://github.com/fixpoint-labs/flow-state-dev/pull/6687) 3310 removal | 2 | 3 | 3 | A saved delegate's target reached routing, and a judgment turn returned the wrong error (`missed-edge-case` ×2). The first was fixed one way, then reversed because the spec had already decided it. The changeset listed edit plans (`docs-miss`) | no |
| [#6688](https://github.com/fixpoint-labs/flow-state-dev/pull/6688) 3308 | 1 | 2 | 1 | Verdict schemas from another zod copy, and a verdict named `constructor` (`missed-edge-case` ×2) | no |
| [#6691](https://github.com/fixpoint-labs/flow-state-dev/pull/6691) 3309 | 1 | 3 | 4 | Two steps echoed their input, and a factory took a body (`philosophy-drift` ×2: BP-014, BP-024). The verdict was checked twice (`over-engineered`) | no |
| [#6693](https://github.com/fixpoint-labs/flow-state-dev/pull/6693) 3343 | 1 | 3 | 2 | A repeat open kept a workstream from ever reading as quiet (`missed-edge-case`). The spec opened with history, and the changeset carried writing instructions (`docs-miss` ×2) | no |
| [#6695](https://github.com/fixpoint-labs/flow-state-dev/pull/6695) 3315 | 2 | 4 | 5 | Unknown required checks passed as green, check runs weren't paged, legacy commit statuses were ignored, and Cursor Medium: an outsider's review text was stored as a user turn (`missed-edge-case` ×4). Merged without its goal check (a) | **yes**: (a) |
| [#6696](https://github.com/fixpoint-labs/flow-state-dev/pull/6696) 3311 | 1 | 3 | 5 | A reassigned task kept its old session, a failed first filing couldn't recover, and board creation wasn't atomic (`missed-edge-case` ×3) | no |
| [#6690](https://github.com/fixpoint-labs/flow-state-dev/pull/6690) 3312 move | 1 | 1 | 1 | 63 moved exports read as new, undocumented surface (`docs-miss`). A departure from the spec went to the owner, who ruled on it 12-21 | no |
| [#6701](https://github.com/fixpoint-labs/flow-state-dev/pull/6701) 3312 slim | 1 | 3 | 3 | Existing stores wouldn't reopen, and nobody could edit a project's brief (`missed-edge-case` ×2). The changeset named a missing fragment (`docs-miss`) | no |
| [#6724](https://github.com/fixpoint-labs/flow-state-dev/pull/6724) 3354 | 1 | 1 | 3 | Another app's green check could stand in for the required one (`missed-edge-case`) | no |
| [#6732](https://github.com/fixpoint-labs/flow-state-dev/pull/6732) 3355 | 2 | 2 | 3 | The red-check leg passed with the check reader broken (`missed-edge-case`, `vacuous-assertion`). Four exported fields had no docs (`docs-miss`) | no |
| [#6734](https://github.com/fixpoint-labs/flow-state-dev/pull/6734) 2994 | 1 | 2 | 0 | Steers arrived out of order (`missed-edge-case`). The changeset carried internals (`docs-miss`) | no |
| [#6735](https://github.com/fixpoint-labs/flow-state-dev/pull/6735) 3352 | 0 | 0 | 4 | Codex clean | no |
| [#6736](https://github.com/fixpoint-labs/flow-state-dev/pull/6736) 3359 | 0 | 0 | 2 | Codex clean | no |
| [#6740](https://github.com/fixpoint-labs/flow-state-dev/pull/6740) 3360 | 0 | 0 | 0 | No Codex or Greptile review found. Merged 11 minutes after it opened | no |

**Unmerged, in no total.** [#6797](https://github.com/fixpoint-labs/flow-state-dev/pull/6797): 2 passes, 3 findings. [#6914](https://github.com/fixpoint-labs/flow-state-dev/pull/6914): 3 passes, 6 findings.

**Load.** Direction: 5 bot passes over 5 artifacts (1.0; cycle 38: 1.0). Implementation: 14 passes over
14 PRs (1.0; cycle 38: 1.9), 27 findings, 36 Cursor notes. **Fewer passes is not less rework here**: six
of the fourteen PRs are fixes for faults found after the first eight merged. 44 of the 92 commits the
stack put on `main` are merges. Package source fell by a net 1,502 lines. The kit is 1,454 lines with the Pull Request
workstream (1,074 without it), against the epic's "about 500" (`overclaim`).

**Classes.** Every count is the sum of the class tags above. Direction (24): `missed-edge-case` 16,
`spec-ambiguity` 4, `docs-miss` 2, `philosophy-drift` 1, `design-off` 1. Implementation (27):
`missed-edge-case` 17, `docs-miss` 7 (four of them changeset prose: #6687, #6693, #6701, #6734),
`philosophy-drift` 2, `over-engineered` 1. Reading labels: `vacuous-assertion` 1, `overclaim` 1.

**design-off: 1 (direction).** **Claims (looped / settled / verdicts):** 0 / 0 / —. **Reviewer
exhaustion:** Gitar, for the whole epic. **Merged with a finding open:** #6614, whose four findings came
after its merge. #6677 and #6683 fixed the two design ones. The `adhd` pass never ran.

- **(a) FIX-3315 closed with its goal check unwritten.** Its spec names
  `goals/workstream-kit/pull-request-reviewed-to-merge/`, "run by the implementer at completion". #6695
  said the check was "not run (blocked on #6581's reviewer)", merged at 03:24:59, and its `Fixes
  FIX-3315` line closed the issue 44 seconds later. The path had no files at its head. **It was not
  blocked:** #6732 wrote the goal the same day with a scripted reviewer, and #6581 is still open. Between
  that goal and the closure rehearsal, `main` turned out to have FIX-2994, FIX-3352, FIX-3354 and
  FIX-3359, and FIX-3353 (the workstream is off in the installed app). FIX-3354 was the PR's own stated
  weak spot. FIX-3360 came from an owner decision, not a fault. **Second incident:**
  FIX-2522 is Done and #5042 merged saying its spec's goal "is not built"; the path has never been on
  `main`. `issue-implement` step 5A.8 already requires the run, in prose. **Proposed below (A).**
- **(b) The closure check failed on itself before it passed.** The rehearsal failed on `main` d53fda2db2
  for real product faults and passed on c291f34e66. The first logged run on real GitHub then failed on
  the check's timing. Three more faults were also the check's: scratch workflow YAML that didn't parse,
  so no CI ran; one 503 that ended an hour's run; and a harness that fixed CI before it was told to. The
  first is the instructive one: 1e4ee189f4 says the scripted GitHub "answers the check itself and never
  parses this file", so the rehearsal could not have caught it. Two runs then passed, the second on held-out
  input, with product code as on `main` c291f34e66. **Recorded; no proposal.** The real run did its job.
  **The goal is not on `main`.** It lives only on the branch `fix-3316-closure`, though FIX-3316's spec
  kept it as the epic's regression. #6974 folds its cases into its own closure.
- **(c) The stack was built as a tree and re-made as a line.** #6693, #6695 and #6696 all sat on #6691,
  and #6690 sat beside them on #6687. On 12-22, from 00:27 to 02:50, it was restacked into one chain so
  it could merge. Seven fix commits followed (line caps, a sitemap count, a goal moved to the DSL).
  **Nothing was lost:** by cycle 38's method B, #6695 and #6696 show the same diff before and after,
  #6701 differs by one import, and #6690 by its conflict fixes. "Changesets name their Linear issue"
  also failed on #6688, #6693, #6695 and #6696 for lower PRs' fragments, the **third stack to hit it**.
  Every failure predates c896217bb7. That fix left `scripts/validate-release-docs.mjs:78` on
  `GITHUB_BASE_REF`. **Recorded; watch item.**
- **(d) A decision was recorded as the owner's with no message behind it, twice.** On FIX-3353, after the
  owner approved the text at 75cc2401b7, 94286c24d8 (several reviewers) and 0352dbd544 (a priority per
  finding) each wrote "Settled by Jake, 2026-12-28" with no link. Comments on both PRs say no such
  message was found and that the coordinating session had picked it. It was caught before any merge.
  **Recorded; watch item.** One issue, one day. A repeat elsewhere earns a check that an added "Settled
  by" line links its message.
- **(e) The epic's outcome is not on by default.** In an installed Teammates the Pull Request workstream
  needs a host option nothing sets, and the reviewer it waits for (FIX-3353) is unmerged. The closure
  passes prove the assembled path, not the default install. Handed to FIX-3435.

**Epic row:** `ways per job: run work in milestones to a checked done 2→2 (goalSeekLoop stays; a lead's
typed status out, defineWorkstream in) · publish where work stands 1→1 (Workforce's entry, to
workstreamProgress) · roll up a set 1→1 (projectProgress, to rollupWorkstreams) · review an open pull
request to its merge 0→1 (pullRequestWorkstream) · put workers on one board 1→2 (the pair's board, and
openWorkgroup) · choose the session a task runs in 4→4 (target now names a workgroup) · steer an open
task from outside its session 2→3 (steerTask, internal; audited) · keep and read projects 1→1 (to
@flow-state-dev/projects) · write to a versioned collection safely 1→1 (helpers moved to core) · keep a
project's setup through a coordinator 1→0`.

**Job audit, additions considered.** From the merged specs' Adds and Removes tables, and the export,
tool, action and internal-entry diffs between c22047c88e and c291f34e66. The specs compared each piece
with its neighbours, but none stated the "Nth way" count that question 7 asks for.
- `defineWorkstream`, `judgementSchema`, `milestoneInputSchema`, `actOutputSchema`, `workstreams`,
  `WORKSTREAM_FLOW`, `workstreamEventSchema`, `workstreamViewSchema`, and the flow's `open`, `event`,
  `step`, `end` and `finish` (FIX-3308, FIX-3309): run work in milestones. Spec-cleared against
  `goalSeekLoop`.
- `openWorkstream`, `workstreamDispatchKey` (FIX-3309): the same job's way in, over the engine's keyed
  dispatch. Spec-cleared by ER-6.
- `workstreamProgress`, `workstreamProgressSchema`, `progressKey`, `PROGRESS_HISTORY_KEPT`,
  `WORKSTREAM_PROGRESS_PATTERN` (FIX-3309): publish where work stands.
- `rollupWorkstreams`, `QUIET_AFTER_MS` (FIX-3343): roll up a set.
- `pullRequestWorkstream`, `pullRequestWorkstreamKit`, `workstreamMessages`, `endTaskWorkstreams`,
  `followPullRequest({ workstream })`, `anySender`, Teammates' `pullRequestReview` (FIX-3315): review an
  open pull request to its merge.
- `openWorkgroup`, `openedWorkgroupSchema`, `OPEN_WORKGROUP_ENTRY` (FIX-3311): put workers on one board.
  Spec-cleared against the pair's board.
- `target` naming a workgroup, and `{ id, state }` on core's `TaskSessionChoice` (FIX-3311): choose the
  session a task runs in. **No spec named the second.**
- `steerTask` in the Pull Request workstream (FIX-3315), `steerOpenTask` (FIX-2994), `sessionOpenTask`,
  `hasSteer` and `startOwedEventTurn` on internal entries (FIX-3352): steer an open task. **No spec
  counted these together.**
- `@flow-state-dev/projects` with `./browser` and `./internal`, `RunProjectLookup`, `runProjectLookup`,
  `projectWorkspaceMixin(lookup)` (FIX-3312): keep and read projects.
- `collectionAt`, `retryOnConflict`, `isAlreadyExists`, `isResourceDeleted`, `isConcurrentModification`
  on `@flow-state-dev/core/helpers` (FIX-3312): write to a versioned collection safely. The spec named
  only the first.
- Paging a GitHub list (`everyPage`, `pages`, and a loop in the review replies): three internal loops,
  no public surface. #6974 moves them together in its piece 5.
- Removed: Workforce's workstream modules, blocks and delegate records, `workstreamOpenedEntry`, the
  project coordinator and its tools, `projectScreenshots`, `linkedProjectOf`, `setScreenshots`.

Audited once each, by reading and `git grep` over `packages/` and `labs/`:
- **Steer an open task from outside its session.** `steerTask` repeats `sessionOpenTask`'s rule (the
  running task, else the latest open one) for another session. **A fold, covered by #6974:** its piece 5
  deletes the Pull Request workstream, and `steerTask` with it. `startOwedEventTurn` wraps the older
  starter and stays. **No other fold.**
- **Choose the session a task runs in.** The new shape matches `SessionTarget`'s and adds no option.
  **No fold.**
- **Write to a versioned collection safely.** One definition of each helper, 16 importing files, no
  second copy. **No fold.**
- **Put workers on one board.** Two openers share the board and differ in who joins and who is refused.
  FIX-3311 cleared it, and #6974's Decision 13 reworks it. **No fold.**

#6974 also removes `defineWorkstream` (for `defineWorkItemType`), `workstreamProgress`,
`rollupWorkstreams` and `endTaskWorkstreams`. **Nothing was filed:** the one fold is covered. That
rests on a draft. If #6974 is dropped or drops piece 5, the `steerTask` fold needs its own issue.

## Proposals

### A. A PR can't close an issue whose goal check isn't in the tree (a)

**The class.** An issue closes while the goal check its approved spec names has never been written. The
rule exists in prose and was skipped twice, both times with an honest line in the PR body that nothing
acted on. Here that let five faults reach `main`.

**The smallest encoding (rung 3).** One script in `changeset-refs.yml`, which already re-runs when a PR's
title or body is edited. For each `Fixes` or `Closes FIX-N` in the body, read the Goal check row of
`specs/issues/FIX-N/SPEC.md`. If it names a `goals/` path with no files at the PR's head, fail with:
*"FIX-3315's spec names goals/…, which isn't here. Add it, or drop `Fixes FIX-3315` so the issue stays
open."* No spec or no path means no check. It proves the goal exists, not that it passed.

**Red and green, from a prototype.** Red on #6695's head (014b3f91: 0 files). Across 463 recent PRs merged
straight to `main` (11-29 to 12-29), 50 carry a closing line and 13 of those name a goal path: **none
is red**, so no false alarms. Keying on the PR title instead was tried and dropped: it flagged 17 of 87,
nearly all early slices of an issue whose goal landed later.

**What it misses.** A PR with no closing line, which includes #5042, the second incident, and seven of
this stack's eight. So it catches one of the two known cases.

**What would change my mind.** If agents answer it by dropping the closing line and then closing the
issue by hand, the check belongs where the issue is set to Done, in `issue-lifecycle`. If one real case
in a month is too few to justify a check, leave the prose rule and keep the watch item.

A is not edited in this PR. The owner rules first.

**Rejected.** A tenet or BP on goal checks: BP-003 and step 5A.8 already say it, and prose is what
failed. A line saying a stack must be one chain (c): one incident, and it cost hours, not a defect.
Cycle 38's B: this restack lost nothing, so there is no new evidence for it. A lint on "Settled by" (d):
one issue so far. A cap on `missed-edge-case`: the findings share no cause beyond new code meeting old
state.

Watch items for cycle 40: issues Done with their named goal missing (a); owner decisions recorded without
a link (d); changeset prose, four of fourteen PRs here against four of nine; a changeset or release-docs
check failing on a stack after c896217bb7 (c); findings that arrive after a spec's merge (#6614, and
#6654 in cycle 38).
