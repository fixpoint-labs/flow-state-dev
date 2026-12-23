# FIX-3307 · Decisions

[Spec](SPEC.md) · **Decisions**

The calls above any one child: what was chosen, what lost, and what each locks in. The owner set
the shape on 2026-12-16, and these cards record it:

1. A workstream is **plain config, not a language**: `milestones: { implemented: { act }, reviewed:
   { act, judge, verdicts } }`. Key order is milestone order; integer-like keys are refused, because
   they don't keep insertion order.
2. `act` and `judge` are **blocks**. The workstream flow picks one from the current milestone and
   what happened, so a milestone's work can be a sequencer, a generator, or a block that places hooks.
3. **Verdicts are data**: `"next"`, `"done"`, `{ to, maxRounds }`. `wait` (end the turn; a later
   event judges again) and `ask` (the person's answer is the verdict) are built in. Past a loop's
   cap the person is asked, and their answer may pass the cap.
4. Workstreams can be **reactive**: the app's own events open one per key, through the kit's
   open by key. The Pull Request workstream opens per pull request, linked to the coding task
   that owns the branch, whoever opened the pull request, and can tell that task what GitHub can't.
5. **A kit**; today's workstreams go; Projects are looked at; workgroups give a workstream's
   members their own sessions.

## The tree

```mermaid
flowchart TD
  E["FIX-3307"] --> D1["D1 · six children and a closure, now"]
  D1 -.->|"rejected"| X1["the kit and the PR workstream alone"]
  E --> D2["D2 · a session running config of blocks"]
  D2 -.->|"rejected"| X2["phases on the task board · FIX-2092"]
  E --> D3["D3 · open by key · linked to its task · a steer for what GitHub can't carry"]
  D3 -.->|"rejected"| X3["a key map · GitHub only · forwarding everything"]
```

<a name="d1"></a>
## D1 · Six children and a closure, now

| | |
|---|---|
| **Instead of** | The kit and the Pull Request workstream alone, with removal, Projects and workgroups left for later |
| **Because** | Two workstreams side by side would share one name, one glossary entry and colliding exports. Projects can only be decided once workstreams are out of them. Workgroups is the owner's answer to teammates' sessions filling up, and a workstream is what opens one |
| **Locks in** | FIX-3310 merges before FIX-3308 and FIX-3309. Two collapse triggers: FIX-3311 leaves the set if FIX-3318, or FIX-3300's `into`, doesn't land; FIX-3308 and FIX-3309 merge if FIX-3308 can't be tested without the flow |

**What would change my mind:** coding tasks in Teammates rarely open pull requests in practice.
Then the Pull Request workstream proves nothing anyone uses, and the epic should be a removal.

![D1 trade-off: six children and a closure, chosen, beside the kit and the Pull Request workstream alone; decided by whether two workstreams exist at once](figures/d1-worth-it.svg)

It comes down to one name: the smaller set leaves two workstreams under it.

<a name="d2"></a>
## D2 · A workstream is a session running config of blocks; the task board doesn't change

| | |
|---|---|
| **Instead of** | FIX-2092: a `phase` on each task, fan-in dependencies and `defineWorkflow` filing steps. Or POC D, phases on the task board |
| **Because** | POC B-declared passed every check with no task-board change; D needed four, to schema, claim and completion. Config of blocks makes a milestone's work any block, so the task board isn't the only shape work can take |
| **Locks in** | One session per workstream. Its state is the truth; the entry is the readable copy, published after each turn and at each stop for the person. A turn is a sequencer whose routers pick the blocks (BP-011). A workstream is a session, not a task: `ask` and the question past a cap are `askUser`'s no-task form, not a new field (ER-4). Milestones are fixed per workstream ([FIX-3308 D3](../../issues/FIX-3308/DECISIONS.md#d3)); the input opened with is data for the blocks, not a choice of milestones, and a later pick at open could only select declared ones and never change mid-run |

**What would change my mind:** a real need to queue a later step's work on a task board ahead of
time, such as "write docs" filed on day one for the accepted milestone. That is the one thing D does.

![D2 trade-off: a session running config of blocks, chosen, beside phases on the task board; decided by changes to the task board](figures/d2-config-of-blocks.svg)

It comes down to the task board: phases on it change three rules every flow depends on.

<a name="d3"></a>
## D3 · Open by key, linked to the task that opened it; GitHub carries the review, a steer the rest

| | |
|---|---|
| **Instead of** | The lab's key map (`WorkstreamHost`) and `opensOn`. GitHub as the only channel, with no link to the task (this card's last revision). The workstream as the only listener, forwarding reviews and CI (its first draft) |
| **Because** | Keyed dispatch already lands the same key on the same session. The follower harness-manager calls on each newly recorded pull request already gets the recording session and its task (`run.taskId`): that is the link, stored nowhere new. The task already hears trusted reviews, red CI and the close on its own follow, whose close releases its wait: forwarding them would move that wake. What GitHub can't carry is the workstream's own decisions, and the task's `steer` verb already puts words into an open task, keyed, waking its pull-request wait |
| **Locks in** | **The link:** FIX-3315's follower opens the workstream by keyed dispatch from the recording request itself, keyed on the pull request. Keyed dispatch derives the run from that request's identity and parent session (`deriveDispatchRunSessionId`; `evaluateAdoption` refuses a mismatch), so the workstream is the recording session's. It opens only when the recording run works a task (`followingRun(ctx).taskId`, never an id passed in). One pull request has one workstream per recording session; one task may own several. Another session recording the same pull request, the same user's included, opens its own, and never resumes, steers or follows with this one; both review it, the price this card accepts. Each steer goes to the recording session's open task, read when it is sent (ER-7), so a follow-up task in that session takes over. A pull request recorded with no task, or never recorded, opens none. **The channel:** a `"service"` steer from the workstream, for three things only: the loop at its cap and the person asked; the person's answer; an end not done the task wouldn't hear. Never a review, CI or the close. **Back:** nothing from the task. A pushed fix reaches the workstream as GitHub's push event on its own follow; the task's end, as orchestration's `taskSettled` notice |

**What would change my mind:** two sessions recording one pull request turning out common, so two
reviewers post on it often. Then a second session's workstream could skip a head the first already
reviewed; this epic doesn't build that, and not by reading the first's entry, which is org-readable:
built that way, another user's entry would clear this session's review. Never one run shared across principals: a stable parent
or a key index would answer, steer and follow as someone other than the user who recorded it. If a
full run's steers near the task's limit, only the person's answer is steered.

![D3 trade-off: linked, with a steer for what GitHub can't carry, chosen, beside GitHub only and forwarding everything; decided by whether the person's answer at a cap reaches the task; the price is more steers against the task's limit](figures/d3-one-way-in.svg)

It comes down to the cap: with GitHub only, the person's answer never reaches the task.

## Who owns what

![Who owns what: nine rules by seven issues, each rule with one owner](figures/ownership.svg)

Read a row: one *owns* cell is where the rule is decided and built; a *uses* cell must not
re-decide it; a *checks* cell is where the closure proves it.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | **Milestones are an object in key order**, each named for what it achieves; integer-like keys are refused. Verdicts are data: `"next"`, `"done"`, `{ to, maxRounds }`, with `wait` and `ask`, which calls `askUser`, built in. A move to a milestone that already ran needs `maxRounds`, and the last milestone has a judge, so no workstream ends on an act alone | FIX-3308 · FIX-3309, FIX-3315 use | FIX-3309's and FIX-3315's spec review |
| ER-2 | **`act` and `judge` are blocks**, and the turn is a sequencer whose routers pick them. No handler calls a block (BP-011) | FIX-3309 · FIX-3315, FIX-3311 use | Each spec review |
| ER-3 | **Done is a verdict, never a write.** Only a judge's `done`, `next` from the last milestone, or the person's answer ends a workstream as done. A finish the turn doesn't end is refused. A workstream also ends **not done**, with its reason, and never waits on after: for the Pull Request workstream, a pull request closed without merging, or a coding task cancelled or failed | FIX-3309 · FIX-3315 uses · FIX-3316 checks | The closure's control |
| ER-4 | **One way to ask the person.** `ask`, and a loop past its cap, call `askUser` with no task, kind `question` (so never `onReject`), owned by FIX-3300 (epic FIX-3298). FIX-3300 has merged: `askUser`'s no-task form stops with `ctx.suspendForUser({ kind: "input" })` and returns kind `question`, and the workstream makes that same stop, so no rename is owed. The answer is the verdict and may pass the cap. No second question field or answer route. Whether a workstream uses `askSession` is FIX-3309's call: no, until one needs it | FIX-3309 · FIX-3308, FIX-3315 use | FIX-3309's spec review |
| ER-5 | **One progress entry per workstream**: org-scoped, only the owner writes, any flow reads (`flowIsolation: false`). Published from session state after each turn, and at each stop for the person before it stops, so the question it waits on is readable while it waits: milestone, history, that question | FIX-3309 · FIX-3315, FIX-3311 use · FIX-3316 checks | The closure, as a second principal |
| ER-6 | **One workstream per dispatch key.** The kit opens by keyed dispatch and no other way: no `opensOn`, no key map ([D3](#d3)). A repeat open of a live workstream is a no-op. The Pull Request workstream's key is repository and pull request number, within the recording session: the run id is the one `deriveDispatchRunSessionId` mints from that session and the key, so another session, the same user's included, gets another. No stable parent, no key index | FIX-3309 · FIX-3315 uses · FIX-3316 checks | The closure, leg b |
| ER-7 | **Linked to its task; GitHub carries the review, a steer the rest.** It opens only for a recording run that works a task, read from the trusted run, never from its input ([D3](#d3)). Reviews, CI and the close reach the task only on its own trusted follow; the workstream's reviewer, a block the app passes, posts there ([who reviews](#open)). The workstream steers the recording session's open task, read when it is sent (`"service"`, keyed), only for the cap reached, the person's answer, and an end not done the task wouldn't hear: a follow-up task in that session takes over, and no task outside it is ever steered. Its own follow is a second subscription, heard by its keyed child session, whose flow takes a delivered service message as an `event` turn; the task's follow stays as it was. It hears a push on that follow (the webhook's `synchronize`, or a new head the poll reports), and the task's end through `taskSettled`. An outsider's comment is never a verdict | FIX-3315 · FIX-3316 checks | The closure, leg a |
| ER-8 | **Removed, not migrated.** Today's workstream entries are abandoned (BP-034); the kit imports nothing from `workforce/src/projects/` | FIX-3310 · FIX-3309, FIX-3312 use | FIX-3310's PR |
| ER-9 | **One vocabulary.** FIX-3309 rewrites the `Workstream` glossary entry and coins **Milestone**, **Verdict** and **Judge** in one PR. A milestone is not Linear's or GitHub's; the `Mode` entry's note says phase stays unused. Judge and Verdict mean what they mean in `goalSeekLoop`, and FIX-3308's verdict type doesn't shadow its exported `Verdict`. No child uses a retired name: `PhaseSpec` and the other `Mode` retirements, `waitingOn` and the other hold names, `.ask`, a `row` name, `work` as a verb, tier or worker entry (`onTaskReceived`), `workGroupId` in a contract | FIX-3309 · every child uses | Each PR's vocabulary checks |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| `Workstream` names and the glossary entry | FIX-3310, FIX-3308 and FIX-3309 | 3310 merges first; 3308's `defineWorkstream` and 3309's names and glossary entry come after (ER-9). 3308 builds in parallel with 3310 |
| Task `target` routing | FIX-3310 and FIX-3311 | Orchestration's `target`, `targetSessionId` and follow-up rule stay. Workforce's only resolver for `target` is a workstream's delegate record, so 3310 removes it with the workstreams, and Workforce refuses a `target` by name until 3311 gives it a workgroup meaning: a member's workgroup session |
| Projects' reads of workstream entries (`project-progress.ts`, `readProject`) | FIX-3310 and FIX-3312 | 3310 removes the workstream half; 3312 decides the rest |
| Done at the merge | FIX-3315 and harness-manager's `awaitPullRequests` | Each hears the close on its own follow. The task's wait is released by its follow's close; the workstream ends on its judge's verdict, or not done (ER-3). Neither writes the other's state |
| A pull request's feedback | FIX-3315, `followPullRequest` and the task board's `steer` | ER-7: reviews, CI and the close reach the task through GitHub only. A steer never repeats one; on a task holding its pull-request wait it answers that wait with one more turn |
| Two caps on one fix loop | FIX-3315 and the task's steer limit (`MAX_STEERS`, 20) | The review loop's `maxRounds` bounds the fix loop, and past it the person is asked (ER-4). Every steer counts against the limit: GitHub's wakes and the workstream's own. The limit stays a backstop that fails the task; FIX-3315 sets `maxRounds` so a full run stays under it |
| Review before and after a pull request | FIX-3315 and #6581's `reviewRequested` hook ([who reviews](#open)) | Before a pull request, the hook at the task's Review dialog; once one is open, the workstream, which re-reviews each new head. The hook skips a round only while that round's pull request has a live workstream this session opened, matched by its run id (ER-6): FIX-3315's guard, added with the workstream's review so the two switch on together, after #6581 merges. One record per review, `codeReviews/*`; the entry names it |
| Workgroup sessions | FIX-3311, FIX-3318 and FIX-3300 (epic FIX-3298) | 3318 owns message boards (a pair's by default) and the N-member board; 3300 keeps `askSession` and `into`. Both merge first. A workgroup is one with N parties, reached `into` a session carrying its `messageBoardId`. 3311 owns who is in it and its sessions |
| A teammate's extra sessions | FIX-3318, FIX-3168 and FIX-3311 | One key scheme, `WorkerSessionCriteria`, on `main`: FIX-3318 (#6619) adds the message board's id, a pair's from the sorted pair. 3311 needs no key; 3168's conversations carry only the worker |
| Where each piece lives | FIX-3309 and FIX-3315 | The kit depends on core, engine and orchestration only. The Pull Request workstream, which needs GitHub and subscriptions, lives outside the kit |

## For the child specs

Seeds, not rules. Each binds one child.

- **FIX-3308** · Start from the lab's `define.ts`. Settle the block contracts (the milestone input,
  the judgement) and the error a bad config throws at define.
- **FIX-3309** · Start from the lab's `flow.ts` and `entries.ts`; drop `host.ts` and `opensOn`
  (ER-6). Config key `milestones`. Prove one pull request opened again on each run by `refollowSessionPullRequests` reaches one
  workstream and starts no new turn, and that one recorded in a second session, the same user's or
  another user's, opens that session's own and never resumes, steers or follows the first (D3).
  Prove a pull request event that arrives while the workstream is suspended is not lost.
- **FIX-3315** · Start from the lab's `pull-request.ts`; drop its forwarding (ER-7). Milestones
  named as achievements: `reviewed`, `checksGreen`, `merged`. Open from the follower, beside
  `followPullRequest`, on the recording request's `ctx`. Its own follow targets the keyed child,
  the dispatch's `sessionId`, or subscribes from inside it, whose identity it inherits;
  never a second untargeted `subscribe` on the recording `ctx`, whose id (`subscriptionIdOf`, from
  hearing session and thread) is the task's follow and would rewrite it. Prove both subscriptions
  exist and the task still hears its trusted reviews. Prove the workstream's session can steer the task on the task board. Add a push
  (`synchronize`) to GitHub's normalizer and a new head to its poll, and take the `reviewed` act from the app (Code Reviewer in Teammates), listed by the workstream's follow only; fill
  `taskSettled` to end a failed or cancelled task's workstreams not done. Keep `awaitPullRequests`,
  the task's follow and `replies` as they are. Set `maxRounds` under the steer limit. The guard:
  one predicate, a live workstream at the run id `deriveDispatchRunSessionId` mints for the hook's
  own session and this pull request's key, shared by opener and `reviewRequested` fill. Prove a
  workstream another session opened, the same user's included, leaves the hook running.
  Open synchronously with recording, before the follower returns, or say what the hook does until
  the workstream exists.
- **FIX-3310** · Steps 1 to 4 of the teardown plan. `workstreamOpenedEntry` goes.
- **FIX-3311** · The open question stays its own: is `askSession` between teammates right in a
  workgroup session, or always a task? FIX-3318's message boards make a scoped reply possible.
- **FIX-3312** · Put the choice to the owner in the six-part shape, then carry it out.
- **FIX-3316** · The goal check runs in Teammates against a scratch repository; it needs a host
  that receives GitHub's events. It doesn't run two users on one pull request: an accepted gap,
  since D3 accepts their duplicate review, and FIX-3309's proof covers their isolation. It does run
  a second session of the same user recording it: the first session's hook still reviews, and the
  second never steers or follows the first.

## Decided while drafting, recorded so no child reopens them

- **Teammates is the host** for the goal check. Shift Manager, the only production caller of
  today's workstreams, is going away.
- **The Pull Request workstream is the only one this epic ships.** Issue, project and release
  workstreams wait for a use.
- **FIX-3310 goes before FIX-3308 and FIX-3309 merge**, so the names never mean two things (D1).
- **FIX-2092 and its six children (FIX-2232 to FIX-2237) are Canceled**, each pointing here: the
  owner's call, 2026-12-16.

## Decided in review

- **GitHub carries the review to the task; it is not the only channel** ([D3](#d3), ER-7). The
  analysis kept forwarding out, because the task's own follow's close releases its wait. The
  owner asked, 2026-12-16, for a link to the opening task and a way to reach it.
- **Milestone, not phase** (ER-9). The owner, 2026-12-16, leaned to milestone: it names what is
  achieved, not the kind of work. Taken: achievement names suit verdict-gated steps, and phase sits
  beside the `Mode` entry's retired `PhaseSpec`. A loop re-enters a milestone not yet reached.

- **Who reviews an open pull request: the workstream, running Code Reviewer** ([below](#open)).
  The owner approved it as written by merging #6677, 2026-12-20.
- **The Pull Request workstream is the recording session's, not one per org** (D3, ER-6, ER-7).
  Review on #6614: keyed dispatch hashes tenant, user and parent session into the run
  (`deriveDispatchRunSessionId`), and `githubPullRequestRule` records an "already exists" link,
  so one run per org meant opening from a parent that is not the recorder, and another user's
  recording could take the link, answer the cap and steer the task. The price: two sessions on one
  pull request get two workstreams, and both review each head. "One head, two reviewers" fails the
  epic only within one recording session.

- **FIX-3308 merges after FIX-3310 too** (D1, seams). The spec set, 2026-12-20: FIX-3308 creates
  the kit's package and exports `defineWorkstream`, so merged before FIX-3310 it would put a second
  `Workstream` beside Workforce's on `main`. Found writing FIX-3308's spec.
- **ER-4's rename is moot.** The spec set, 2026-12-20: FIX-3300 merged first, and `askUser`'s
  no-task form already makes the stop the workstream makes. Found writing FIX-3309's spec.
- **Milestones are fixed per workstream** (D2). Review of the spec set, 2026-12-20: D2 still
  said milestones were chosen at open, which FIX-3308 D3 declines to build.
- **The entry is published at each stop for the person too** (D2, ER-5). Review of the spec set:
  a stop resumes only after the answer, so a publish after the turn can't show the question.
- **`target` gets its workgroup meaning from FIX-3311** (seams). Review of the spec set: Workforce
  resolves `target` only through a workstream's delegate record, which FIX-3310 removes.
- **The workstream's follow reaches its flow, and the poll reports a push** (ER-7). Review of the
  spec set: a delivery goes to a flow's `onMessageReceived`, and the poll emits no new head.

## What the end-state POC showed

No end-state POC was built. The five design POCs behind [D2](#d2) are on #6589 (`labs/workstreams`).

## Analysis · 2026-12-17

**Verdict:** right approach, with changes, folded. An independent analyst ran `analysis` and
`reuse-review`; `adhd` did not run, as the strongest alternative came from the code.

1. Reuse — the verdicts are the Adds table's in [SPEC.md](SPEC.md#whats-already-here-and-the-debt).
2. Overstated gap — coding tasks already hold to the merge and fix on trusted reviews and red CI.
   The delta is reviewers that run, a re-review, an entry others read, a cap that asks.
3. Ends that aren't done (ER-3); two caps on one loop (seams); the vocabulary (ER-9).
4. Prior art — [Inngest](https://www.inngest.com/docs/reference/functions/step-wait-for-event)
   matches later events to a run by key; [LangGraph](https://langchain-ai.github.io/langgraph/concepts/low_level/)
   stops for a person with `interrupt`. Ours asks at the cap.
5. Concern — keyed dispatch hashes the parent session, so the opening parent must be stable (D3).
   Superseded 2026-12-20: the workstream is the recording session's; see Decided in review.

## How it got here

- **2026-12-16** — the owner chose config of blocks, a kit and the reactive Pull Request workstream
  after five POCs.
- **2026-12-17** — drafted; analysed; the owner's answers folded: the link and the steer (D3),
  milestone, FIX-2092 closed.
- **2026-12-20** — after merge, review found the open-PR guard left review gaps; it became
  FIX-3315's, keyed on a live workstream (seams). The owner approved that head and merged it
  (#6677), deciding who reviews an open pull request ([below](#open)).
- **2026-12-20** — review of #6614 found one workstream per pull request per org would run as
  someone other than its recorder; it became the recording session's (D3, ER-6, ER-7).

<a name="open"></a>
## Decided · Who reviews a coding task's pull request once it is open?

**Superseded in part by [FIX-3353](../../issues/FIX-3353/SPEC.md):** the workstream's reviewer is a
plugin's judge, not Code Reviewer, and nothing waits for #6581.

**The owner approved this as written, 2026-12-20, by merging #6677.** The `reviewRequested` hook
reviews work with no pull request. Once one is open and has a live workstream this session
opened, the workstream runs Code Reviewer as its `reviewed` act and the hook skips that round.
No child reopens it. The ask as it was put:

- **Plain terms.** Your #6581 runs Code Reviewer at a coding task's Review dialog, on each
  revision round, into `codeReviews/*`. This epic's workstream reviews the pull request and each
  pushed fix. Both as they stand: two reviewers, two records, two meanings of "re-review".
- **The trade-off.** One reviewer per moment costs #6581 a change before it merges: its review
  runs as a block on a given head, posting one GitHub review. Keeping the hook as the only
  reviewer changes nothing in #6581, but a fix pushed outside a Review dialog stop is never
  reviewed.
- **My recommendation.** Before a pull request, the hook. Once open, the workstream, with Code
  Reviewer as the `reviewed` milestone's `act`, which Teammates passes in. Re-review means only a
  new head on an open pull request; the dialog's are revision rounds. The entry names each review.
- **What would change my mind.** You want reviews read in Teammates only, not on GitHub. Then the
  workstream steers the findings to the task, and ER-7's "never a review" goes.
- **If wrong.** A poster in #6581 and a guard in FIX-3315, both small; nothing in this epic's
  shape moves.
- **The handover is one guard, FIX-3315's.** The `reviewRequested`
  hook skips a round only while that round's pull request has a live workstream this session
  opened, matched by its run id; another session's, the same user's included, or none, keeps the hook's review. FIX-3315 merges after #6581 and adds
  the guard with the workstream's review, so the two switch on together and never overlap or
  leave a gap.

![The fork as it was put: who reviews an open pull request. Recommended, the workstream running Code Reviewer, beside the Review dialog hook only; decided by a fix pushed to an open pull request](figures/open-one-reviewer.svg)

It comes down to a pushed fix: with the hook alone, one pushed outside a dialog stop goes unreviewed.
