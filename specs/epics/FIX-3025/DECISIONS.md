# FIX-3025 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```
Is Teammates ready for someone who isn't us?
├─ What does "ships" mean? ─────────────── D1 clone and run, proven by a closure run
├─ Who may change the roster from a chat? ─ D2 any chat teammate, and only with your yes
├─ Can a run act as the operator? ──────── D3 not after FIX-2882, which blocks the alpha
└─ Does a PR's state stay current? ─────── D4 the server follows it until it ends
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

## D3 · FIX-2882 blocks the alpha, and its fix is one shared host piece

**Instead of** shipping with every HTTP caller treated as the operator, or patching Teammates
alone. **Because** this is the one gap a public user hits without doing anything unusual: the
default harness is Cursor with its sandbox off, so a coding run can call the app on loopback
and approve its own review. Shift Manager has the same hole with a constant bearer in source.
**Locks in** FIX-2882 writing an issue spec before any code, and both hosts consuming one piece.
My recommendation for that spec, not decided here: a token minted at host start, shown only in
the terminal launch link (as Jupyter does), exchanged once for an HttpOnly cookie; a caller
without it is not the operator. Known limit its spec must state: a run that can read the
browser's profile on disk can still lift the cookie, and the `access` setting, not this
credential, is the fence against that. **What would change my mind:** the alpha is explicitly
single-user with trusted repositories only, and you accept the README saying so.

## D4 · FIX-2990 is rebuilt as a server-side follow, not a page pull

**Instead of** #5872's approach: the open Pull Requests tab asks the server to re-read GitHub
on a timer. You closed #5872 on Nov 30 with no comment. **Because** the root cause is that
harness-manager stops following a recorded pull request when its task ends. Following it until
it merges or closes fixes every surface that reads the record, costs no per-viewer GitHub calls,
and needs no page change. It reuses the follow FIX-3008 and FIX-3022 already run. **Locks in**
a follow that outlives its task, bounded by the PR ending, and reading only `github.com` or the
operator's `GH_HOST` (the host check #5872's security review asked for). **What would change my
mind:** you closed #5872 to move this to the PR feedback loop epic (FIX-2955). Then FIX-2990
leaves this set and the closure run drops step G.

## Decided, not asked

### D5 · #5928 stays one PR

Three changes, one reviewed PR. Splitting it would re-run two security reviews for no gain. Its
child rebases on `main`, fixes the red Typecheck, Test and Fallow checks, and keeps the BP-030
case (a copy saved before the fix still gains what the file added).

### D6 · Review loose ends are one bug issue, reproduce-first

#5991 is ready and +12 lines: merge it under the new issue. The second *Checks* heading: the
receipt's fold already says "Checks:", so its open body passes a no-heading option to
`ReportChecks` rather than editing the registry copy in five apps. #5809: port its
`idle-timer.test.tsx` to `main` first. If it passes unchanged, close #5809 as superseded by
FIX-2999 and FIX-3000; if it fails, take only the fix that turns it green.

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
| `labs/teammates/host.mts` principal | FIX-2882, FIX-3007 | FIX-2882 owns `resolvePrincipal`; FIX-3007 doesn't touch it |
| harness-manager PR follow | FIX-2990, FIX-2955 (other epic) | FIX-2990 only extends the follow's lifetime; answering PR comments stays FIX-2955's |
| `WaitingCard` / `TaskReview` | review loose ends, any later issue | ER-1; the loose-ends issue changes behaviour, not layout |
| Workspace child environment | FIX-2687 (epic FIX-2689), the closure run | The closure run records whether secrets reach the run; it doesn't fix them |

## How it got here: what landed, and where it went back and forth

| Area | Landed | Overlap or correction |
|---|---|---|
| Feed review card | FIX-3027 (#5990) then FIX-3029 (#5993), same day | #5990 put the whole review in the feed; #5993 cut it to a receipt. Settled by ER-1 |
| One run report | FIX-3019 (#5964 spec, #5972, #5976, #5984), FIX-3028 (#5988) | FIX-3019 promised one view; Teammates shrank 5 lines. FIX-3028 moved the reader into harness-manager (−63 across labs). Settled by ER-2 |
| Review footer | FIX-3023 (#5980) | *Close task now* is passed to the popup's callback but `inboxAnswerOf` drops `close`, so the server never sees it. #5991 fixes it (D6) |
| Landing and PR state | FIX-2986, FIX-3008, FIX-3021, FIX-3022 | Four fixes in three days, each correct, all on the waiting task. The ended task's PR is the gap left (D4) |
| Task status and time | FIX-2984, FIX-2989, FIX-2999, FIX-3000 | #5809 (Nov 27) predates them and now conflicts (D6) |
| Harnesses | FIX-3001 (#5916), FIX-3002 (#5910) | Merged Dec 1; Linear still says Backlog (ER-6) |
