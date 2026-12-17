# FIX-3307 · Decisions

[Spec](SPEC.md) · **Decisions**

The calls above any one child: what was chosen, what lost, and what each locks in. The owner set
the shape on 2026-12-16, and these cards record it:

1. A workstream is **plain config, not a language**: `phases: { implement: { act }, review: { act,
   judge, verdicts } }`. Key order is phase order; integer-like keys are refused, because they
   don't keep insertion order.
2. `act` and `judge` are **blocks**. The workstream flow picks one from the current phase and what
   happened, so a phase's work can be a sequencer, a generator, or a block that places hooks.
3. **Verdicts are data**: `"next"`, `"done"`, `{ to, maxRounds }`. `wait` (end the turn; a later
   event judges again) and `ask` (the person's answer is the verdict) are built in. Past a loop's
   cap the person is asked, and their answer may pass the cap.
4. Workstreams can be **reactive**: the app's own events open one per key, through the kit's
   open by key. The Pull Request workstream opens per pull request, linked to the coding task
   that owns the branch, whoever opened the pull request.
5. **A kit**; today's workstreams go; Projects are looked at; workgroups give a workstream's
   members their own sessions.

## The tree

```mermaid
flowchart TD
  E["FIX-3307"] --> D1["D1 · six children and a closure, now"]
  D1 -.->|"rejected"| X1["the kit and the PR workstream alone"]
  E --> D2["D2 · a session running config of blocks"]
  D2 -.->|"rejected"| X2["phases on the task board · FIX-2092"]
  E --> D3["D3 · open by key · GitHub reaches the task"]
  D3 -.->|"rejected"| X3["a key map · the workstream forwarding feedback"]
```

<a name="d1"></a>
## D1 · Six children and a closure, now

| | |
|---|---|
| **Instead of** | The kit and the Pull Request workstream alone, with removal, Projects and workgroups left for later |
| **Because** | Two workstreams side by side would share one name, one glossary entry and colliding exports. Projects can only be decided once workstreams are out of them. Workgroups is the owner's answer to teammates' sessions filling up, and a workstream is what opens one |
| **Locks in** | FIX-3310 merges before FIX-3309. Two collapse triggers: FIX-3311 leaves the set if it can't land without FIX-3168; FIX-3308 and FIX-3309 merge if FIX-3308 can't be tested without the flow |

**What would change my mind:** coding tasks in Teammates rarely open pull requests in practice.
Then the Pull Request workstream proves nothing anyone uses, and the epic should be a removal.

![D1 trade-off: six children and a closure, chosen, beside the kit and the Pull Request workstream alone; decided by whether two workstreams exist at once](figures/d1-worth-it.svg)

It comes down to one name: the smaller set leaves two workstreams under it.

<a name="d2"></a>
## D2 · A workstream is a session running config of blocks; the task board doesn't change

| | |
|---|---|
| **Instead of** | FIX-2092: a `phase` on each task, fan-in dependencies and `defineWorkflow` filing steps. Or POC D, phases on the board |
| **Because** | POC B-declared passed every check with no task-board change; D needed four, to schema, claim and completion. Config of blocks makes a phase's work any block, so the board isn't the only shape work can take |
| **Locks in** | One session per workstream. Its state is the truth; the entry is the readable copy, published after each turn. A turn is a sequencer whose routers pick the blocks (BP-011). A workstream is a session, not a task: `ask` and the question past a cap are a plain suspension (`suspendForUser`), which the Inbox lists with no task, not a new field. Phases are chosen at open from the input and don't change mid-run |

**What would change my mind:** a real need to queue a later phase's work on a board ahead of
time, such as "write docs" filed on day one for the accepted phase. That is the one thing D does.

![D2 trade-off: a session running config of blocks, chosen, beside phases on the task board; decided by changes to the task board](figures/d2-config-of-blocks.svg)

It comes down to the board: phases on it change three rules every flow depends on.

<a name="d3"></a>
## D3 · Open by key, and GitHub stays the coding task's channel

| | |
|---|---|
| **Instead of** | The lab's key-to-session map (`WorkstreamHost`) and `opensOn`. And this card's first draft: the workstream as the only listener on its pull request, forwarding reviews and CI to the task |
| **Because** | Keyed dispatch already lands the same key on the same session; a stored map is a second way, and the kit has no event source of its own. The coding task already follows each pull request it records, hears only trusted reviewers and red CI, and wakes at the merge on that follow's close (`awaitPullRequests`). Forwarding would be a second path, and would move that wake |
| **Locks in** | The kit opens by key, idempotently, and stores no map. FIX-3315 opens from the follower harness-manager calls, keyed by repository and pull request number. The task keeps its follow, and GitHub is its one channel: the workstream's reviewers post there. The workstream follows the pull request for CI and the close, and forwards nothing |

**What would change my mind:** keyed dispatch hashes the parent session and user into the
session, and the pull request record is per session. If FIX-3309 can't open from one stable
parent per org, one pull request recorded in two sessions gets two workstreams, and the kit needs
a key index.

![D3 trade-off: open by key with GitHub as the task's channel, chosen, beside a key map with the workstream forwarding feedback; decided by what a repeated or second event reaches; the price is two follows on one pull request](figures/d3-one-way-in.svg)

It comes down to the repeat: a map must stay in step with sessions; a derived key can't drift.

## Who owns what

![Who owns what: nine rules by seven issues, each rule with one owner](figures/ownership.svg)

Read a row: one *owns* cell is where the rule is decided and built; a *uses* cell must not
re-decide it; a *checks* cell is where the closure proves it.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | **Phases are an object in key order**; integer-like keys are refused. Verdicts are data: `"next"`, `"done"`, `{ to, maxRounds }`, with `wait` and `ask` built in. A move to a phase that already ran needs `maxRounds` | FIX-3308 · FIX-3309, FIX-3315 use | FIX-3309's and FIX-3315's spec review |
| ER-2 | **`act` and `judge` are blocks**, and the turn is a sequencer whose routers pick them. No handler calls a block (BP-011) | FIX-3309 · FIX-3315, FIX-3311 use | Each spec review |
| ER-3 | **Done is a verdict, never a write.** Only a judge's `done`, `next` from the last phase, or the person's answer ends a workstream as done. A finish the turn doesn't end is refused. A workstream also ends **not done**, with its reason, and never waits on after: for the Pull Request workstream, a pull request closed without merging, or a coding task cancelled or failed | FIX-3309 · FIX-3315 uses · FIX-3316 checks | The closure's control |
| ER-4 | **One way to ask the person.** `ask`, and a loop past its cap, suspend the turn with `suspendForUser`; the Inbox lists it with no task. The answer is the verdict and may pass the cap. No second question field or answer route | FIX-3309 · FIX-3308, FIX-3315 use | FIX-3309's spec review |
| ER-5 | **One progress entry per workstream**: org-scoped, only the owner writes, any flow reads (`flowIsolation: false`). Published after each turn from session state | FIX-3309 · FIX-3315, FIX-3311 use · FIX-3316 checks | The closure, as a second principal |
| ER-6 | **One workstream per key, by keyed dispatch.** The kit opens by key and no other way: no `opensOn`, no key map ([D3](#d3)). A repeat open of a live workstream is a no-op. The Pull Request workstream's key is repository and pull request number, one per org | FIX-3309 · FIX-3315 uses · FIX-3316 checks | The closure, leg b |
| ER-7 | **GitHub is the one channel to the coding task.** The task keeps its own follow of each pull request it records, whoever opened it, behind the trusted-reviewer screen. The workstream runs the reviewers, which post on GitHub; follows the pull request for CI and the close; and forwards nothing. Its reviewer runs and judges take a verdict only from a reviewer on the same trusted list: an outsider's comment is never one | FIX-3315 · FIX-3316 checks | The closure, leg a |
| ER-8 | **Removed, not migrated.** Today's workstream entries are abandoned (BP-034); the kit imports nothing from `workforce/src/projects/` | FIX-3310 · FIX-3309, FIX-3312 use | FIX-3310's PR |
| ER-9 | **One vocabulary.** FIX-3309 rewrites the `Workstream` glossary entry and coins **Phase**, **Verdict** and **Judge** in one PR. Judge and Verdict mean what they mean in `goalSeekLoop`, and FIX-3308's verdict type doesn't shadow its exported `Verdict`. Phase takes the word the `Mode` entry kept free: the owner re-signs that ([Open](#open)). No child uses a retired name: `waitingOn` and the other hold names, `.ask`, a `row` name, `work` as a verb or tier, `workGroupId` in a contract | FIX-3309 · every child uses | Each PR's vocabulary checks |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| `Workstream` names and the glossary entry | FIX-3310 and FIX-3309 | 3310 merges first; 3309 coins the names after (ER-9) |
| Task `target` routing | FIX-3310 and FIX-3311 | 3310 keeps `target` and removes only the workstream lead; 3311 routes workgroup messages through it |
| Projects' reads of workstream entries (`project-progress.ts`, `readProject`) | FIX-3310 and FIX-3312 | 3310 removes the workstream half; 3312 decides the rest |
| Done at the merge | FIX-3315 and harness-manager's `awaitPullRequests` | Each hears the close on its own follow. The task's wait is released by its follow's close; the workstream ends on its judge's verdict, or not done (ER-3). Neither writes the other |
| A pull request's feedback | FIX-3315 and `followPullRequest` | ER-7: GitHub carries it to the task; the workstream forwards nothing |
| Two caps on one fix loop | FIX-3315 and the task's steer limit (`MAX_STEERS`, 20) | The review loop's `maxRounds` bounds the fix loop, and past it the person is asked (ER-4). The steer limit stays a backstop that fails the task; FIX-3315 sets `maxRounds` so a full run stays under it |
| Several sessions per teammate | FIX-3311 and FIX-3168 | 3311's spec says whether it builds on FIX-3168 or waits for it ([D1](#d1)'s trigger) |
| Where each piece lives | FIX-3309 and FIX-3315 | The kit depends on core, engine and orchestration only. The Pull Request workstream, which needs GitHub and subscriptions, lives outside the kit |

## For the child specs

Seeds, not rules. Each binds one child.

- **FIX-3308** · Start from the lab's `define.ts`. Settle the block contracts (the phase input,
  the judgement) and the error a bad config throws at define.
- **FIX-3309** · Start from the lab's `flow.ts` and `entries.ts`; drop `host.ts` and `opensOn`
  (ER-6). Prove one pull request recorded in two sessions, and opened again on each run by
  `refollowSessionPullRequests`, reaches one workstream and starts no new turn (D3's flip).
  Prove a pull request event that arrives while the workstream is suspended is not lost.
- **FIX-3315** · Start from the lab's `pull-request.ts`; drop its forwarding (ER-7). Keep
  `awaitPullRequests`, the task's follow and the `replies` poster as they are. Count the steers
  one review round costs the task, and set `maxRounds` under the steer limit.
- **FIX-3310** · Steps 1 to 4 of the teardown plan. `workstreamOpenedEntry` goes.
- **FIX-3311** · The open question stays its own: are some asks between teammates right once
  scoped to a workgroup session, or should that always be tasks?
- **FIX-3312** · Put the choice to the owner in the six-part shape, then carry it out.
- **FIX-3316** · The goal check runs in Teammates against a scratch repository; it needs a host
  that receives GitHub's events.

## Decided while drafting, recorded so no child reopens them

- **Teammates is the host** for the goal check. Shift Manager, the only production caller of
  today's workstreams, is going away.
- **The Pull Request workstream is the only one this epic ships.** Issue, project and release
  workstreams wait for a use.
- **FIX-3310 goes before FIX-3309 merges**, so the names never mean two things (D1).
- **FIX-2092 closes as superseded** when this epic merges, with its six children.

## Decided in review

- **GitHub stays the coding task's channel** ([D3](#d3), ER-7). The coordinator's engineering
  call, 2026-12-17, on the independent analysis: the task's wait is released by its own
  follow's close, so a workstream that forwarded feedback would move that wake. It retires the
  first draft's "only the workstream listens".

## Analysis · 2026-12-17

**Verdict:** right approach, with changes, folded. An independent analyst ran `analysis` and
`reuse-review` on the drafted set. `adhd` did not run: the strongest alternative, GitHub staying
the task's channel, came from reading the code, and it is folded.

1. Reuse — `defineWorkstream` is new, composed from `router`, `sequencer` and `doWhile`, and named
   against `goalSeekLoop`. The kit extends `defineKit`; the entry extends a collection with
   `ownerWrites` (a view can't serve it); one per key reuses keyed dispatch; the Pull Request
   workstream extends `awaitPullRequests` and `followPullRequest`; workgroups extend task
   `target` and FIX-3168; `ask` reuses the suspension.
2. Overstated gap — Teammates' coding tasks already hold to the merge, follow pull requests the
   harness opened, and fix on trusted reviews and red CI. The delta is reviewers that run, a
   re-review, an entry others read, and a cap that asks. Folded into the teams table and the
   closure's control.
3. A second channel would move the task's merge wake (D3, ER-7). Two caps on one loop (seams).
4. Vocabulary — Phase, Verdict and Judge coined (ER-9); the word phase is [Open](#open).
5. Ends that aren't done — a closed pull request, a cancelled task (ER-3).
6. Prior art — [Inngest](https://www.inngest.com/docs/reference/functions/step-wait-for-event)
   matches later events to a run by key; [LangGraph](https://langchain-ai.github.io/langgraph/concepts/low_level/)
   stops for a person with `interrupt` and fails at a recursion limit. Ours asks at the cap.
7. Concerns — D3's flip: keyed dispatch hashes the parent session, so the opening parent must
   be stable per org.

## How it got here

- **Shape set (2026-12-16)** — the owner chose config of blocks over a phase language, a kit,
  and the reactive Pull Request workstream, after five POCs.
- **Drafted (2026-12-17)** — six children and a closure; the lab's key map and the coding task's
  own subscription replaced by existing pieces (D3).
- **Independent analysis (2026-12-17)** — GitHub stays the task's channel; open by key; ends
  that aren't done; the word phase put to the owner.

<a name="open"></a>
## Open · Does a workstream's step get the word "phase"?

- **Plain terms.** On 2026-11-23 you kept "phase" free for a later task-board idea, and coding
  runs took "mode". Your 2026-12-16 shape calls a workstream's steps phases, and D2 keeps them
  off the board.
- **The trade-off.** One familiar word for a step of long work, against a word you reserved.
  Keeping it free means a second word, such as "stage", for the same thing.
- **My recommendation.** Give "phase" to workstreams. D2 already refuses the board idea it was
  kept for. FIX-3309 coins it and updates the `Mode` entry's note.
- **What would change my mind.** A task-board stage on the roadmap.
- **If wrong.** A rename of the kit's config key and one glossary entry before 1.0: one PR, no
  migration.

![Open fork: the word phase. Recommended, give it to workstreams, beside keeping it free and calling them stages; decided by whether a task-board stage is still coming](figures/open-phase-word.svg)

It comes down to the board: D2 rules out the stage the word was kept for.
