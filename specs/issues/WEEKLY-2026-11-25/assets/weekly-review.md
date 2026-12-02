# Weekly review · 25 Nov–2 Dec 2026

## Verdict

The week added net shape. The large threads extended mechanisms that were already there: one named reach and one read across an owner's sessions, one access level on the place, one commit and diff reader, one run report, and run settings frozen at the first claim. The thing to act on is the task feed, which hides a report by matching text after the same week's decision said not to.

## The week in numbers

Window: pull requests created on or after 2026-11-25, through the run on 2026-12-02.

| | |
|---|---|
| PRs opened | 238 |
| Merged | 221 |
| Closed without merging | 8 (counted, not reviewed) |
| Still open | 9 |
| Issue threads | 125, plus 68 merged PRs with no issue id in the title, reviewed on their own |
| Lines, summed per merged PR | +91,889 / −22,940 (a stack's later PR is counted again) |
| Lines on `main` since the commit before 25 Nov | +89,861 / −17,953 across 1,729 files. Net **+71,908** |
| New `mechanisms.yaml` ids | 0. The harness and harness-manager job text was updated in place |
| Classifier labels | 21 PRs `new-mechanism`, 28 `mechanism-overlap`, 30 with either. Treated as leads. The ones checked extend an existing row |

## Findings

| # | Kind | Severity | PRs | Where | What happened | In-flight status | Smallest fix |
|---|---|---|---|---|---|---|---|
| 1 | Incoherence | Medium | FIX-3019 (#5976, #5984) and the Teammates feed in that set | `labs/teammates/src/lib/task-rounds.ts:34` and `:73` | The feed drops the latest round's report message only when an 80-character prefix or suffix matches the stored answer. [FIX-3019's decisions](../../FIX-3019/DECISIONS.md) say the last assistant message before the stop is the report, and they drop a prefix match | unowned | Drop that message by position when the result is on top, as the review path already does |

### 1. The text match

`taskRounds` already finds the report as the last assistant message of the round. On the review path it drops that message whenever the review is on top. On the result path it drops it only when `echoes` says the text matches. A stored answer that is a cut from the middle, or a rewrite, leaves the message in the steps. That is the "repeat hidden by matching text" state FIX-3019 lists under *Not done if*.

Searched `echoes`, `withoutEchoed`, and `ECHO_WINDOW` under `labs/` and `packages/`. One function. `withoutEchoedAnswer` is already gone. `wholeReport`, `answerBlocks`, and `reviewPromptParts` are gone. The registry `run-report` copies in Teammates, Shift Manager, Kitchen Sink, and the Claude Code-style lab are byte-identical.

## Already handled by incoming work

| Candidate | Owner | Why it is not a finding |
|---|---|---|
| Lineage, `sharedToLineage`, filing-session ids, and the task-chain record still sit beside `ctx.resources.at` | [FIX-2947](../../FIX-2947/SPEC.md) | The spec still removes them. The week shipped reach first, which the epic said was the interim |
| Per-user records still keyed by a session value | [FIX-2948](../../FIX-2948/SPEC.md) | The spec still moves them |
| `@flow-state-dev/workspace/internal` grew (`commitInPullRequestHead`, `switchedBranch`) while the merged epic says the subpath must not exist | FIX-2927, open draft [#5985](https://github.com/fixpoint-labs/flow-state-dev/pull/5985) | **Raise on FIX-2927.** The draft amends D4 so FSD's own packages keep the subpath. The code already matches the draft. The closure line in the merged epic does not. Do not delete the subpath from here |
| Screenshot capture | FIX-3045, open [#6045](https://github.com/fixpoint-labs/flow-state-dev/pull/6045) | The open PR adds `screenshots` on `commandCheck`, which is what the spec says to extend |
| A plan run that writes fails by name | FIX-2878 p4, open [#6025](https://github.com/fixpoint-labs/flow-state-dev/pull/6025) | The remaining slice of the run-settings issue |
| A coding run calling the host as the operator | FIX-2882, open spec [#6016](https://github.com/fixpoint-labs/flow-state-dev/pull/6016) | Not built. The week's reviewer-list check is not that credential |
| `harnessFeature` still exported for a legacy read | FIX-2878, removal named as FIX-2903 | The spec keeps one internal read until stored rows are gone. No FIX-2903 spec is in the repo |
| Fixed boards still take `{ issue, phase }` | FIX-2878, *What stays* | Explicitly kept. The follow-up chain reads `phase` before `mode` so those rows still share a run |
| Registry copies of `run-report` | FIX-3019 | Byte-identical, which is the registry's rule. A drift check for every host is still the open item from the previous review (GitHub [#5203](https://github.com/fixpoint-labs/flow-state-dev/issues/5203)) |
| Test titles that name a ticket | Previous review, GitHub [#5196](https://github.com/fixpoint-labs/flow-state-dev/issues/5196) | Still open. Not re-filed |
| `ctx.resources.at` and `acrossSessions` | FIX-2942, FIX-2945 | Two reaches the epic specified, not two mechanisms for one job. `taskSessionOf` now reads through the across-sessions query |
| A second owner comparison | FIX-2942 | The new doors call `principalOwns`. Older list filters were not given a new access decision |
| A second commit reader | FIX-2930 | `harness-manager/src/commits.ts` is gone. `readRunDiff` is the reader. The review ends on one wait, with a pull-request releaser and a landed releaser |
| `sandboxMode` set in apps | FIX-2997 | No matches in `apps/`, `labs/`, or `packages/shift-manager` source. Vendor packages map `access` |

## Patterns to encode

One class, for `distill-lessons`. A decision that removes a match shipped in the package, and the same week's lab put a fuzzier match back at the call site. FIX-3019 removed `withoutEchoedAnswer` and rejected a prefix match. `task-rounds.ts` added `echoes` with an 80-character prefix or suffix. The package and the lab were reviewed as separate threads.

## What you didn't cover

- **Closed without merging (8):** #5715, #5796, #5809, #5872, #5885, #5888, #5937, #5991. Counted in the totals. Not reviewed.
- **Linear.** `LINEAR_API_KEY` is unset and no Linear MCP tools are connected. Incoming work was judged from retained specs and from whether a merged non-spec PR names the id, not from issue status. The issue for this review was not filed. This directory is the id until someone files it.
- **Large diffs.** FIX-2942 (~9.6k additions) and FIX-2941's epic spec were read at the decisions and the landed entry points (`admitNamedSession`, `fenceNamedReach`, `principalOwns`, `boardEntriesAcrossSessions`), not line by line.
- **Low, not in the spec.** `refused-session.ts:172` says `task.title ?? task.goal` for the same sentence `delivery.ts:69` builds with `taskTitle`. One line, left.
- **Low, not in the spec.** `docs/architecture/state-and-scopes.md` heads the view paragraph "at reads and writes nothing" and the next sentence says a view may read through `at`. The following sentence is the one that matches the code: a write refuses `read_only`.
- **Tripped over, older than the window, not a finding.** `pullRequestsVerdict` holds only while a pull request's state is `open`. A recorded `draft` is neither open nor merged, so a draft-only wait would cancel. The draft state was written on 2026-10-28. The verdict is from 2026-11-07.
- **Tripped over.** A webhook delivery's mark does not follow a later wake or a task that delivery files. The architecture doc defers that to FIX-2686, which has no spec in the repo.
