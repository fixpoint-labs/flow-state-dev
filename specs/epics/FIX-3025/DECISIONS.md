# FIX-3025 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```
Is Teammates ready for someone who isn't us?
├─ What does "ships" mean? ─────────────── D1 clone and run, proven by a closure run
├─ Who may change the roster from a chat? ─ D2 any chat teammate, and only with your yes (merged)
├─ Can a run act as the operator? ──────── D3 not after FIX-2882, built on existing auth
├─ Does a PR's state stay true? ──────── D4 yes, by a re-read, never a follow
├─ What may still change on the review? ── D8, D9 only the foot and the waiting dot you asked for
└─ What joins from Dec 1's #5999 report? ─ D10 the PR on the result card and real delegate rows; screenshots wait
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

**Settled:** you merged #5928 on Dec 1, which built this. Kept here as the record.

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
`pickPrincipalResolver`). The docs drop the "loopback is safe" premise in the same change; the
bind guard's check, which sees only the default resolver, moves to FIX-3043. Teammates is the
only host wired in this epic, including its entry in the super-app, which FIX-2882 wires only
when a sign-in is configured (FIX-2882 D2). Shift Manager, the Claude Code-style lab and Kitchen Sink each adopt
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

Three changes, one reviewed PR, so two security reviews didn't run twice. Merged as one PR on Dec 1.

### D6 · Review loose ends are one bug issue, reproduce-first

#5991 (ready), the second *Checks* heading in the receipt's open fold, and #5809. Each starts
from a failing test, and none changes a surface's shape (ER-1). #5809 is closed as superseded if
its test already passes on `main`.

The heading is the one call with reach. `ReportChecks` draws its own "Checks" label, and the
receipt already sits in a fold labelled "Checks:". The registry starts exporting `CheckLineView`
(module-private today), and the receipt draws its lines inside its own fold. The registry file and its four app copies are
synced together, so no copy drifts. That is an export, not a new option.

### D7 · No new review shape

The exceptions are FIX-3032's foot (D8), FIX-3034's waiting dot on the panel card (D9) and FIX-3039's PR on the conversation's result card (D10), all asked for. Any other change a child wants to a review surface's shape is a new issue outside this epic, with a
screenshot of today. This is the rule the FIX-3027 → FIX-3029 correction earned.

### D8 · FIX-3032 and FIX-3033 join the epic, each built once

Both are your asks from Dec 1 and both touch what a reviewer sees, so they belong here rather than
in a new epic. Each is held to one shape:

- **FIX-3032** writes one foot control (the note box, the Done / Request changes button that
  swaps on text, and the check chip) and both feet use it. Today the popup's `ReviewFooter` and
  the feed card's `ReviewAnswers` / `Reply` are two implementations of the same choice, which is
  how they drifted. One control is what makes "the same on both" stay true, and it shrinks app
  code (ER-3). The chip replaces prefill because a prefilled box would flip the button to
  Request changes before you typed anything.
- **FIX-3033** checked against `main`: the issue's file map names `toSteps`, `adapter.ts` and
  `Entry.tsx`, which don't exist there. A task dialog draws its session with the conversation's
  own line renderers (`Steps` → `Line`), and the collapsed lines are `SentLine` and
  `ReceivedLine` in `flow-state/workforce-lines.tsx`. The child builds on those. The sender
  comes from the message's `agentName` (`filer` or `board`), never from parsing the text, and
  the *Message from …:* prefix is dropped when drawn, so sessions written before the change read
  the same (BP-030). What the run itself is told is unchanged.

### D9 · FIX-3034's dot on the panel card is a deliberate reversal, and the last card change

FIX-2999 settled that a task under *Waiting on You* carries no mark of its own: the section says
it waits. FIX-3034 reverses that with a yellow dot on the section title and on each card under it,
because you asked on Dec 1 to drop the yellow notch and keep the signal where the task is. That is
a shape change to the panel card, so it is named here and in ER-1 rather than left implied. It is
the last change this epic makes to the card; `task-panel.test.tsx`'s "no card badge" case changes
with it.

"A task waits on you" has three homes today: `needsOf` in `labs/teammates/src/lib/status.ts`
(`taskStatus(t) === "running" && holdOf(t) !== undefined`), `groupTasks` in `TeammatePanel.tsx`,
which repeats it inline, and `lib/pull-requests.ts`'s `attention` (`holdOf(task) !== undefined`,
no status check). FIX-3031 removes the third with *waiting on you* on PRs. FIX-3034 extracts the
rule as one exported predicate in `lib/status.ts` that the first two call, so the dots, the section, the Tasks
badge, the sidebar and FIX-3031's task badges all read one rule by construction.

### D10 · From the #5999 report, FIX-3039 and FIX-3044 join; FIX-3045 waits for its own spec

Three issues were filed under this epic on Dec 1 after #5999 shipped a Delegates list you had to
open the app to see was wrong. Checked against `main`:

- **FIX-3044 joins, as a bug.** `DelegatesSection` draws `delegateLabel` text in a second list
  above an unchanged Team list, from `delegatesOf(lead)`, which answers "who does this lead hand
  work to", not "who has no delegates of their own". The fix splits the roster on
  `context.delegates[id]`, draws the Delegates section with the same `WorkerItem` rows inside the
  existing `SidebarSection`, hides it when empty, and deletes `DelegatesSection` and
  `delegateLabel` with the tests that locked them in. Reproduce first: a test that a worker with
  no delegates appears once, under Delegates, and not in Team. `WorkersList` is a seam with
  FIX-3034's sidebar mark; whichever merges second updates the other's tests.
- **FIX-3039 joins, with one shape change.** `WorkerReplyExpandTrigger` builds its rotate classes
  with a template literal (`group-data-[state=open]/${group}:-rotate-90`), which Tailwind never
  generates, so the chevron never turns. It takes a static class as `Fold` and `SidebarSection`
  already do, the whole header toggles, and `withBrief`'s chevron uses the same trigger. The
  shape change is that a finished coding task's result card shows `PR #N · state` while
  collapsed; it is the conversation's card, not one of ER-1's three review surfaces, and it is
  your ask. The PR and its state come from the record FIX-2990 keeps true, not a second lookup,
  so FIX-3039 starts after FIX-2990 and FIX-3033 merge.
- **FIX-3045 leaves the epic.** Before/after screenshots mean a capture step in the coding run,
  somewhere to keep the images and a new field on the run report: a new capability across
  `harness-manager` and the lab, not a fix, and the alpha's closure run (D1) doesn't need it. It
  gets its own issue spec in the same project. Its split-outs (an intent-match line, the count of
  unresolved PR comments) go with it.

## Who owns what

![Ownership: each rule has one owner](figures/ownership.svg)

| Rule | | Owner | Checked at |
|---|---|---|---|
| ER-1 | The feed card is a receipt, the popup is the full review, the panel card is one line. No child changes a surface's role; the only shape changes are FIX-3032's foot, FIX-3034's waiting dot on the panel card and FIX-3039's PR on the conversation's result card (D7, D8, D9, D10) | this epic | every child's PR |
| ER-2 | Review and report data come from `harness-manager/browser`. No app-side parser | FIX-3028 (done) | every child's PR |
| ER-3 | A shared UI change shrinks app code net; copied registry lines don't count | every child | PR body states net app lines |
| ER-4 | No operator-only action trusts caller-controllable input (BP-031) | FIX-2882 | closure step D |
| ER-5 | A pull request opened by a Teammates run follows the same rules: a Linear issue under this epic and a reproduce-first test | every child | PR body |
| ER-6 | A child is Done in Linear when its PR merges, not before or long after | this epic | each wake |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| `pull-requests.ts` / `useTeammatePullRequests` | FIX-3031, FIX-2990 | FIX-3031 owns how the tab and badges draw; FIX-2990 owns the record they read. Whichever merges second merges the other |
| `TeammatePanel` Tasks tab badge, `WorkersList`, `ConversationNotch` | FIX-3034, FIX-3031 | FIX-3034 owns the needs-you signal, including the Tasks tab's badge (it supersedes FIX-3031's "leave the Tasks badge" clause). FIX-3031 owns the PRs tab. Whichever merges second updates the other's tests. FIX-3034 makes "a task waits on you" one predicate (D9); every mark on either side reads it |
| `run-report.tsx` in the registry and four apps | FIX-3035, every app | The export lands in all five copies in one PR |
| `WaitingCard` / `TaskReview` | FIX-3035, FIX-3032 | ER-1. The loose ends merge first and change behaviour, not layout. FIX-3032 then replaces both feet's Done / Request changes pair with one shared control, and leaves *Close task now*, the landing actions and *Abandon task…* where FIX-3023 put them |
| The lab's line renderers (`lines.tsx`, `flow-state/workforce-lines.tsx`) | FIX-3033, the conversation | FIX-3033 draws a filer's or the board's message through the conversation's collapsed line; anything else the renderers draw is unchanged |
| `WorkersList` / the sidebar | FIX-3044, FIX-3034 | FIX-3044 owns which section a worker sits in; FIX-3034 owns the needs-you mark on a row. Whichever merges second updates the other's tests |
| `worker-reply-body.tsx`, `withBrief` | FIX-3039, FIX-3033 | FIX-3033 merges first; FIX-3039 then moves `withBrief`'s chevron onto the one trigger |
| Workspace child environment | FIX-2687 (epic FIX-2689), the closure run | The closure run records whether secrets reach the run and doesn't fail on it; FIX-2687 owns the fix |

## How it got here: what landed, and where it went back and forth

| Area | Landed | Overlap or correction |
|---|---|---|
| Feed review card | FIX-3027 (#5990) then FIX-3029 (#5993), same day | #5990 put the whole review in the feed; #5993 cut it to a receipt. Settled by ER-1 |
| One run report | FIX-3019 (#5964 spec, #5972, #5976, #5984), FIX-3028 (#5988) | FIX-3019 promised one view; Teammates shrank 5 lines. FIX-3028 moved the reader into harness-manager (−63 across labs). Settled by ER-2 |
| Review footer | FIX-3023 (#5980), FIX-3032 | *Close task now* is passed to the popup's callback but `inboxAnswerOf` drops `close`, so the server never sees it. #5991 fixes it (D6). FIX-3032 is the third foot change in two days; it is the last one this epic takes (D8) |
| Landing and PR state | FIX-2986, FIX-3008, FIX-3021, FIX-3022 | Four fixes in three days, each correct, all on the waiting task. A failed task's PR is the gap left; #5872 was closed, and FIX-2990 rebuilds it as a re-read (D4) |
| Task status and time | FIX-2984, FIX-2989, FIX-2999, FIX-3000 | #5809 (Nov 27) predates them and now conflicts (D6) |
| Harnesses | FIX-3001 (#5916), FIX-3002 (#5910) | Merged Dec 1; Linear still says Backlog (ER-6) |
