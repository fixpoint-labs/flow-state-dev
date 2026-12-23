# Weekly review · 16–23 Dec 2026

## Verdict

The week added net shape. Two epics folded several ways of asking, holding and reviewing into one verb each, and the workstreams kit coined one meaning for *workstream*. The thing to act on is the grounding that still teaches the old verbs, plus Shift Manager still counting owner sessions as workstreams.

## The week in numbers

Window: pull requests created on or after 2026-12-16, through the run on 2026-12-23. The search returned 140.

| | |
|---|---|
| PRs opened | 140 |
| Merged | 113 |
| Closed without merging | 3. Counted, not reviewed |
| Still open | 24, of which 11 are drafts |
| Issue ids in titles | 63, plus 31 PRs with no issue id |
| Threads | 94 |
| Lines, summed per merged PR | +95,630 / −80,314 (a stack's later PR is counted again). Net +15,316 |
| Lines on `main` since `4777abfa08` (the commit before 16 Dec) | +98,727 / −82,675 across 3,280 files. Net **+16,052** |
| `packages/*/src/index.ts` export lines | +34 / −14 |
| `mechanisms.yaml` | 2 ids added (`workstream`, `pull-request-workstream`). `capability` renamed to `mixin` in the 60-day window; this week's diff shows that rename landing on `main` |
| Classifier labels | 13 PRs `new-mechanism`, 16 `mechanism-overlap`. Treated as leads. The ones checked extend `task`, `session-board`, `workstream`, `plugins`, `utility-block`, or `model` |

The largest shipped threads are FIX-3298 (smaller task API) and FIX-3307 (Workstream Kit). FIX-3132 moved goal runners onto the goal DSL (+21,108 / −21,995 summed). Eight open plugin PRs add about 3–5k lines each and are not on `main`.

## In-flight map

Live Linear status was not available. "Incoming" means an open PR, or a merged spec whose implementation PR has not merged.

| Id | What it will change | State | Signal |
|---|---|---|---|
| [WEEKLY-2026-12-09](https://github.com/fixpoint-labs/flow-state-dev/pull/6574) | Three stale sentences: `.hook(`, kit folder, `readWorkforce` | Spec PR open. Still on `main` | Not re-filed |
| [WEEKLY-2026-12-02](https://github.com/fixpoint-labs/flow-state-dev/pull/6286) | One retry loop. A plain `TypeError` fails once | Spec PR open. `p-retry` still in `packages/engine/src/execution/retry.ts:9` | Not re-filed |
| [WEEKLY-2026-11-25](../../WEEKLY-2026-11-25/SPEC.md) | Drop the 80-character match that hides a finished task report | Spec merged. Code unbuilt | `echoes` still at `packages/teammates/src/lib/task-rounds.ts:34` |
| FIX-3351 | One coder per coding agent. *Code with* goes | Spec merged #6715. No implementation PR | `codeWith` still in Teammates |
| FIX-3349 | `userSession`: ongoing, as-needed, or none | Spec merged #6742 #6746 #6751. No implementation | `userSession` absent from `packages/` |
| FIX-3316 | Workstream Kit closure goal check | Spec merged #6738. Goal dir absent | `goals/workstream-kit/` has the two child checks only |
| FIX-3295 #6778 | Choose which coders a teammate can hand work to | Spec merged. Impl open | Builds toward FIX-3351 |
| FIX-3370 #6777, FIX-3371 #6803, FIX-3375 #6801, FIX-861 #6776, FIX-3398 #6798/#6799 | Tools off, Threads, mid-answer retry, stall timeout, plugin screens | Specs merged. Impl open | Not reviewed as shipped |
| FIX-3353 #6797, FIX-3259 #6556 | Reviewer plugin spec; credential-free demo spec | Specs open | Not built |
| Plugin PRs #6804–#6812, #6581, #6571 | Example plugins and Catch me up | Open, several drafts | Incoming. See Raise |
| #6521 FIX-3174, #6318, #5508 | agents-skills plugins; project specs | Open from before the window | Not this week's net |

## Findings

| # | Kind | Severity | PRs | Where (`file:line`) | What happened | In-flight status | Smallest fix |
|---|---|---|---|---|---|---|---|
| 1 | Incoherence | Medium | FIX-3298 children #6627 #6638 #6639 #6640 #6642, wrap #6655 | `docs/mechanisms/mechanisms.yaml:642`, `:376`, `:866`, `:873`. `docs/architecture/mixins.md:71-72`. Code: `packages/orchestration/src/tasks/schema/task-status.ts:12-16`, `packages/orchestration/src/skills/task-tools-mixin.ts:2141`, `packages/workforce/src/messages/message-tool.ts:43-44` | The epic replaced `held` with `waiting`, cut the filer tools to four, and made `tell` refuse `replyRequested` and `wait`. The mechanism list and `mixins.md` still teach the old model. The tell sweep reads architecture markdown and not `mechanisms.yaml`, so the stale row stays green | unowned | Rewrite those four mechanism clauses and the mixins sentence to the code. Point the tell-names sweep at `docs/mechanisms/mechanisms.yaml` |
| 2 | Inconsistency | Medium | FIX-3309 #6691, FIX-3310 #6687, glossary rewrite in that set | `packages/shift-manager/src/lib/tasks.ts:87-93`, `packages/shift-manager/src/surfaces/ShiftCoordinator.tsx:181-182`. Tests: `shift-coordinator.test.ts:156`, `shell.test.tsx:512` | The kit coined *workstream* as milestone work with a progress entry. Shift Manager still counts distinct `ownerSessionId`s and prints "N workstreams". The glossary says a workstream is not a task | unowned | Count sessions. Rename the field, the sentence, and the two tests |

### 1. The mechanism list still describes the API the epic removed

`taskStatusSchema` is `queued`, `running`, `waiting`, `done`, `failed`, `cancelled`. `buildTaskTools` returns four filer tools, or those four plus `retryTask` on an action. `TELL_TOOL` is `tell`. `RETIRED_TELL_OPTIONS` refuses `replyRequested`, `wait` and `deadline`. `askSession` owns the blocking worker question.

Searched `replyRequested` in `packages/**/src`: 0. `defineSessionBoard`, `holdTaskForUser`, `filedByTask`, `PIECE_OF`, `keptOpenBy` in `packages/**/src`: 0. `held` as a task status in `packages/orchestration/src/tasks/schema`: 0. `ten tools` under `docs/architecture`: 1 (`mixins.md`). `replyRequested` in `docs/mechanisms/mechanisms.yaml`: 1. `status held`: 1. `holdTaskForUser`: 1. `sendMessage({ wait })`: 1.

`docs/architecture/dispatched-work.md:358` already says no tool calls `wait-for-reply` since FIX-3299. `docs/architecture/items.md:357` already attributes `workforce:sent` to `tell`. The mechanism list and `mixins.md` are the two contributor surfaces that did not move.

`node specs/issues/WEEKLY-2026-12-16/poc/stale-grounding/check.mjs` on this tree prints `FAIL · 7` and exits 1.

### 2. Shift Manager still counts workstreams that are sessions

`shiftSummary` sets `workstreams` to the number of distinct `ownerSessionId`s among in-flight tasks. The coordinator prints that number as workstreams. Glossary entry *Workstream*: "Work that runs in milestones to a checked done… Not a task, and not an area of a project."

Searched `workstream` in `packages/shift-manager/src`: 8 hits. FIX-3310 D1 left Shift Manager's other surfaces untouched when it removed project workstreams. That decision did not keep a second meaning of the word the kit then coined.

## Already handled by incoming work

| Candidate | Owner | Why it is not a finding |
|---|---|---|
| `.hook(` in two pending notes, kit-folder overview, `readWorkforce` hire errors | [WEEKLY-2026-12-09](https://github.com/fixpoint-labs/flow-state-dev/pull/6574) | Still on `main`. Spec open. Not re-filed |
| Two retry loops, plain `TypeError` | [WEEKLY-2026-12-02](https://github.com/fixpoint-labs/flow-state-dev/pull/6286) | Still on `main`. Spec open. Not re-filed |
| Finished-task report hidden by an 80-character match | [WEEKLY-2026-11-25](../../WEEKLY-2026-11-25/SPEC.md) | `echoes` still at `task-rounds.ts:34`. Not re-filed |
| *Code with* still on Teammates | FIX-3351, spec merged | Implementation not found. Incoming |
| Teammates still lists workers by flow, not `userSession` | FIX-3349, spec merged | `userSession` absent from `packages/`. Incoming |
| Workstream Kit closure goal not on `main` | FIX-3316, spec merged | The closure implementation is that issue's. Not this spec |
| Mid-answer retry as a fourth model-call retry | FIX-3375, spec merged, impl open #6801 | The spec names the fourth way and accepts it. Align with that spec. Do not fold it into `retry-policy` from here |
| Stall timeout labelled `new-mechanism` | FIX-861, impl open #6776 | Extends `model`. Not a second retry |
| Compaction labelled `new-mechanism` | FIX-2174 #6575 | Extends `historySummary` / `utility-block`. Not a second memory path |
| Two GitHub follows of one pull request | FIX-3315, epic FIX-3307 | `follow-pull-request.ts:25-28` says the workstream follow is a second subscription, and the task follow stays. Specified |
| `sendMessage` still exported | FIX-3299 | Delivery function. The public tool is `tell`. Glossary keeps the function name |
| Goal DSL beside 24 legacy runners | FIX-3132, #6680 | Dual-read with a shrink list. New non-DSL runners are refused |
| CLAUDE.md missing `@flow-state-dev/app` and Teammates | Previous review, Low | Still true. Low. Not this spec. `workstreams` and `projects` rows were added this week |

## Raise on incoming work

Do not build these here. The incoming PR should change.

- **#6804, #6806, #6807, #6808, #6809, #6810, #6811, #6812.** Each adds `packages/teammates/test/example-plugin-host.ts`, 165 lines, SHA256 `7752adfb…` on #6804, #6807 and #6812. `main` has no such file. Land the helper once, then point the other plugin PRs at it.
- **#6581.** Open, labelled DO NOT MERGE, conflicting. Its kit still describes `tabs` / `tabItems`. `main` has `sidebars`, `panelTabs`, `replyButtons`, `sheets`. Rebase onto the slot family, or close it. Do not add a `taskReview` slot beside those.
- **FIX-3353 #6797.** The open spec turns on the Pull Request workstream from a reviewer plugin. Keep one reviewer path with FIX-3315. Do not add a second review beside the workstream.

## Patterns to encode

One class, for `distill-lessons`. An epic lands a vocabulary change in code and in the glossary, and the mechanism list is not in the sweep that reads retired names. FIX-3299 retired `replyRequested` in code and in `docs/architecture/*.md`. `docs/mechanisms/mechanisms.yaml:866` still names it. The same week, FIX-3301 retired task status `held` in code; the `task` row still says "status held".

A second class, not yet two threads of shipped code: eight incoming plugin PRs each vendor the same 165-line test host.

## What you didn't cover

- **Closed without merging (3):** #6611, #6606, #6589. Counted. Not reviewed.
- **Linear.** `LINEAR_API_KEY` is unset and no Linear MCP tools are connected. Incoming work was judged from retained specs, open PRs, and whether a merged non-spec PR names the id. This review's issue was not filed. The directory id is `WEEKLY-2026-12-16`.
- **Open plugin diffs** (~3–5k lines each) were checked for the shared test host and slot use, not read line by line.
- **#6581** was judged from the conflicting head against `main`'s `kit.mts`, not after a rebase.
- **`graft` is not installed** on this machine. Counts are from `rg` and from the checker.
- **User docs and `docs/contributing/docs-revamp/**`.** Still describe `sendMessage` and `projectCoordinator`. Written at release. Not this spec.
- **Low, not in the spec.** `PluginDraftCard.tsx` and `PluginChangeCard.tsx` share the approve-and-restart shell. Two cards, one interaction. Local.
- **Low, not in the spec.** `docs/internal/design/workforce-coordination-concept.md` still lists `sendMessage` in the worker tool set.
- **Low, not in the spec.** `utility-block` in `mechanisms.yaml` does not mention compaction. FIX-2174 extended `historySummary`.
- **Tripped over, correctness, not filed.** #6665 is an open bugfix for `OrgBindingMismatchError` when `orgId` is omitted.
