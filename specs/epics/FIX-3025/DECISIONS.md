# FIX-3025 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```
Is Teammates ready for someone who isn't us?
├─ What does "ships" mean? ─────────────── D1 clone and run, proven by a closure run
├─ Who may change the roster from a chat? ─ D2 any chat teammate, and only with your yes
├─ Can a run act as the operator? ──────── D3 not after FIX-2882, built on existing auth
└─ Does a PR's state stay true? ──────── D4 yes, by a re-read, never a follow
```

## D1 · Alpha means a fresh clone against your own repository, proven by a closure run

**Instead of** publishing Teammates to npm, or calling the epic done when its children close.
**Because** the repository is public and the lab already runs from a clone in one command. What
nobody has done is run it as an outsider: against another repository, with the README alone.
Packaging is a separate job with its own costs (the lab is `private`, built pages, a store
path), and nothing in this epic needs it. **Locks in** a closure issue that runs the goal path
once per harness and records what it saw, and README changes in the PRs that cause them.
**What would change my mind:** you want alpha users who won't clone a monorepo.

## D2 · A hire from a conversation waits for your approval, and every chat teammate can hire

**Instead of** FIX-2840's rule (merged in #5659): a hire on your own turn lands at once, and
only Chief of Staff can hire. **Because** #5928's security review found that a page or file a
teammate reads during your turn can ask for the hire, so "you started the turn" is not consent.
A fire already waits for Approve; a hire now matches it. Once both wait, letting researcher and
writer hire costs nothing in safety, and you asked for it on #5928. **Locks in** one approval per
hire, naming the worker's id, flow and tools. Coding workers don't get the tools.
**What would change my mind:** hiring is frequent enough that a click per hire hurts more than
the injection risk.

## D3 · FIX-2882 blocks the alpha, and its fix deepens the auth we already have

**Instead of** shipping with every HTTP caller treated as the operator, or writing a Teammates
helper next to the framework's auth. **Because** this is the one gap a public user hits without
doing anything unusual: the default harness is Cursor with its sandbox off, so a coding run can
call the app on loopback and approve its own review. The framework states the same wrong premise:
`packages/node/src/bind-guard.ts` exempts loopback binds as "reachable only from the same host".
**Locks in** FIX-2882 writing an issue spec before any code. Its starting point is a per-start
operator `PrincipalResolver` in `@flow-state-dev/node`, built from the engine's
`transports/auth/` pieces (`createBearerSecretPrincipalResolver`, `constant-time`,
`pickPrincipalResolver`), with the bind guard's premise fixed in the same change. Teammates is the
only host wired in this epic. Shift Manager, the Claude Code-style lab and Kitchen Sink each adopt
it in a follow-up issue. BP-031 is the bar. The issue spec picks the exchange and must state the
limit: a run that can read the user's files can lift whatever the browser holds or the terminal
printed, and the `access` setting, not this credential, is the fence against that. Teammates runs
Codex `contained`, but Cursor, the default, has its sandbox off, and Cursor's `read-only` level
still allows reads. So the closure run's step D proves only the property the credential has: a
caller without it is refused. The README says, where it names the default harness, that a
sandbox-off run on an untrusted repository can act as you. **What would change my mind:** you want
the alpha's default to be closed rather than stated. Then the default harness becomes Codex
(`contained`) and Cursor is opt-in, a one-line change in the lab's settings.

## D4 · FIX-2990 stays: recorded PRs are read again from GitHub, never followed

**Instead of** moving it to FIX-2955 (this spec's earlier call), or keeping the PR follow alive
past a failed task. **Because** FIX-3031 puts a `#NNNN` badge on every task with an open PR, read
from the same session record as the Pull Requests tab. A record that never learns of a merge
keeps that badge forever, and you saw #5872 itself listed as open on Dec 1. The record also lacks
titles for PRs recorded from a URL, so the tab shows the repository's name. The follow is the
wrong fix: `workforce`'s `followPullRequest` hears reviews, comments and checks too, so keeping
it past a failed task would wake an ended task's session (FIX-2955's job). A read is the right
fix. #5872 was built and reviewed in that shape: an action that reads each entry not yet ended
and writes state and title back, at most one walk per session, stopping once every entry has
ended. #5872 called it from the open tab only; the rebuild calls it from whatever draws the tab
or a task's badge while the page is visible, since the task list is on screen when the tab isn't. **Locks in** a rebuild from #5872 on
`main`, reproduce-first (a failed task's PR merges; the record says merged and the task's badge goes away; a PR
recorded from a URL gains its title), a failed or cancelled task staying deaf to comments, and
reads of `github.com` or the server's exact `GH_HOST` only (#5872's security review). **What
would change my mind:** why you closed #5872. If it was the page pull, the same read can run on
the server instead, on a slow timer per session with an entry not yet ended.

## Decided, not asked

### D5 · #5928 stays one PR

Three changes, one reviewed PR. Splitting it would re-run two security reviews for no gain. Its
child merges `main` into it, fixes the red Typecheck, Test and Fallow checks, and keeps the BP-030
case (a copy saved before the fix still gains what the file added).

### D6 · Review loose ends are one bug issue, reproduce-first

#5991 (ready), the second *Checks* heading in the receipt's open fold, and #5809. Each starts
from a failing test, and none changes a surface's shape (ER-1). #5809 is closed as superseded if
its test already passes on `main`.

The heading is the one call with reach. `ReportChecks` draws its own "Checks" label, and the
receipt already sits in a fold labelled "Checks:". The registry starts exporting `CheckLineView`
(module-private today), and the receipt draws its lines inside its own fold. The registry file and its four app copies are
synced together, so no copy drifts. That is an export, not a new option.

### D7 · No new review shape

Any change a child wants to a review surface's shape is a new issue outside this epic, with a
screenshot of today. This is the rule the FIX-3027 → FIX-3029 correction earned.

## Who owns what

![Ownership: each rule has one owner](figures/ownership.svg)

| Rule | | Owner | Checked at |
|---|---|---|---|
| ER-1 | The feed card is a receipt, the popup is the full review, the panel card is one line. No child changes a surface's shape (D7) | this epic | every child's PR |
| ER-2 | Review and report data come from `harness-manager/browser`. No app-side parser | FIX-3028 (done) | every child's PR |
| ER-3 | A shared UI change shrinks app code net; copied registry lines don't count | every child | PR body states net app lines |
| ER-4 | No operator-only action trusts caller-controllable input (BP-031) | FIX-2882 | closure step D |
| ER-5 | A pull request opened by a Teammates run follows the same rules: a Linear issue under this epic and a reproduce-first test | every child | PR body |
| ER-6 | A child is Done in Linear when its PR merges, not before or long after | this epic | each wake |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| `pull-requests.ts` / `useTeammatePullRequests` | FIX-3031, FIX-2990 | FIX-3031 owns how the tab and badges draw; FIX-2990 owns the record they read. Whichever merges second merges the other |
| `labs/teammates/host.mts` principal | FIX-2882, FIX-3007 | FIX-2882 owns `resolvePrincipal`; FIX-3007 doesn't touch it |
| `run-report.tsx` in the registry and four apps | review loose ends, every app | The export lands in all five copies in one PR |
| `WaitingCard` / `TaskReview` | review loose ends, any later issue | ER-1; the loose-ends issue changes behaviour, not layout |
| Workspace child environment | FIX-2687 (epic FIX-2689), the closure run | The closure run records whether secrets reach the run and doesn't fail on it; FIX-2687 owns the fix |

## How it got here: what landed, and where it went back and forth

| Area | Landed | Overlap or correction |
|---|---|---|
| Feed review card | FIX-3027 (#5990) then FIX-3029 (#5993), same day | #5990 put the whole review in the feed; #5993 cut it to a receipt. Settled by ER-1 |
| One run report | FIX-3019 (#5964 spec, #5972, #5976, #5984), FIX-3028 (#5988) | FIX-3019 promised one view; Teammates shrank 5 lines. FIX-3028 moved the reader into harness-manager (−63 across labs). Settled by ER-2 |
| Review footer | FIX-3023 (#5980) | *Close task now* is passed to the popup's callback but `inboxAnswerOf` drops `close`, so the server never sees it. #5991 fixes it (D6) |
| Landing and PR state | FIX-2986, FIX-3008, FIX-3021, FIX-3022 | Four fixes in three days, each correct, all on the waiting task. A failed task's PR is the gap left; #5872 was closed, and FIX-2990 rebuilds it as a re-read (D4) |
| Task status and time | FIX-2984, FIX-2989, FIX-2999, FIX-3000 | #5809 (Nov 27) predates them and now conflicts (D6) |
| Harnesses | FIX-3001 (#5916), FIX-3002 (#5910) | Merged Dec 1; Linear still says Backlog (ER-6) |
