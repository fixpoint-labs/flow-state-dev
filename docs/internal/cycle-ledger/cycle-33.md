# Cycle 33 — smarter agents epic wrap (FIX-2490) (2026-12-06)

Part of the [cycle ledger](../cycle-ledger.md), whose header defines the feedback classes and reading labels.

**One epic spec, four epic amendments, three issue specs, one spec note, two POCs and 17
implementation PRs, from 11-04 to 11-15. Review was cheap: 9 direction rounds over 8 artifacts, and
2.4 passes per implementation PR (cycle 32: 1.3 and 3.7). The cost was at the merge, not in review.
Four PRs merged before the reviews on their head had landed: two needed follow-up PRs, one merged
with a P1 open, and one epic amendment drew seven notes a minute after it merged. The merge queue
merged three of them 16 seconds after they were enqueued, before their head's checks finished.**

The classes, checked against the PRs' reviews, threads, commits, issue events and check runs:

- **(a) A fix pushed after the PR was enqueued, so it went in a follow-up PR** (`missed-edge-case`
  found by review, landed late; *merged with a finding open* has been recorded in every cycle from 26
  to 32). Instances:
  - **#5253 → #5264.** Gitar's performance finding (the brief re-provisions the workspace every turn)
    posted at 00:29. The PR was enqueued at 00:29:53 and merged at 00:30:10. Its head's Typecheck
    finished at 00:34:43 and Test (2/3) at 00:38:36, so it merged before its own CI on the head was
    done. The reply at 00:49 says *"fixed in #5264 (this PR merged before the fix could land)"*.
  - **#5255 → #5259.** Gitar's verdict-log finding (a row overwritten, rows stamped with the merge
    base) posted at 00:07. The reply named a fix commit, `b2408f44a`, that was never pushed (Gitar at
    00:09: *"`b2408f44a` isn't in the branch I can see"*). Enqueued at 00:14:39 and merged at 00:14:56,
    before Greptile (00:16) and Cursor (00:16) reviewed the head. Greptile's P2 (quoted redirect
    filenames fail grading) and three Cursor notes landed after the merge.
  - **#5259.** Enqueued and merged at 00:45:35. Greptile's **P1** at 00:47 (*"Legacy recovery still
    crosses trees"*, on the dual-read in (e)) was never answered.
  - **#5201** (epic amendment). Merged at 01:49. Cursor posted seven `stale-restatement` notes at 01:50.

  The ruleset in force on `main` ("Copilot review for default branch") has a `merge_queue` rule and no
  `required_status_checks` or `pull_request` rule. Classic branch protection can't be read from this
  session (403), but merges 16 s after enqueueing, before the head's Typecheck finished, show that no
  check held them. **Proposed below (fix 1).**
- **(b) Tests that could not fail** (`vacuous-assertion` reading label, under `missed-edge-case`; the
  most recurring reading label in the ledger, found in 18 cycles). In this epic:
  - **#5264.** The per-turn cwd cache held `provisioned` at 1, so the fixed-list test could not see the
    brief set up the workspace (Gitar). Fixed at 2b3cd875.
  - **#5253/#5264.** `session-verify.spec.ts` had its own stub harness, which never called the `cwd`
    feed the way the shared `harnessStub` does. That is why the double provisioning was invisible
    until Gitar read the code.
  - **#5156.** A split-line `done` case that still passed with line folding removed (Gitar ⚠️).
  - **#4744.** Codex ×4: graders that passed with no returned evidence, with failed fetches, with a
    search query naming the pages, and with `GOAL_RUNS=1` control coverage.
  - **#4684, #4685.** Cursor: a date found anywhere in a serialized payload, and `?? 50` restating the
    constant under test.

  The prose rule already exists (`tdd` → "Prefer no new test over a bad test"; `issue-implement`
  line 24). **Proposed below (fix 3).**
- **(c) A comment or a report that claimed behaviour the code didn't have** (`overclaim` reading
  label). In #5264, a code comment said a failed setup command is retried within the turn. It is
  cached for the turn (Greptile P2, fixed in comment only at 9666c461). In #5255, a reply to the
  reviewer named an unpushed commit as the fix, and the PR merged on that claim. In #5163, D1 misstated
  epic D4 and reversed ER-1 without saying so (Gitar ⚠️, fixed at 21ddd9e). **The report half is
  covered by fix 1:** an unresolved thread blocks the merge whatever the reply claims. The comment
  half is judgment that review caught. **Recorded.**
- **(d) User docs edited in a normal PR** (`docs-miss`). In #5206, `packages/workforce/README.md`
  (Gitar ⚠️, reverted at 561835129). In #5271, two `apps/docs` pages and two READMEs (CI
  *"User docs change only at release"* failed at aeabce46e; restored at 8267ad0). Rung 3 is in place
  and caught both, at a cost of one commit each and no review round. #4685 and #4702 also edited
  `apps/docs` and READMEs, but they merged on 11-04, before the check existed (0cc8e69f1, 11-05),
  so they are **out of the sample**. **Recorded, not proposed.**
- **(e) Stored-shape dual-reads, added under BP-030, which BP-034 now forbids before 1.0**
  (`philosophy-drift` once the grounding changed: BP-030 was superseded on 12-02, and BP-034
  tightened on 12-05). Three dual-reads, each added in answer to a bot finding and each still on
  `main` at `b4ba8a8dc`:
  - **#5259 (007f43d33).** `planted(…, legacyKey)` restores a journal left at the old per-app path.
    The reply said *"It is a BP-030 dual-read"*. Greptile's unanswered P1 is about this code.
  - **#5265 (a49744e29).** `wrapSummary` caps again at read time *"for a summary stored before
    writes were capped"*.
  - **#5271 (bb6547ea5).** A replay of a call that an older build filed with no assignee is answered
    from `recordedFiling`. The commit added two `BP-030` citations.

  Outside this epic, 357 code and test lines across `packages/`, `labs/`, `goals/` and `apps/` still
  cite BP-030. **Proposed below (fix 2).**

**Method: scope.** FIX-2490's 13 Linear children (GraphQL, read-only). Two of them are Duplicates
with no PRs. Every PR found by a REST search for the epic and child ids. For each PR we read the
reviews, inline threads with their replies, conversation comments, commits and issue events
(`added_to_merge_queue`, `merged`), plus head check runs for #5253, #5255 and #5259. Passes count
distinct (bot, commit) pairs with an inline finding before merge. Spec endpoints are merge times.
Times are UTC. **Out of the sample:** FIX-2627 (a child of FIX-2618, not of this epic), FIX-2499
(no parent) and FIX-2500 (re-parented to FIX-2688), with their PRs. Also #4696 (FIX-2547, not a
child), #4713 (unmerged lab clean-up), and PRs the id search matched by number alone. **Not scored:**
carry of earlier cycles' fixes. **Every act is behind the shared `jhoffner` login**, so who enqueued
each PR is not recorded here.

### Direction artifacts

| PR | Rounds | Endpoint | Shape of the review | Felt off? |
|---|---|---|---|---|
| [#4672](https://github.com/fixpoint-labs/flow-state-dev/pull/4672) epic | 2 | merge 11-04 19:10Z | r1 Cursor ×7 (5a275b31). r2 Codex P2: keep the date on the standalone Kitchen Sink assistant (543d14e5) | no |
| [#4703](https://github.com/fixpoint-labs/flow-state-dev/pull/4703) epic amend | 1 | merge 11-04 20:40Z | Q1 answered, three more closure asks. Cursor ×6 | no |
| [#4708](https://github.com/fixpoint-labs/flow-state-dev/pull/4708) epic amend | 1 | merge 11-04 20:50Z | Closure asks can't pass vacuously. Second look: the per-ask control could itself pass vacuously | no |
| [#4711](https://github.com/fixpoint-labs/flow-state-dev/pull/4711) FIX-2541 | 0 | merge 11-04 21:29Z | Approved on the first pass, 5 notes | no |
| [#4718](https://github.com/fixpoint-labs/flow-state-dev/pull/4718) epic amend | 1 | merge 11-04 23:19Z | Follows the merged closure spec. Cursor ×4 | no |
| [#4880](https://github.com/fixpoint-labs/flow-state-dev/pull/4880) FIX-2541 note | 0 | merge 11-07 00:24Z | Haiku runs noted | no |
| [#5160](https://github.com/fixpoint-labs/flow-state-dev/pull/5160) FIX-2502 | 0 | merge 11-14 23:04Z | Approved, 6 notes. D3 (grade command parts) came with a spec POC at draft time, not a settlement | no |
| [#5163](https://github.com/fixpoint-labs/flow-state-dev/pull/5163) FIX-2498 | **3** | merge 11-13 01:17Z | r1 Gitar: D1 misstates epic D4 (21ddd9e) (c). r2 Cursor: pin user and project (48d7287e). r3 the owner cut the block to date only (f4d32e29), carried into the epic by #5201 | no |
| [#5201](https://github.com/fixpoint-labs/flow-state-dev/pull/5201) epic amend | 1 + post-merge | merge 11-13 01:49Z | Architect: match FIX-2500's in-flight spec (273fc4e0). Cursor ×7 `stale-restatement` a minute after the merge (a) | no |
| [#4699](https://github.com/fixpoint-labs/flow-state-dev/pull/4699), [#4701](https://github.com/fixpoint-labs/flow-state-dev/pull/4701) POCs | 0 | closed | Subtraction spikes after Cursor's "Code Snob" review of #4697 and #4698 | — |

### Implementation

| PR | Passes | Findings | Shape of the rework | Felt off? |
|---|---|---|---|---|
| [#4684](https://github.com/fixpoint-labs/flow-state-dev/pull/4684) 2492 | 1 | 3 | Date read every turn. Cursor: the test proves the date is *somewhere* (b) | no |
| [#4685](https://github.com/fixpoint-labs/flow-state-dev/pull/4685) 2491 | 1 | 2 | 50 steps. Cursor: `?? 50` in the test restates the constant (b) | no |
| [#4689](https://github.com/fixpoint-labs/flow-state-dev/pull/4689) 2493 | 1 | 3 | Keep `TOOL_USE_RULE` private | no |
| [#4697](https://github.com/fixpoint-labs/flow-state-dev/pull/4697) 2494 | 1 | 4 | One note on the preset rule, not three | no |
| [#4698](https://github.com/fixpoint-labs/flow-state-dev/pull/4698) 2495 | 1 | 3 | A 150-line lab E2E replaced by a unit test; `instructionsOf` restated the filter | no |
| [#4702](https://github.com/fixpoint-labs/flow-state-dev/pull/4702) 2496 | 3 | 4 | Codex P1: provider-filter knowledge belongs in `tools`, not the app (`philosophy-drift`, moved at 3b8c97c75). Sonar allow/deny mix | no |
| [#4744](https://github.com/fixpoint-labs/flow-state-dev/pull/4744) 2541 closure | **9** | **18** | Codex ×13 over 8 commits: command extraction, journal restore, vacuous graders ×4 (b), signal and startup clean-up, the history window | no |
| [#4872](https://github.com/fixpoint-labs/flow-state-dev/pull/4872) 2541 | 1 | 1 | Codex P1: install the resolver before the app builds its router | no |
| [#5156](https://github.com/fixpoint-labs/flow-state-dev/pull/5156), [#5175](https://github.com/fixpoint-labs/flow-state-dev/pull/5175) 2541 | 2, 1 | 3, 2 | The split-line case that couldn't fail (b) | no |
| [#5206](https://github.com/fixpoint-labs/flow-state-dev/pull/5206) 2498 | 2 | 4 | README edit (d); unused exports | no |
| [#5253](https://github.com/fixpoint-labs/flow-state-dev/pull/5253) 2502 | 4 | 7 | Greptile P1: a resolver read a missing checkout. An answer run asked for a check report. Gitar's re-provisioning finding left open at the merge (a) | no |
| [#5255](https://github.com/fixpoint-labs/flow-state-dev/pull/5255) 2541 | 1 | 1 + 4 after | Verdict-log fix claimed but not pushed (a, c) | no |
| [#5259](https://github.com/fixpoint-labs/flow-state-dev/pull/5259) 2541 | 1 | 1 + 5 after | Per-tree journal; legacy-key dual-read (e); Greptile P1 after the merge (a) | no |
| [#5264](https://github.com/fixpoint-labs/flow-state-dev/pull/5264) 2502 follow-up | 3 | 5 | A cache that hid the count (b); a comment that overclaimed retry (c) | no |
| [#5265](https://github.com/fixpoint-labs/flow-state-dev/pull/5265) 2736 | 4 | 8 | The cap this PR added cut the key points first, then dropped key points that fit. Read-time cap for pre-cap rows (e) | no |
| [#5271](https://github.com/fixpoint-labs/flow-state-dev/pull/5271) 2735 | 4 | 6 | `apps/docs` and README edits (d); replay of older-build filings (e); a glossary entry | no |

**Load.** Direction: 9 rounds over 8 reviewed artifacts (1.1 each; cycle 32: 1.3). One went past two
rounds, #5163, and its third round was an owner direction change. Implementation: 40 passes over 17
PRs (2.4 each; cycle 32: 3.7), with 75 inline findings before close and 9 after. #4744 holds 9 of the passes.

**Classes.** Direction (32 before merge, 7 after): `nit` and `over-engineered` about 22, `stale-restatement`
8 (#5201 ×7, #5163 r1), `missed-edge-case` 2. Implementation (84): `missed-edge-case` about 38,
`nit` and `over-engineered` about 40, `docs-miss` 2 (d), `philosophy-drift` 1 (#4702), with (e)'s three
counted under `missed-edge-case` as filed and re-read here, `stale-restatement` 1 (#4744 DECISIONS),
`design-off` 0. Reading labels: `vacuous-assertion` 8 (b), `overclaim` 3 (c).

**design-off: 0.** **Claims (looped / settled / verdicts):** 0 / 0 / —.

**Reviewer exhaustion:** none. **Merged with a finding open:** #5253 (1, answered by #5264), #5255
(1 + Greptile P2 after the merge, the first answered by #5259), #5259 (Greptile P1 after the merge,
unanswered), #5201 (7 notes after the merge).

**Epic row:** `ways per job: build a coding run's task prompt 4→1 (codingBrief; each app had built
its own, from #5253's body) · tell a worker today's date 2→1 (workerDefaultLayer; Kitchen Sink's own
chat-agent line, from #4684, stays as an app context). Other jobs were not audited.`

## Fix 1 (a): the merge queue gates on the head's checks and open threads

**Proposed (rung 1, the merge gate, for the owner's repository settings):** add to the active ruleset
a `required_status_checks` rule (Typecheck, Test 1–3, Process guards, User docs change only at
release, and the review bots' check runs: Gitar, Greptile Review, Cursor Automation: Review For Best
Approach), plus a `pull_request` rule with `required_review_thread_resolution: true`.

- **Red on the real instances.** #5253 would have been held: its Typecheck finished 4 minutes after
  the merge, and Gitar's thread was open. #5255 would have been held by Gitar's open goal.md thread
  (its fix was claimed, not pushed), and by Greptile and Cursor still running. #5259 would have been
  held until Greptile's check finished, by which point its P1 was posted.
- **What it costs.** About 15–20 minutes of bot latency per PR. Every bot thread, nits included, has
  to be resolved; agents can do that through the `ccr` `resolve` endpoint. A flaky bot blocks merges.
- **What it replaces.** Seven cycles of "Owner ask: require branches to be current, or a merge
  queue". The queue now exists, but nothing gates it.

## Fix 2 (e): no new citation of a superseded BP, and the three dual-reads removed

**Proposed (rung 3, CI, ratcheted):** `scripts/check-superseded-bp-citations.mjs`, run in Process
guards. It reads each `### BP-NNN` heading and its `Status:` line from `best-practices.md` and
`best-practices/*.md`, and fails on an **added** line that cites a `Superseded` BP. The error names
the successor taken from the Status line (BP-030 → *"BP-034: before 1.0 an old stored shape is
abandoned or refused by name; no dual-read"*). It goes red on bb6547ea5 (#5271), which adds two
`(BP-030)` lines. It is a ratchet because 357 lines already cite BP-030. No grounding document
changes. **Removal, separately:** see the report's (e) answer.

## Fix 3 (b): a test that can't fail, measured on changed lines

**Proposed (rung 3, advisory first):** StrykerJS mutation testing, scoped to a PR's changed source
lines and the test files the PR touched. It comments the mutants that survive. It gates only once it
is shown to go red on a real instance: #5264 before 2b3cd875 (the `if` that keeps the brief off the
workspace for a fixed list, mutated to `true`, should survive) and #5156's line-fold case.
**Unproven. Run those two before building.** A cheap rung-1 companion: `session-verify.spec.ts`
uses the shared `harnessStub`, which calls `cwd` the way a real harness does, instead of its own stub.

**Rejected:** a skill line for (d), since rung 3 already catches it and the error names the fix. A
new BP for (c)'s comment half, which is judgment that review caught. Re-proposing the
`vacuous-assertion` promotion (cycle 11 fix B), which is still with the owner.
