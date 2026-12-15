# Cycle 36 — coder selection epic wrap (FIX-2876) (2026-12-11)

Part of the [cycle ledger](../cycle-ledger.md), whose header defines the feedback classes and reading labels.

**One epic spec, three post-merge epic amendments, seven child spec PRs (two are amendments, #5611 and #6087), and twenty
implementation PRs, from 11-22 23:36 to 12-11 13:02. Direction took 26 review passes over 11 artifacts
(2.4). Implementation took 3.5 Gitar and Codex passes per PR (cycle 35: 2.1; cycle 34: 1.9). Four of the
twenty PRs carry 40 of the 70 passes and 85 of the 120 findings, and all four are mechanisms at a trust
boundary. The epic spec was amended three times on the day it merged, once because the owner changed
direction and once because a High finding showed a model-filed task could leave plan mode. Four bugs in
the same job were filed after their children merged, and none came from the closure, which merged last.**

**Method: scope.** The epic's eight Linear children (GraphQL, read-only) plus the epic's own PR family,
cross-checked against each issue's PR attachments: #5571 (epic), #5603, #5605, #5612 (amendments),
#5604, #5611, #5606, #5607, #5614, #5615 and #6087 (spec PRs, #5611 and #6087 amendments), and the twenty
implementation PRs in the table. For each PR we read reviews, inline findings with replies, commits and
timestamps (REST). **Passes** count distinct (bot, commit) pairs with a top-level finding, from Gitar,
Codex and Greptile, counting a "Checked ..." reply as no finding. Cursor's automations are counted apart
as **notes**, as in cycle 35. The shared `jhoffner` login carries the owner's and the agents' replies and
is not counted. **A direction artifact's round is a pass.** Direction approval is not in the review
data, so merge time is the endpoint and is labelled. Finding classes were read from the finding text for
the PRs named in the classes below; the long tail of Codex edge-case findings on #6025, #5802, #5631 and
#5633 is `missed-edge-case` by default and is not individually re-read. **Not scored:** carry of earlier
cycles' fixes.

### Direction artifacts

| PR | Passes | Notes | Endpoint | Shape of the review | Felt off? |
|---|---|---|---|---|---|
| [#5571](https://github.com/fixpoint-labs/flow-state-dev/pull/5571) epic | 2 | 7 | merge 11-23 14:39 | Closure legs skipped message and door routes; the selected harness id was not persisted before resume (`missed-edge-case`). Cursor: a model-filed task can leave plan mode, and a model name was accepted when the catalog was missing (`design-off`) | yes, plan |
| [#5603](https://github.com/fixpoint-labs/flow-state-dev/pull/5603) FIX-2616 amend | 1 | 4 | merge 11-23 16:18 | Figure caption kept the superseded story (`stale-restatement`). Cursor High: moving the plan boundary onto a run setting takes the permission boundary off the field the stamp covers | no |
| [#5605](https://github.com/fixpoint-labs/flow-state-dev/pull/5605) plan is server-owned | 2 | 5 | merge 11-23 16:20 | `plan` marked server-owned with nothing enforcing it before FIX-2599 (`missed-edge-case`); Q-A still showed the old shape (`stale-restatement`) | no |
| [#5612](https://github.com/fixpoint-labs/flow-state-dev/pull/5612) phases become modes | 4 | 5 | merge 11-23 17:41 | Owner changed direction (not rework). Then: lock-on-mode refusal specified but never done at filing, legacy marker read after the strict parse, dual-read bypassing the manager's phase check. One claim argued in four passes (below) | no |
| [#5604](https://github.com/fixpoint-labs/flow-state-dev/pull/5604) FIX-2878 spec | 1 | 7 | merge 11-23 16:18 | Cursor's seven were mostly below the bar (`nit`) | no |
| [#5611](https://github.com/fixpoint-labs/flow-state-dev/pull/5611) FIX-2878 amend | 3 | 4 | merge 11-23 17:41 | A default changing between filing and first claim escaped input checks; legacy phases coerced; history before the problem (`philosophy-drift`, BP-039). Three bots raised the first in one round | no |
| [#5606](https://github.com/fixpoint-labs/flow-state-dev/pull/5606) FIX-2877 spec | 2 | 3 | merge 11-23 17:41 | Ordinary | no |
| [#5607](https://github.com/fixpoint-labs/flow-state-dev/pull/5607) FIX-2879 spec | 3 | 7 | merge 11-23 17:42 | Ordinary; Cursor reuse notes | no |
| [#5614](https://github.com/fixpoint-labs/flow-state-dev/pull/5614) FIX-2894 spec | 4 | 8 | merge 11-23 18:43 | 9 findings across four passes on the filing pipeline's order and the stamp (`missed-edge-case`, `spec-ambiguity`) | no |
| [#5615](https://github.com/fixpoint-labs/flow-state-dev/pull/5615) FIX-2883 spec | 4 | 8 | merge 11-23 21:31 | Closure coverage gaps: reload, routes (`missed-edge-case`) | no |
| [#6087](https://github.com/fixpoint-labs/flow-state-dev/pull/6087) FIX-2878 amend to shipped | 0 | 5 | merge 12-02 18:41 | Cursor only; all optional | no |

### Implementation

| PR | Passes (G+C+Gr) | Findings | Cursor notes | Shape of the rework | Felt off? |
|---|---|---|---|---|---|
| [#5626](https://github.com/fixpoint-labs/flow-state-dev/pull/5626) 2877 p1 | 2 | 2 | 3 | Ordinary | no |
| [#5630](https://github.com/fixpoint-labs/flow-state-dev/pull/5630) 2877 p2 | 2 | 3 | 1 | Ordinary | no |
| [#5633](https://github.com/fixpoint-labs/flow-state-dev/pull/5633) 2877 p3 | 7 | 14 | 5 | Server-selected assignee: each pass found a write path that skipped the revalidation (create, batch, `updateTask`, target resolution, replay) | no |
| [#5664](https://github.com/fixpoint-labs/flow-state-dev/pull/5664) 2877 p4 | 2 | 2 | 3 | Ordinary | no |
| [#5694](https://github.com/fixpoint-labs/flow-state-dev/pull/5694) 2878 p1 | 5 | 6 | 3 | Ordinary | no |
| [#5802](https://github.com/fixpoint-labs/flow-state-dev/pull/5802) 2878 p2 | 8 | 18 | 4 | Frozen settings keyed by a record: deleted-and-recreated ids, renamed modes' former keys, legacy rows, follow-up chains. 21 commits (b) | no |
| [#5979](https://github.com/fixpoint-labs/flow-state-dev/pull/5979) 2878 p3 | 4 | 5 | 4 | Ordinary | no |
| [#6025](https://github.com/fixpoint-labs/flow-state-dev/pull/6025) 2878 p4 | 16 | 33 | 1 | The plan-write check (b). 15 commits | yes, see (b) |
| [#6077](https://github.com/fixpoint-labs/flow-state-dev/pull/6077) 2878 p5 | 0 | 0 | 0 | One commit, goal files only, no review | no |
| [#6092](https://github.com/fixpoint-labs/flow-state-dev/pull/6092) 2879 p1 | 2 | 2 | 3 | `setSessionFields` held or deferred behind a turn and landed out of order (`missed-edge-case`) | no |
| [#6134](https://github.com/fixpoint-labs/flow-state-dev/pull/6134) 2879 p2 | 1 | 1 | 7 | Lineage recheck | no |
| [#6144](https://github.com/fixpoint-labs/flow-state-dev/pull/6144) 2879 p2 follow-up | 0 | 0 | 2 | Optional only | no |
| [#6145](https://github.com/fixpoint-labs/flow-state-dev/pull/6145) 2879 p2b | 4 | 5 | 3 | Carried settings read at session birth rather than for the active task; ancestry unvalidated | no |
| [#6207](https://github.com/fixpoint-labs/flow-state-dev/pull/6207) 2879 teammates | 2 | 3 | 5 | A re-run could file against a pick another tab superseded; an unused import (`nit`) | no |
| [#5631](https://github.com/fixpoint-labs/flow-state-dev/pull/5631) 2894 | 9 | 20 | 4 | Filing pipeline: ambiguous door-to-installation match, stamp not cleared on unchecked edits, worker record resolved twice, null input. 10 commits (b) | no |
| [#6222](https://github.com/fixpoint-labs/flow-state-dev/pull/6222) 3123 | 1 | 1 | 4 | Bug fix | no |
| [#6243](https://github.com/fixpoint-labs/flow-state-dev/pull/6243) 3138 | 2 | 2 | 2 | Bug fix. Gitar: filing checks the stored plan, the claim the resolved one. Agreed it predates the PR and declined | no |
| [#6247](https://github.com/fixpoint-labs/flow-state-dev/pull/6247) 3141 | 2 | 2 | 1 | Bug fix. A package-root export dropped without being asked (`design-off`); resolved by recording it as deliberate (BP-034) | no |
| [#6274](https://github.com/fixpoint-labs/flow-state-dev/pull/6274) 3142 | 0 | 0 | 3 | Bug fix | no |
| [#6295](https://github.com/fixpoint-labs/flow-state-dev/pull/6295) 2883 closure | 1 | 1 | 4 | A hire check that passed on any refusal (`vacuous-assertion`), fixed. Cursor's four notes: three hardening suggestions, one approving a reuse (e) | no |

**Load.** Direction: 26 passes over 11 artifacts (2.4; cycle 35: 1.5). The epic itself took 2 passes
and was amended 3 times within 3 hours of its merge (a). A fourth amendment, #6367 (lock-on-hire and a person's assignment as the pick, merged 12-11 17:27), came after the closure merged and is not scored. Implementation: 70 Gitar, Codex and Greptile
passes over 20 PRs (3.5; cycle 35: 2.1), 120 findings, 62 Cursor notes. **Four PRs (#6025, #5631, #5802,
#5633) took 40 passes and 85 findings (57% and 71%)**; the other sixteen took 1.9 passes each, which is
cycle 34's level.

**Classes.** Direction: `missed-edge-case` and `spec-ambiguity` dominate; `design-off` 2 (#5571 plan
boundary, #5603 plan boundary), `stale-restatement` 2 (#5603 caption, #5605 Q-A), `philosophy-drift` 1
(#5611), `nit` the rest of Cursor's. Implementation: `missed-edge-case` is all but three named findings:
`design-off` 2 (#6247 export, #5631's registry that never released installations), `nit` 1
(#6207's unused import, excluded from the signal). Reading labels: `vacuous-assertion` 1 (#6295's
hire check), `overclaim` 1 (#6025 header: the check "names any file that differs", which it did not for
ignored paths).

**design-off: 2 (direction).** **Claims (looped / settled / verdicts):** 1 / 0 / — on #5612: whether a
write may still carry the legacy `harnessFeature` marker was argued at 16:57, 17:00, 17:03 and 17:06
and resolved by refusing it at write time. No POC was requested.

**Reviewer exhaustion:** none. **Merged with a finding open:** none unanswered.

- **(a) Three amendments to a merged epic in one afternoon.** #5571 merged at 14:39 on 11-23. #5603
  (FIX-2616's carrier), #5605 (plan is server-owned) and #5612 (phases become modes) merged between 16:18
  and 17:41. #5612 is the owner changing direction, not rework. #5605 follows from Cursor's High on #5571
  that a model-filed task could leave plan mode, which the epic had not closed. **Recorded.** The cost
  was three more direction passes on three more PRs; no child had started. A fourth,
  #6367, followed on 12-11 after FIX-3142's bug (c); it opened and merged after #6295 and is not in the counts.
- **(b) A mechanism at a trust boundary takes a pass per variant.** #6025's plan check started as "a
  read-only run that writes a file, switches HEAD or moves its branch fails". Codex then found, one pass
  at a time, ignored paths, FIFOs, symlinked config, hard links, sparse-checkout patterns, submodules,
  index flags, oversized files, file modes, `core.fileMode=false` and `core.symlinks=false`, and Gitar
  found false positives for several of those fixes (a preview build's config write failed a concurrent
  plan run). That is 33 findings over 16 passes and 15 commits. #5802 did the same over frozen settings
  keyed by a task id (recreated ids, renamed modes' former keys, legacy rows, chains: 18 findings, 8
  passes). #5631 and #5633 were the same on write paths: a new path (batch create, `updateTask`, target
  resolution, a raw handle) each pass. The spec for each named its invariant. **None named where the
  check stops.** The enforcement that exists is `access: "read-only"` on the harness, which the check
  detects a leak of. **Recorded; no proposal** (see below).
- **(c) Escaped defects found by use, not by the closure.** FIX-3123 (a follow-up on a plan-run task ran
  as a plan run), FIX-3138 (a pick stores no plan), FIX-3142 (a person's board assignment to a coder
  locked to a harness refused `harness_locked`) and FIX-3141 (two apps cannot open inventories on one
  store) were filed 12-06 to 12-08, after their children merged. Three are the same job: an entry path
  the fill order did not reach. The closure (#6295) opened 12-09 and merged 12-11, after all four, so it
  was a regression check for them, not a gate. **Recorded.** The spec merged 11-23 and the closure
  waited two weeks for its children; the epic's done criterion ran last by construction.
- **(d) Cursor's notes on children were mostly right and mostly declined.** Of 62 notes, the defects
  were few (#6134's missing second-principal test, #6247's occupied writer-session id). The rest were
  `/simplify` suggestions, answered in one line.
- **(e) Three of the closure PR's four Cursor notes are optional hardening (the fourth approved spreading `OWN_CODER` into `HOST_CONTROLS` as the right reuse), recorded as follow-up candidates, not
  reopened.** (1) An unknown `GOAL_CONTROL` name in the closure host becomes `patches === undefined` and
  the plain goal runs, where the own-coder `run.mts` rejects it up front. (2) `GOAL_OWN=1` skips every
  roll-up row and never consults `rows.mts`' `RowSpec.own`. (3) About 75% of the closure's `host.mts`
  tracks `a-task-runs-on-its-own-coder/run.mts` `boot()`, which suggests a shared harness-kit goal host.
  The audit confirmed (3) at 73% (119 of 163 lines verbatim) and it is filed as FIX-3192. (1) and (2) are
  not filed: neither has failed a run, and the host is a goal fixture.

**Epic row:** `ways per job: pick a coder for a coding task 11→1 (the epic's count of eleven places; one fill order and one claim
order on main, audited; two re-spellings of the order remain, FIX-3193) · set an app's default coder
8→2 (Teammates' four knobs, Shift Manager's env var, own flow and two lists, to one `defaultHarness` fed
by one env var in each app) · check a task's input 5→2 (createTask's record, `assertProjectFor`,
`harnessTaskInputSchema`, `namesProject`, the `harnessFeature` parse, to the declaration's filing and claim
checks; fixed boards keep `harnessTaskInputSchema` by the epic's ruling) · say a task needs a project
2→3 (`assertProjectFor` and `needsProject`, to the board's `hasProject`, the raw handle's `has` and
`runProjectOf`, the first two disagreeing on follow-ups and anchored writes; no keep-ask; FIX-3194) ·
declare a per-session value 1→1 (the `sessionFields` config key replaced by the keyed slot, no alias) ·
stand up a coding-task goal host 1→2 (the closure's `host.mts` is a copy of the own-coder goal's `boot()`; the spec
said composed from `goals/lib`; no keep-ask; FIX-3192)`.

**Job audit, additions considered.** From the five issue specs' question-7 tables and the merged diffs.
- `codingTaskInput` / `codingTaskInputSchema`, with `mode`, `issue`, `plan`, `harness`, `model`; the
  harness kit's filler; `lock:` on a worker's file; five frozen run-row fields; `model` on
  `HarnessFeeds`; `defaultModel` on `Harness`; `defaultHarness` (FIX-2878, FIX-2877): pick a coder for a
  coding task.
- `modes`, `defaultMode`, `ModeSpec` (renamed from `PhaseSpec`), `codingMode`, `approveTools`, the
  worker-settings options on `coder`, `retiredSettings` on a worker-flow registration, the default coder
  in the kit's context (FIX-2877): pick a coder (modes) and refuse a retired option by name.
- `workforce.slots.sessionFields` with `written`, `fields?` on the respond action and on the client's
  `send`, `codeWith`, the model-list view, the filler's four sources (FIX-2879): declare a per-session
  value; pick a coder.
- `taskInputSchema` / `workerTaskEntry({ inputSchema })`, the filing check on every write path, the
  `filledFor` stamp, the claim parse, `inputSchema` on a `listDelegates` row (FIX-2894): check a task's input.
- The closure goal directory, its host, lab and fourteen controls (FIX-2883): goal tooling; stand up a
  coding-task goal host.
- A plan-run postcheck and `Harness.access: "read-only"` used as the plan mark (FIX-2878).

Jobs with two or more additions or no comparing spec, audited once each with `audit-coherence` across
packages (read-only):
- **Pick a coder.** One fill order (`filledSettings`) and one claim order (`resolveSettings`), every route
  reading the frozen record. Left over: `runOf` in `coding-board.ts` and `instructedPick` in `code-with.ts`
  each re-spell the order; `modeIn` and `modeOfTask` have the same body; two readers wrap `models()` the
  same way with no shared cache. **Fold candidate FIX-3193.** Shift Manager's `openLab` picks the only
  listed harness when none is named, where the kit throws; not filed, the host's rule may be intended.
- **Check a task's input.** The declaration replaced the per-reader parses. `project` stayed out of
  `codingTaskInputSchema`, so a malformed project is refused at run time and the requirement is written in
  three places, two of which disagree. **Fold candidate FIX-3194.** `harnessTaskInputSchema` and
  `codingTaskInputSchema` read as one thing to a reader; the audit suggests a rename, not filed (the
  glossary decides it).
- **Goal host.** The duplication at (e); **FIX-3192**, related to FIX-2801.

Filed, deduped against a Linear text search and FIX-2801: FIX-3192, FIX-3193, FIX-3194, each related to
FIX-2876, in "Framework simplification & cleanup", in Backlog.

## Proposal: none

The recurring shape is (b): four PRs where Codex finds the next variant each pass. It is not proposed as
a grounding change, for three reasons.
- **One cycle, four mechanisms.** The four are an identity check, a filesystem check, a pipeline and a
  write-path guard. No earlier cycle's entry records this shape as a class (`missed-edge-case` is the
  baseline class in every cycle, so its share says nothing). A rule written from one epic is an opinion.
- **No rung fits yet.** There is nothing to lint or type: the stopping line of a detection check is a
  judgment the spec makes. The nearest existing rule, BP-043, already says to subtract first and name the
  guard that holds; whether it was applied across #6025's 15 commits is for the watch item to show, not a gap in the text.
- **The structural catch is cheap and unwritten.** If the next cycle shows the shape again, the candidate
  is one line in the `issue-spec` checklist: for a check that detects a harness's leak, name the
  enforcement it backstops and the variants it will not cover. Track it against #6025's 16 passes.

Watch item for cycle 37: implementation passes on mechanism PRs at a trust boundary, against this
cycle's 3.5 and 40-of-70.
