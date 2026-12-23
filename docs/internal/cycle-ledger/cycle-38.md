# Cycle 38 — smaller task API epic wrap (FIX-3298) (2026-12-19)

Part of the [cycle ledger](../cycle-ledger.md), whose header defines the feedback classes and reading labels.

**One epic spec, one spec-set PR used as the stack base, nine stacked implementation PRs and one spec
fix, from 12-17 03:55 to 12-19 03:54. Every implementation PR merged in the same second (12-19
03:51:59–03:52:00, ending at 154efda6). Implementation took 1.9 Codex and Greptile passes per PR
(cycle 37: 1.5), with 54 findings, 46 of them `missed-edge-case`. Direction took 3 bot passes and 3
owner passes over 3 artifacts. The costly events were not review findings. They were the trial
process (a): a CI check red on every stacked PR for 12.5 hours (b), and a restack that dropped an
owner decision from the spec on its way to main (c). The tell-routing design reversed three times
after the build (d). Two proposals, both encodings: fix the changeset check's base (b, its second
incident), and one line on checking a restack (c).**

**Method: scope.** The caller named the set: epic #6618, spec set #6619, the nine implementation PRs
(#6627, #6637–#6644) and the spec fix #6654. FIX-3304 and FIX-3305 were cancelled, absorbed into
FIX-3303 and FIX-3301/FIX-3302, and have no PRs. Linear was read through GraphQL, read-only. **Passes**
count distinct (bot, `original_commit_id`) pairs with a finding from Codex or Greptile, inline or in
Greptile's outside-diff comment. **Gitar did not review this epic:** each of the twelve PRs carries its
"monthly PR review limit reached" notice, so this cycle's passes are not comparable one-to-one with
cycle 37's Gitar-plus-Codex count. Cursor's automations are counted as **notes**; its security Mediums
and its one named bug are counted as findings, as in cycle 37. The shared `jhoffner` login carries the
owner's architect passes and the agents' replies; architect passes are listed separately. **A direction
artifact's endpoint is merge.** #6619's direction approval is not in the review data. **Not scored:**
cycle 37's proposal (the cache-key check). FIX-3209 is still in Backlog, so there is no landed fix to score.

### Direction artifacts

| PR | Passes | Notes | Owner passes | Endpoint | Shape of the review | Felt off? |
|---|---|---|---|---|---|---|
| [#6618](https://github.com/fixpoint-labs/flow-state-dev/pull/6618) epic | 1 | 7 | 1 | merge 12-17 17:54 | Owner (16:37): the pair's DM session was a second way for a teammate to hold more than one session. It was folded into one keying (`WorkerSessionCriteria`) in 08ed0b2 (`design-off`). Greptile: an agent's own wait would show in the person's Inbox (`missed-edge-case`). `adhd` did not run, since the session could not start sub-agents (`philosophy-drift`, recorded in DECISIONS). Both documents ran past their word budgets, 2,959 and 3,790 words (`docs-miss`) | **yes**: owner fork |
| [#6619](https://github.com/fixpoint-labs/flow-state-dev/pull/6619) spec set | 1 | 5 | 2 | merge 12-19 03:51:59, with the stack | Owner review 1 (second look), folded at 67eb446. Owner review 2 (five design points): directed (asker, target) DM sessions became a shared conversation, then a **message board** (12-17 21:04), then their own child, FIX-3318 (21:27) (`design-off`). Greptile, 12 findings: `missed-edge-case` ×8 (a required answer fails the history check, answers that lose their actions, blocked tasks fit neither state, parentless plans lose their answer, a registration-only check, self-planning tools lost, retries and parked filers stall, the filing field fails the glossary check), `spec-ambiguity` ×2 (quick facts against the one-task check, which turns a resume must reach), `stale-restatement` ×2 (leg b's fixture on the rejected `defineBoard` sketch, the archive bullet against "No archive") | **yes**: FIX-3318 split out |
| [#6654](https://github.com/fixpoint-labs/flow-state-dev/pull/6654) FIX-3318 spec fix | 1 | 2 | 0 | merge 12-19 03:54, **one minute after it opened** | Restores D4 (c). Greptile's one finding came after the merge: D4 has no trade-off figure, which spec-figures check 7 requires of a signed decision (`docs-miss`). Open | no |

### Implementation

| PR | Passes (C+G) | Findings | Cursor notes | Shape of the rework | Felt off? |
|---|---|---|---|---|---|
| [#6627](https://github.com/fixpoint-labs/flow-state-dev/pull/6627) 3299 | 1 | 3 | 3 | Codex was clean at 54c707b. Greptile: two goals' default runs fail on the renamed tool, and a delivered tell kept showing `working` (`missed-edge-case` ×3) | no |
| [#6637](https://github.com/fixpoint-labs/flow-state-dev/pull/6637) 3318 | 2 | 8 | 3 | Recovery skipped the board-window append, undelivered messages entered history, a queued second turn lost its plain-text reply, the default goal run failed, board reply links pointed nowhere (`missed-edge-case` ×5). Cursor Medium ×2: a worker id containing `:` could alias another pair's board, and the board read had no membership check (`missed-edge-case`, fixed 639e1f9). The changeset named storage internals (`docs-miss`). Then the routing reversals (d), and the lost D4 (c). 31 commits | **yes**: (d) |
| [#6638](https://github.com/fixpoint-labs/flow-state-dev/pull/6638) 3300 askUser | 2 | 5 | 8 | A host without durable execution chose an approval stop, a rejected task's generator kept running, a review stop hid the work, and an old `questions` filing skipped approval (outside-diff; now refused by name, 830db65) (`missed-edge-case` ×4). A `createTpromptFields` typo from a search and replace (`nit`) | no |
| [#6639](https://github.com/fixpoint-labs/flow-state-dev/pull/6639) 3300 askSession | 2 | 4 | 4 | A question to the filer's worker skipped the message board, a throw skipped releasing the turn wait, and forwarding in `observe` mode skipped the user's confirmation (`missed-edge-case` ×3). The changeset had no docs path (`docs-miss`) | no |
| [#6640](https://github.com/fixpoint-labs/flow-state-dev/pull/6640) 3301 | 2 | 7 | 0 | Codex P1: a parked steer lost its identity across notice admission. Then: parking emitted no task-change event, a task filed `waiting` with no holds stuck, a delegation drain reported a dispatched task as blocked, a goal polled the old `completed` status, and held tasks showed RUNNING (`missed-edge-case` ×6). The release-hold check was copied into four files (`over-engineered`). 445 files migrated | no |
| [#6641](https://github.com/fixpoint-labs/flow-state-dev/pull/6641) 3302 | 2 | 8 | 3 | Codex P1: same-board children were outside the parent's hold and release. Then: self-step notices not coalesced, cascade missing explicit parents, the subtree filter lost in live views, and three outside-diff findings (steps missing their prerequisites' results, solo steps unreachable, self-step input edits refused) (`missed-edge-case` ×7). The changeset buried the migration (`docs-miss`) | no |
| [#6642](https://github.com/fixpoint-labs/flow-state-dev/pull/6642) 3303 | 2 | 5 | 3 | The last self-step wake under fixed routing, a goal grading a pre-rename checkout, goal fixtures stopped by the new startup check, and paused requests that still store `actionName: "work"` after the rename (`missed-edge-case` ×4). Cursor named a shadowed `name` in `section()` (`missed-edge-case`, fixed d132958) | no |
| [#6643](https://github.com/fixpoint-labs/flow-state-dev/pull/6643) 3306 | 2 | 11 | 6 | A tree read missed finished descendants (Codex and Greptile, one finding each), pagination stopped early after the cell filter, the background-work reporter was not migrated, a `findPage` cursor exposed another owner's private key (also Cursor's Medium), later pages showed unrelated tasks, plan order broke within one tick, and two outside-diff findings (a dependency edit refused, stale output on a root task) (`missed-edge-case` ×9). The changeset carried internal plans, and new types split a JSDoc from its interface (`docs-miss` ×2) | no |
| [#6644](https://github.com/fixpoint-labs/flow-state-dev/pull/6644) 3317 closure | 2 | 3 | 6 | Leg e graded raw outputs, not the visible reply, and the model-free sweep ran leg e (`missed-edge-case` ×2). The `no-ask-user` negative control still patched the old field name (`stale-restatement`, `vacuous-assertion`). F8 (e) | no |

**Load.** Direction: 3 bot passes over 3 artifacts (1.0; cycle 37: 2.4 with Gitar) plus 3 owner passes.
With one bot reviewing, this is not a fall in rework. Implementation: 17 passes over 9 PRs (1.9; cycle
37: 1.5), 54 findings, 36 Cursor notes (three of them, #6637's two Mediums and #6642's shadowing bug, also counted as findings; #6643's Medium repeats a Greptile finding). 46 of the 54 findings are `missed-edge-case`. They sit on the
mechanism PRs (#6640, #6641, #6643: 22) and are what a rename-plus-mechanism change across 445 files
turns up. All were fixed before merge except as listed below. The stack added its own load: 65 of the
eight stacked PRs' 221 commits are merges of their base (#6637: 2, the rest 8–11 each).

**Classes.** Every count is the sum of the class tags in the rows above. Direction: `missed-edge-case`
9, `design-off` 2 (both the owner's), `spec-ambiguity` 2, `stale-restatement` 2, `docs-miss` 2,
`philosophy-drift` 1. Implementation: `missed-edge-case` 46, `docs-miss` 5 (four of them changeset
prose: #6637, #6639, #6641, #6643), `over-engineered` 1, `stale-restatement` 1, `nit` 1 (excluded).
The three post-build routing reversals (d) are owner design changes on #6637, not review findings, and
are counted there as one `design-off` event. Reading labels: `vacuous-assertion` 1 (#6644's control).

**design-off: 3 (2 direction, 1 implementation).** **Claims (looped / settled / verdicts):** 0 / 0 / —.

**Reviewer exhaustion:** Gitar, for the whole epic (monthly limit). **Merged with a finding open:**
#6654's missing D4 figure. The architect's comments were posted twice on #6637 (16:16) and four times
on #6644 (18:27), the same text within the minute.

- **(a) The trial process: stacked PRs on an open spec-set PR.** #6619 was approved and left open as
  the stack's base, and spec edits went to its branch with no amendment PRs. The nine implementation
  PRs stacked in order on it (#6627 on the spec branch, each next PR on the one below; the closure
  #6644 was retargeted to `main` before the merge). Facts: the spec set and every child merged together at
  03:51:59, so no child merged on its own and `main` never held a partial set. No review pass went to
  the stack itself. Its costs were (b), (c), 65 base merges, and a spec decision (D4) that reached
  `main` with no review pass until #6654, whose one finding came after its merge. Gains: review on
  every child began within hours of the spec (#6627 opened 5 h after #6619), and the owner could steer
  a decision such as D4 into the spec and the code in one stack. **Recorded; carried to the wrap
  analysis.** Whether the trial repeats is the owner's call. (b) and (c) are the two pieces of it that
  can be fixed without deciding that.
- **(b) "Changesets name their Linear issue" was red on every stacked PR.** Runs were green on the
  stack's branches until 12-18 ~15:13, when the PRs were linked as a GitHub stack. From then until the
  stack merged at 03:51, all 63 completed runs on its branches failed; the first green runs came at
  03:50–03:52, as the stack merged. Eight explanatory comments were posted, one on each PR from #6637
  to #6644. The failing run on #6640 (job in run 50433384987) flagged the four fragments of FIX-3299, FIX-3318 and FIX-3300.
  **Reproduced here:** `git diff --name-status --diff-filter=AM <base>...<head> -- .changeset`, with
  head `b896f76a8` and base the stack bottom (`87eebcfc`, the spec branch), gives exactly those four
  plus #6640's own. With base the PR's real parent at that moment (`d5e53888`, the `fix-3300-ask-session`
  tip), it gives only `.changeset/one-waiting-status.md`. So the script's `origin/$GITHUB_BASE_REF`
  (`scripts/validate-changeset-refs.mjs:73`) resolved to the stack bottom. The REST API's `base.ref`
  for #6640 is `fix-3300-ask-session`. The run's test-merge ref is itself a chain of synthetic merges
  from `main` up through every stacked branch. **Second incident:** cycle 35 (c) recorded #6254 failing
  the same check on its base's fragments. **Proposed below (A).**
- **(c) A restack dropped an owner decision from the spec.** The owner rewrote `fix-3299-tell`. The
  coordinator merged it into `fix-3318-message-boards` with `-s ours` (6e550eb, "same tree as the old
  head plus the spec branch"), after checking that the old and new base trees matched. The merge's
  tree equals its first parent's. But `fix-3318` never had the spec branch's later commits, and the
  rewritten base did. So the PR-visible diff, `git diff 6e550eb^2 6e550eb -- specs/issues/FIX-3318`,
  changed by 45+/29− lines: D4 (`{ session }` with `messages.resolveSession`, Teammates' `main:<id>`)
  was gone from SPEC and DECISIONS, while the code kept it. The architect caught it at 03:50 on #6637.
  #6654 restored it at 03:54, after the stack had merged. **The check that was run compared base to
  base. The check that would have caught it compares each PR's visible diff (`<new base>...<new head>`
  against `<old base>...<old head>`).** Cycles 34 (d), 35 (c) and 37 (d) recorded stack repairs that
  lost nothing; this is the first loss. **Proposed below (B).**
- **(d) Tell routing reversed three times after the build.** The trigger was the owner's own use: he
  asked Plugin Builder to plan a plugin with him, it told Plugin Manager by id, the exchange ran on
  their board, and his conversation with Plugin Manager stayed empty. FIX-3318's D1 (one board per
  pair) had no answer for a tell the user should see. Fixes on #6637: `userVisible` with a session
  picker on the recipient's flow (6a4dc3d, 12-19 00:05; dropped as bloat), a `{ main: id }` target
  (9f6f4d2, 00:40; reverted at e76abe8, 01:38, "main is not a foundational concept"), then
  `{ session }` with a workforce `messages.resolveSession` slot and Teammates resolving `main:<id>`
  (5f2e8bb, 01:49; 666b88d, 02:38). Four commits in 2.5 hours, no review pass spent. **Recorded; no
  proposal.** The final shape adds no tell target and puts "main" in the app (tenet 5). Each reversal
  was the owner applying tenet 3 live. The gap was a use the spec did not model (a tell meant for the
  user), found by dogfooding. That is the epic's own goal 1, "validate through real usage", working.
- **(e) Closure leg a scored 15/16.** F8: on `closure-3` the chief of staff rewrote a one-line copy
  request itself instead of filing a task; on the development pool, one run in two filed a second
  writer task. No ask to the user and no tell carried work in any of the 48 requests. The owner's
  answer is architecture, not a prompt: **FIX-3327** (Backlog, "A coordinator that only routes"),
  which moves the chief of staff onto the workforce coordinator flow. **Recorded; no proposal.** That is
  rung 1, already filed. A prompt fix was declined in DECISIONS because F5 to F6 showed a prompt change
  moves the miss rather than removes it.
- **(f) Changeset prose.** Greptile flagged four of nine changesets for writing to the implementer
  rather than the installed-package reader (storage internals, no docs path, buried migration,
  internal plans). `release-notes-workflow.md` already says who the reader is. **Recorded; watch
  item** against cycle 39.

**Epic row:** `ways per job: wait on someone's answer 4→2 (holdTaskForUser, the suspendForUser tool,
filing questions and sendMessage({ wait }), to askUser and askSession; FIX-3300's count; createTask's
questions renamed askUser at closure, the same hold) · send a worker news 1→1 (sendMessage, to tell,
less the reply and the wait; FIX-3299) · land a tell between workers 1→1 (the recipient's long session,
to the pair's message board; FIX-3318) · name a tell's target 3→3 (worker id, { task }, { session };
an app's resolveSession slot sits behind { session }, D4) · say why a task is not moving 3→1 (the held
status, keptOpenBy and holds, to waiting with its holds; FIX-3301) · link a task to the one that filed it
3→1 (filedByTask and its two markers, to parent; FIX-3302) · plan a worker's own steps 2→1 (the plan
ledger beside delegate tasks, to tasks for "self"; FIX-3302) · give a worker flow its task board 2→1
(defineSessionBoard and taskBoard, to taskBoard through workerFlow; FIX-3303; one goal keeps a branch
for old GOAL_COMMIT checkouts) · react to a filed task's ending 2→1 (taskSettledEntry's policy and
decideNotice, to onTaskSettled reading the ending's record; FIX-3303) · read a board's finished tasks
1→2 (list(), to list() over the tasks in play plus listPage; readEveryTask composes both; audited) ·
read a resource collection by index 1→2 (findBy, to findBy and findPage; audited) · share a pair's
messages 0→1 (messageBoards, new; FIX-3318)`.

**Job audit, additions considered.** From the merged issue specs' Adds and Removes tables, the epic's
table, and the export diffs between `b28460e0` (the epic's merge) and `154efda6`.
- `tell`, the retired `sendMessage` options refused by name, `SEND_MESSAGE_TOOL` and
  `sendMessageInputSchema` removed (FIX-3299): send a worker news.
- `messageBoards`, `messageBoardId` on a log entry, the pair criterion on a worker session (FIX-3318):
  share a pair's messages; land a tell between workers.
- `messages.resolveSession` and `SessionResolver`, Teammates' `main-session.ts` (FIX-3318 D4): name a
  tell's target. Spec-cleared by D4, which compared it against `userVisible`, `{ main }` and a `worker`
  field.
- `askUser` (tool and filing field), `askSession`, `createHoldTaskForUser` and
  `createSuspendForUserTool` removed (FIX-3300, FIX-3317): wait on someone's answer.
- `waiting`, `TaskTurnPark`, `waitsForRelease`, `TaskKeptOpenBy` and `TaskViewStatus` removed
  (FIX-3301): say why a task is not moving.
- `parent`, `listTasks({ under })`, tasks for `"self"`, `plan.ts` removed, `MAX_ANSWERS_AGAIN` moved to
  `answer-again` (FIX-3302): link a task; plan own steps.
- `WORKER_ENTRY_POINTS`, `WorkerTaskBoard`, `WorkerFlowEntryPoints`, `WORKER_TASK_BOARD_ID`,
  `onTaskReceived` (renamed from `work`), `defineSessionBoard` removed, and the board renames
  (`SessionDoorTaskBoard`, `runTaskBoardSegment`, `createCheckTaskBoard`, `TaskToolActionsTaskBoard`,
  `filingTaskBoard`) (FIX-3303): give a worker flow its board; react to an ending. Renames add no way.
- `TaskPage`, `TaskPageQuery`, `DEFAULT_TASK_PAGE`, `MAX_TASK_PAGE`, `TaskCollectionRef.listPage`,
  `readEveryTask` on `orchestration/internal`, `ResourceFindPage`, `ResourceFoundPage`,
  `ResourceIndexPage` and `ResourceCollectionRef.findPage` (FIX-3306): read a board's finished tasks;
  read a collection by index. **FIX-3306's spec named a page on `listTasks`' filters. It did not name
  `listPage`, `readEveryTask` or core's `findPage`.**

Jobs with an addition no spec compared, audited once each (read-only `git grep` over `packages/`,
`labs/`, `apps/` and `goals/` at `origin/main`):
- **Read a board's finished tasks.** `listPage` has two callers outside its helper:
  `task-tools-mixin.ts:946` (the `listTasks` tool's page) and `task-board/mixin.ts:229`.
  `readEveryTask` has two: `goal-seek-loop.ts:547` and `patterns/src/parallelTasks/index.ts:166`, both
  needing every result, as its header says. It is a loop over `list()` and `listPage`, not a third
  read. On a durable board, `list()` now means the tasks in play. That changed meaning is the source of
  #6643's unmigrated background-work reporter (Codex), which was fixed before merge. **No fold.**
- **Read a collection by index.** `findPage` is the paged form of `findBy` (its JSDoc: "One page of
  findBy"). `findBy` keeps 39 call sites in package source over bounded collections; `findPage` has
  `resource-backed.ts:477` and `partition.ts`. A paged and an unpaged read beside each other is one
  job in two sizes. Folding `findBy` into `findPage` would make every bounded read page by hand.
  **No fold.**

No fold candidate came out of the audit, so nothing was filed. This worker had read-only Linear access.

## Proposals

### A. The changeset check diffs against the PR's own parent (b)

**The class.** A PR-scoped CI check that diffs against `origin/$GITHUB_BASE_REF` sees every lower PR's
changes once the PR sits in a GitHub stack. It fails on work that is not the PR's. There are two
incidents (cycle 35 (c), and (b) here: 63 red runs and eight explanatory comments). The stack procedure
in `orchestration.md` ("A GitHub stack for that PR") makes stacks the normal route for dependent
sub-PRs, so this will recur.

**The smallest encoding (rung 3, a repair of the existing check).** In
`scripts/validate-changeset-refs.mjs`, take the base from the PR's own `base.ref` as the REST API reports
it (`GET /repos/{repo}/pulls/{number}`, with the workflow's token). Diff from that branch's merge base
with the PR's head SHA, not the test-merge ref. Fall back to `GITHUB_BASE_REF` outside a pull request.
**Prove it red and green on run 50433384987's inputs:** with the old base it must flag the four
fragments, with the new one only `one-waiting-status.md`. Both diffs are reproduced above. The same
`origin/$GITHUB_BASE_REF` line is in `scripts/validate-user-docs-scope.mjs:85` and
`scripts/validate-release-docs.mjs:78`, so the base belongs in one shared helper that all three
scripts call, not three copies of the fix.

**What would change my mind.** If GitHub reports the stack bottom in the REST `base.ref` too, for
some stack state not seen here, the parent has to come from `gh stack`'s own metadata instead. If the
owner drops GitHub stacks for dependent PRs, the class goes away with them (rung 1).

### B. After a restack, compare each PR's visible diff (c)

**The class.** A restack or base rewrite that checks only the base silently changes what a PR merges.
It has one loss so far, after three clean repairs, but the loss was an owner decision, and it reached
`main`.

**The smallest change (rung 5, landing 4: one line).** In `orchestration.md` → "A GitHub stack for that
PR", add: *"After a restack or a rewritten base, diff each PR as GitHub shows it,
`git diff <new base>...<new head>`, against the same diff before the restack. A file that differs
outside the conflict you resolved is a loss. Do not resolve a restack with `merge -s ours`."* A script
was considered and set aside: it would need the old heads that only the person restacking has.

**What would change my mind.** If (a)'s trial is not repeated and stacks stay rare, the line costs
more reading than it saves. Then record it here and stop.

Neither A nor B is edited in this PR. The owner rules first.

**Rejected.** (d): the reversals were the owner's live calls, ending at tenet 5's answer, with no
review pass spent. (e): rung 1 is already filed as FIX-3327. (f): the rule is written, and four
findings in one cycle is a watch item. (a) as a whole is the owner's process call, carried to the wrap
analysis. A BP on stacked PRs was rejected because `orchestration.md` already owns the procedure, and B
sharpens it.

Watch items for cycle 39: changeset prose findings per PR (f), against this cycle's four of nine;
implementation passes, against 1.9 (and whether Gitar is back); a third changeset-check failure on a
stack if A has not landed.
