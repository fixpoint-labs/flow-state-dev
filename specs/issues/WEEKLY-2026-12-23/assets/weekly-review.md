# Weekly review · 23–30 Dec 2026

## Verdict

The week added net shape in the framework packages: one coder pick, one stall limit, one hung-tool deadline, file content on the existing resource writer. The thing to act on is the rename. Goal check rows still name folders the tree no longer has, and the new closing-goals gate reads those rows.

## The week in numbers

Window: pull requests created on or after 2026-12-23, through the run on 2026-12-30. The search returned 170.

| | |
|---|---|
| PRs opened | 170 |
| Merged | 119 |
| Closed without merging | 6. Counted, not reviewed |
| Still open | 45, of which 4 are drafts |
| Issue ids in titles | 66, plus 53 PRs with no issue id |
| Lines, summed per merged PR | +53,808 / −45,154 (a stack's later PR is counted again). Net +8,654 |
| Lines on `main` since `1b65ebd7f4` (the commit before 23 Dec) | +57,071 / −45,462 across 2,802 files. Net **+11,609** |
| `packages/*/src/index.ts` export lines | +14 / −3 |
| `mechanisms.yaml` | 0 ids added. The `resource` row now says content is text or one file |
| Classifier labels | 13 PRs `new-mechanism`, 13 `mechanism-overlap`. Treated as leads. The ones checked extend `model`, `resource`, `plugins`, or `app-ui-slots` |

The largest shipped threads are FIX-3450 (rename), FIX-3430 (keys, models, tokens), FIX-367 (resource files), FIX-3351 (one coder per agent), and the FIX-3400 sweep. About thirty plugin PRs are open and are not on `main`.

## In-flight map

Live Linear status was not available. "Incoming" means an open PR, or a merged spec whose implementation PR has not merged.

| Id | What it will change | State | Signal |
|---|---|---|---|
| [WEEKLY-2026-12-16](https://github.com/fixpoint-labs/flow-state-dev/pull/6819) | Mechanism list, `mixins.md`, Shift Manager workstream count | Spec PR open. Still on `main` | Not re-filed |
| [WEEKLY-2026-12-09](https://github.com/fixpoint-labs/flow-state-dev/pull/6574) | `.hook(` notes, kit folder, `readWorkforce` | Spec PR open | Not re-filed |
| [WEEKLY-2026-12-02](https://github.com/fixpoint-labs/flow-state-dev/pull/6286) | One retry loop | Spec PR open. `p-retry` still at `packages/engine/src/execution/retry.ts:9` | Not re-filed |
| [WEEKLY-2026-11-25](../../WEEKLY-2026-11-25/SPEC.md) | Drop the 80-character `echoes` match | Spec merged. Code unbuilt | `packages/workstation/src/lib/task-rounds.ts:34` |
| FIX-3436 #7021 | Cut-off answer retries or fails | Spec merged #6995. Impl open | Extends the mid-answer retry. Not a second loop |
| FIX-3452 | `outsideText` check | Spec merged #7007. No impl PR. Goal dir absent | Incoming |
| FIX-3435 #7016 | Work items replace the Workstream Kit | Epic spec merged #6974. Amendment open. Children not filed | Incoming. Do not keep a second PR review beside it |
| FIX-3353 #6797 #6914 | Reviewer plugin turns on the PR workstream | Open, DO NOT MERGE | Incoming. FIX-3435 takes this work |
| FIX-3457 #7015 | Remove Shift Manager | Open, −75k | Would delete the Shift Manager half of WEEKLY-2026-12-16 |
| #7017 #7019 | Model-off fallback; evaluator stall rests the account | Open bugfixes on FIX-3430 | Incoming. Correctness, not this spec |
| Plugin PRs | Example plugins | Open | Incoming. See Raise |
| #7010 FIX-3454, #6992 FIX-3448, #6969 FIX-3439 | PR manager, resource explorer, models gallery | Open | Incoming. Raise |

## Findings

| # | Kind | Severity | PRs | Where (`file:line`) | What happened | In-flight status | Smallest fix |
|---|---|---|---|---|---|---|---|
| 1 | Leftovers | Medium | FIX-3450 #7000, FIX-3455 #7009 | `specs/issues/FIX-3349/SPEC.md:45`. Gate: `scripts/validate-closing-goals.mjs:50-55`. Sweep: `docs/contributing/glossary.mjs:73` | The rename moved `goals/teammates-lab` to `goals/workstation-lab` and `goals/kitchen-sink-*` to `goals/testbed-*`. Goal check rows still name the old folders. The new gate fails a PR that closes one of those issues. The app-name sweep does not read `specs/` | unowned | Point those Goal check rows at the paths on disk. Make the sweep read Goal check rows |
| 2 | Incoherence | Medium | FIX-861 #6776 #6946 #6957 | `packages/core/src/blocks/generator.ts:595-605`. `docs/architecture/blocks.md:179`. `docs/architecture/execution-and-errors.md:271-288` | A generator now has stall limits (`firstChunkMs`, `chunkMs`, `stepMs`, default 4 minutes, error `timeout_error`). Tool limits are in the architecture docs. Model stall limits are not. Searched `docs/architecture`: 0 hits for those four names | unowned | One subsection beside the tool-limit paragraph, naming the three keys, the default, and `timeout_error` |

### 1. The gate reads Goal check paths the rename left behind

`goals/teammates-lab` is gone. `goals/workstation-lab/lists-who-you-can-talk-to` is on disk. FIX-3349's Goal check still names the old path (`SPEC.md:45`).

`node --input-type=module` calling `missingGoals("Closes FIX-3349", …)` returns `{ id: "FIX-3349", path: "goals/teammates-lab/lists-who-you-can-talk-to" }`.

`node specs/issues/WEEKLY-2026-12-23/poc/rename-and-stall/check.mjs` counts 50 specs and 54 missing Goal check paths under `goals/teammates-lab`, `goals/kitchen-sink-*`, `goals/teammates-desktop`, or `goals/app-kit/a-plugin-*-in-teammates`. Of the `teammates-lab` rows, 28 have a moved counterpart on disk. Five do not (`one-default-picks-the-coder`, `code-with-reaches-the-task`, `screen`, `lab`, `a-thread-from-a-reply`). `a-plugin-tab-in-teammates` has no `a-plugin-tab-in-workstation` directory. Two `kitchen-sink-talk` paths have no `testbed-talk` counterpart.

The glossary comment on `APP_NAME_FILES` (`glossary.mjs:72-73`) says published pages change at release, and a goal's `goal.md` records what was. Specs are not in that file list. The closing-goals gate made the Goal check row live.

The checker on this tree prints `FAIL · 54 stale Goal check paths` and exits 1. Today's `main` is the control that must fail.

Older missing Goal check paths (`goals/app-lab`, `goals/sessions-reach`, and the rest) predate this week. They are not this finding.

### 2. Architecture docs name the tool limit and not the model stall

FIX-3432 updated `execution-and-errors.md` with the tool `timeoutMs` and `withDeadline`. FIX-861 and the evaluator follow-up landed the generator `timeout` option and `timeout_error`. `blocks.md` still shows a generator with no `timeout`. `generator-identity.md` has 0 hits for `timeout`, `stall`, or `firstChunkMs`. A reader of the architecture contract learns one bound and not the other.

FIX-861's docs line named user docs, which change at release. Contributor architecture docs track `main`.

## Already handled by incoming work

| Candidate | Owner | Why it is not a finding |
|---|---|---|
| Mechanism list still teaches `replyRequested` and status `held`; `mixins.md` says ten tools; Shift Manager counts sessions as workstreams | WEEKLY-2026-12-16 #6819 | Still on `main`. Spec open. Not re-filed |
| `.hook(` notes, kit-folder overview, `readWorkforce` errors | WEEKLY-2026-12-09 #6574 | Still on `main`. Spec open. Not re-filed |
| Two retry loops, plain `TypeError` | WEEKLY-2026-12-02 #6286 | `p-retry` still imported. Spec open. Not re-filed |
| Finished-task report hidden by an 80-character match | WEEKLY-2026-11-25 | `echoes` at `packages/workstation/src/lib/task-rounds.ts:34`. Not re-filed |
| Cut-off answer retry | FIX-3436 #7021 | Incoming. Extends FIX-3375's path |
| One evaluator stall rests the whole account | #7019 | Open bugfix. Correctness. Not this spec |
| Turning a work model off fails the work | #7017 | Open bugfix. Correctness. Not this spec |
| Resource files beside attachments | FIX-367 | `fsd-file:` and `fsd-blob:` are two jobs. One blob slot. Architecture already says so |
| Debug listing of stored resources | FIX-3447 | Session debug reads and stored debug reads share helpers. Not a second store |
| Wait deadline | #6846 | One deadline path on `main` |
| Stall, hung tool, evaluator bound | FIX-861, FIX-3432 | `withDeadline` is the helper. Generator stalls use the SDK limits. Distinct jobs |
| Coder pick | FIX-3351, FIX-3295 | `codeWith` is gone from `packages/`. Delegates and preferred coder are two settings, not two picks |
| `userSession` | FIX-3349 | Sidebar reads `userSession !== "none"`. No second listing rule |
| Plugin slots | FIX-3278, FIX-3345, FIX-3398 | One `workstation` kit slot family |
| Shared plugin test host | #6909 | Landed at `packages/workstation/test/example-plugin-host.ts` |
| Closing-goals as a second goal runner | FIX-3455 | It checks that a named path exists. It does not run the goal |

## Raise on incoming work

Do not build these here. The incoming PR should change.

- **#6806, #6820, #6914.** Still add files under `packages/teammates/`, which `main` deleted. #6806 and #6820 still vendor `example-plugin-host.ts`. Rebase onto `packages/workstation`. Point tests at the shared host #6909 landed.
- **#6914 / FIX-3353.** DO NOT MERGE. FIX-3435 piece 6 takes the reviewer plugin's work. Do not land a second PR review beside the workstream the epic deletes.
- **#7010.** Pull Request Manager plugin. Align with FIX-3435's item list. Do not add a second PR board.
- **#6969.** Models Gallery. Read the FIX-3430 settings list. Do not add a second catalog.
- **#6992.** Resource Explorer. Call the FIX-3447 debug reads. Do not add a third resource browser.
- **FIX-3457 #7015.** If it merges, the Shift Manager half of WEEKLY-2026-12-16 goes with the app. That spec should drop that item, not this one.

## Patterns to encode

One class, for `distill-lessons`. A rename moves folders, and a later gate reads a pointer the rename did not move. FIX-3450 moved `goals/teammates-lab`. FIX-3455 then failed a close whose spec still names that folder. The glossary sweep does not read `specs/`, so the old name stayed green.

A second class, not yet two shipped threads: open plugin PRs still write into `packages/teammates/` after the package moved.

## What you didn't cover

- **Closed without merging (6):** #6816, #6927, #6932, #6972, #6973, #6997. Counted. Not reviewed.
- **Linear.** `LINEAR_API_KEY` is unset and no Linear MCP tools are connected. Incoming work was judged from retained specs, open PRs, and whether a merged non-spec PR names the id. This review's issue was not filed. The directory id is `WEEKLY-2026-12-23`.
- **Open plugin diffs** (~3–8k lines each) were checked for stale package paths, the shared test host, and collisions with framework mechanisms, not read line by line.
- **`graft` is not installed** on this machine. Counts are from `rg`, `git`, and the closing-goals helper.
- **User docs and `docs/contributing/docs-revamp/`.** The glossary exempts docs-revamp as a record of what was. Fact sheets still cite `apps/kitchen-sink`. Not this spec.
- **Low, not in the spec.** `packages/workstation/CHANGELOG.md:1` still titles the package `@flow-state-dev/teammates`. History. The README already says workstation.
- **Low, not in the spec.** `packages/harness-manager/src/manager.ts:1090` has a private `withDeadline` that only stops waiting. Core's `withDeadline` also abort. Same name, older than this week.
- **Low, not in the spec.** `mechanisms.yaml` `resource` row does not name the `attachment` overlap. Architecture already separates `fsd-file:` and `fsd-blob:`.
- **Tripped over, correctness, owned elsewhere.** #7019 and #7017.
- **Older missing Goal check paths** (37 specs) predate the rename. Not this week.
