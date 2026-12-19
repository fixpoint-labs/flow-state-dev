# Weekly review · 2–9 Dec 2026

## Verdict

The week added net shape. On `main` it deleted about 23,500 lines more than it added, and the hooks epic made one attach mechanism where there had been many. The thing to act on is the retry setting from #6093: one policy, two answers for a programming error.

## The week in numbers

Window: pull requests created on or after 2026-12-02, through the run on 2026-12-09. The search returned 126, and `incomplete_results` was false.

| | |
|---|---|
| PRs opened | 126 |
| Merged | 112 |
| Closed without merging | 1 (#6197). Counted, not reviewed |
| Still open | 13, of which 8 are drafts |
| Issue threads | 56, plus 27 merged or open PRs with no issue id in the title |
| Lines, summed per merged PR | +47,446 / −74,234 (a stack's later PR is counted again) |
| Lines on `main` since `7dc33aaccc` (the commit before 2 Dec) | +48,955 / −72,480 across 2,506 files. Net **−23,525** |
| Public `index.ts` export lines | +21 / −43 |
| `mechanisms.yaml` | 1 id added, `hook`. None still missing for the merged work |
| Classifier labels | 13 PRs `new-mechanism`, 18 `mechanism-overlap`, 19 with either. Treated as leads. The ones checked extend an existing row, or are the `hook` row |

The largest thread is FIX-3099, 32 merged PRs, a bloat sweep (about +10,500 / −27,300 summed). The hooks epic (FIX-3130, children 3133–3136) landed in the same window.

## In-flight map

Cited from the findings. Live Linear status was not available.

| Id | What it will change | State | Signal |
|---|---|---|---|
| [WEEKLY-2026-11-25](../../WEEKLY-2026-11-25/SPEC.md) | Drop the text match that hides a finished task's report | Spec merged (#6047). Code unbuilt | `echoes` still at `labs/teammates/src/lib/task-rounds.ts:34` |
| FIX-3134, FIX-3135, FIX-3136 | Capability fills, kit fills, the hooks closure | Merged this week (#6254, #6255, #6259) | Landed. Not incoming |
| FIX-3142, #6274 | A locked harness wins inside the existing coder pick | Open | Extends FIX-2879. No new field |
| FIX-3076, #6111 | `fsdev serve` refuses an operator credential | Open spec | The credential was removed by #6141. Raise, below |
| FIX-3098 / FIX-3101, #6149 | A declarative goal DSL | Open, merge conflict | The branch still exports `here()`, which `main` deleted. Raise, below |
| FIX-3151–3154, #6281 #6282 #6284 #6285 | Teammates as a command, kits, settings | Open drafts | No rival settings or kit screen on `main` |
| FIX-3118, #6197 | Error reporter as its own kit | Closed draft, not merged | Not incoming |
| #6266 #6272 #6273 #6267 | Comment length, tracker ids in comments, retired BP citations, BP-007 narrowed | Open drafts | Not landed |

## Findings

| # | Kind | Severity | PRs | Where (`file:line`) | What happened | In-flight status | Smallest fix |
|---|---|---|---|---|---|---|---|
| 1 | Incoherence | Medium | #6093 | `packages/core/src/helpers/retry-policy.ts:79`, `packages/core/src/blocks/internal/tool-executor.ts:131`, `packages/engine/src/execution/retry.ts:9`, `packages/engine/src/execution/executeBlock.ts:389` | One `RetryPolicy`. The tool loop retries a plain `TypeError`. The block loop hands the same error to `p-retry`, which refuses a non-network `TypeError` before the shared classifier matters. #6093 named the choice and did not file it | unowned | One loop. The classifier refuses a non-network `TypeError`. `p-retry` goes |
| 2 | Leftovers | Low | #6073 (FIX-3065) | `packages/workspace/src/repository.ts:50`, `:66`, `:113`. Lint: `eslint.config.mjs:119`. Runner: `packages/workspace/src/host-git.ts:31` | `hostGit` is the local git runner, and the lint errors on `run("git")` without credentials. Startup still calls `execFileSync("git")` three times. The selector matches a callee named `run`, so the bypass stays green. The file says these calls are synchronous on purpose | unowned | A sync wrapper with the same argv, and a lint that also sees `execFile` / `execFileSync` / `spawn` of `"git"`. Leave `safe-git.ts` as the runner for a checkout the host does not trust |

### 1. Two answers for one retry setting

`isRetryableUnderPolicy` returns true when the policy lists no error classes (`retry-policy.ts:79-80`). The tool executor calls `runWithRetryPolicy`, which obeys that and nothing else (`tool-executor.ts:131`). Block and action execution calls `retryWithPolicy` (`executeBlock.ts:389`), which rethrows into `p-retry`. `p-retry` then refuses a `TypeError` that `is-network-error` does not accept (its `index.js:68-69` in the installed 6.2.1). A network `TypeError` such as `fetch failed` is still retried there.

Production callers, from `poc/retry-split/check.mjs`: one `retryWithPolicy(` (`executeBlock.ts:389`), one `runWithRetryPolicy(` (`tool-executor.ts:131`), one `p-retry` import (`retry.ts:9`). The checker exits 0 on this tree. `CHECK_PLANT=1` exits 1.

#6093's body says dropping `p-retry` would start retrying non-network `TypeError`s, and that choosing the rule was left for a follow-up. No issue and no spec own that follow-up. Searched GitHub issues for `TypeError retry` and `retry policy`. The open hits are other work.

### 2. Startup git calls sit outside the lint

Low. Not in the spec. Three `execFileSync("git")` calls in `repository.ts`, all passing `HOST_GIT_PASS`. They do not pass `core.hooksPath=/dev/null` or `core.fsmonitor=false`. `safe-git.ts` is a different runner, ignored by the lint on purpose. `packages/fsdev/src/commands/worktrees.ts:162` lists worktrees with its own `execFileSync`. That file did not change this week. The lint was scoped to `packages/workspace/src`.

## Already handled by incoming work

| Candidate | Owner | Why it is not a finding |
|---|---|---|
| A finished task's report is hidden by an 80-character match | [WEEKLY-2026-11-25](../../WEEKLY-2026-11-25/SPEC.md) | Confirmed still unbuilt at `labs/teammates/src/lib/task-rounds.ts:34-39`. Not re-filed |
| Request, action, and block observers; tool observers; engine seams; `afterAnswer` / `beforeAnswer`; the routine-seed side table | FIX-3133–3136, merged | `node specs/issues/FIX-3136/poc/attach-count/count.mjs --expect after` was reported PASS by the area review. Rows 1–7 absent, `defineHook` present. `SESSION_REQUEST_END_HOOK` stays, set to the spend hook only |
| A second session SSE | FIX-3078, #6136 | `GET /sessions/:id/stream` is gone. One push socket per client. `useSession` keeping its own `followSession` is FIX-3078's decision |
| A second coder pick | FIX-2879, and open FIX-3142 #6274 | One turn field `codeWith`, one server field `codingRun`. #6274 writes the locked harness into that same object |
| Screenshot capture beside another store | FIX-3045, FIX-3074 | One capture, one keep, one delete |
| A second local git policy | FIX-3065 | `hostGit` for the host, `safe-git` for an untrusted checkout. The startup bypass is finding 2, not a second policy |
| Stored `harnessFeature` | FIX-3066, #6079 | Refused by name on write and at claim |
| Registry component copies in the three hosts | FIX-3058, FIX-3067, FIX-3068 | Those hosts import the registry. Identical-copy drift stays with GitHub #5203 |
| The coding-run judge | #6143 | No judge module remains under `harness-manager/src` |
| Operator credential as a second identity | #6110 added it, #6141 removed it | `operatorCredential` is absent from `packages/`. The open spec that still describes it is a raise, below |
| Teammates settings / kits as a second customize surface | FIX-3151–3154, drafts | `main` has no Settings screen, `teammates.json`, or kit-screen loader. The drafts are the first version |

## Raise on incoming work

Do not build these here. The incoming spec or PR should change.

- **FIX-3076, #6111.** The spec's "today" is FIX-2882: Teammates mints an operator credential, and `fsdev serve` would refuse that config. #6141 removed the credential. Amending or closing #6111 is the owner's call. Restoring the credential is not.
- **FIX-3098 / FIX-3101, #6149.** `main`'s `goals/lib/goal.mts` no longer exports `here()`. The PR branch still has `export function here` (line 291 on that head), and the PR conflicts with `main`. Drop `here()` on rebase. FIX-3133 deleted it because nothing called it.

## Patterns to encode

None that showed up in two threads. #6093 is one instance of a follow-up named in a PR body and never filed. That is not yet a class.

## What you didn't cover

- **Closed without merging (1):** #6197, `spec(FIX-3118)`, draft, closed 2026-12-06. Counted. Not reviewed.
- **Linear.** `LINEAR_API_KEY` is unset and no Linear MCP tools are connected. Incoming work was judged from retained specs, open PRs, and whether a merged non-spec PR names the id. This review's issue was not filed. The directory id is `WEEKLY-2026-12-02` until someone files it, the same way [WEEKLY-2026-11-25](../../WEEKLY-2026-11-25/SPEC.md) was filed.
- **FIX-3099's comment trims** (#6212, #6220, #6221, #6233, and the BP-030 citation sweeps) were not read line by line. They are deletions. The area reviews checked the slices that changed behavior (stored shapes, public exports, `errorText`).
- **Release docs #6253** (+3,917 / −1,310). Prose was not reviewed.
- **Large diffs read at the entry points, not line by line:** #6136 (session feed), #6086 (schema-owned callbacks), #6143 (judge removal), #6045 (screenshots).
- **`graft` is not installed** on this machine. Counts are from `rg` and from `poc/retry-split/check.mjs`.
- **Older than the window, noticed and not filed.** `docs/mechanisms/mechanisms.yaml:212` still says core and engine each have an `isRetryableError`. Engine's was removed before this week (the line dates from 2026-10-29). Core's model-fallback function remains.
