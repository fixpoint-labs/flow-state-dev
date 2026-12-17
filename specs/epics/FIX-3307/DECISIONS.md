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
4. Workstreams can be **reactive**: an event opens one per key. The Pull Request workstream opens
   per pull request, linked to the coding task that owns the branch, whoever opened the pull
   request.
5. **A kit**; today's workstreams go; Projects are looked at; workgroups give a workstream's
   members their own sessions.

## The tree

```mermaid
flowchart TD
  E["FIX-3307"] --> D1["D1 · six children and a closure, now"]
  D1 -.->|"rejected"| X1["the kit and the PR workstream alone"]
  E --> D2["D2 · a session running config of blocks"]
  D2 -.->|"rejected"| X2["phases on the task board · FIX-2092"]
  E --> D3["D3 · one way to reach a workstream"]
  D3 -.->|"rejected"| X3["a key map in the kit · two listeners per PR"]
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
| **Locks in** | One session per workstream. Its state is the truth; the entry is the readable copy, published after each turn. A turn is a sequencer whose routers pick the blocks (BP-011). `ask` and the question past a cap use task holds and `suspendForUser`, not a new field. Phases are chosen at open from the input and don't change mid-run |

**What would change my mind:** a real need to queue a later phase's work on a board ahead of
time, such as "write docs" filed on day one for the accepted phase. That is the one thing D does.

![D2 trade-off: a session running config of blocks, chosen, beside phases on the task board; decided by changes to the task board](figures/d2-config-of-blocks.svg)

It comes down to the board: phases on it change three rules every flow depends on.

<a name="d3"></a>
## D3 · One way to reach a workstream, and one listener per pull request

| | |
|---|---|
| **Instead of** | The lab's `WorkstreamHost`: a key-to-session map, held in memory and in a real host in a keyed resource, while the coding task stays subscribed to its own pull request |
| **Because** | The engine's keyed dispatch already lands the same key on the same session and adopts it on a repeat. A stored map is a second way. The session's pull request record already fires once per new pull request, whoever opened it. Two listeners on one pull request's feedback have the coding task fix the same thread twice |
| **Locks in** | The kit stores no key map. FIX-3315 opens from `onPullRequestRecorded`, keyed by the pull request, and follows it through the existing subscription. The coding task is not subscribed to a pull request a workstream watches |

**What would change my mind:** keyed dispatch derives the session from its parent session, so
two openings from different sessions land apart. If FIX-3309 finds an opening event that has no
stable parent, the kit needs a key index, and this card comes back.

![D3 trade-off: one way in by keyed dispatch and one listener, chosen, beside a key map in the kit and two listeners; decided by what a repeated or second event reaches](figures/d3-one-way-in.svg)

It comes down to the repeat: a map must stay in step with sessions; a derived key can't drift.

## Who owns what

![Who owns what: nine rules by seven issues, each rule with one owner](figures/ownership.svg)

Read a row: one *owns* cell is where the rule is decided and built; a *uses* cell must not
re-decide it; a *checks* cell is where the closure proves it.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | **Phases are an object in key order**; integer-like keys are refused. Verdicts are data: `"next"`, `"done"`, `{ to, maxRounds }`, with `wait` and `ask` built in. A move to a phase that already ran needs `maxRounds` | FIX-3308 · FIX-3309, FIX-3315 use | FIX-3309's and FIX-3315's spec review |
| ER-2 | **`act` and `judge` are blocks**, and the turn is a sequencer whose routers pick them. No handler calls a block (BP-011) | FIX-3309 · FIX-3315, FIX-3311 use | Each spec review |
| ER-3 | **Done is a verdict, never a write.** Only a judge's `done`, `next` from the last phase, or the person's answer ends a workstream. A finish the turn doesn't end is refused | FIX-3309 · FIX-3316 checks | The closure's control |
| ER-4 | **One way to ask the person.** `ask`, and a loop past its cap, ask through task holds and `suspendForUser`. The answer is the verdict and may pass the cap. No second question field or answer route | FIX-3309 · FIX-3308 uses | FIX-3309's spec review |
| ER-5 | **One progress entry per workstream**: org-scoped, only the owner writes, any flow reads (`flowIsolation: false`). Published after each turn from session state | FIX-3309 · FIX-3315, FIX-3311 use · FIX-3316 checks | The closure, as a second principal |
| ER-6 | **One workstream per key, by keyed dispatch.** Nothing stores a key map ([D3](#d3)) | FIX-3309 · FIX-3315 uses · FIX-3316 checks | The closure, leg b |
| ER-7 | **One listener per pull request.** Opened from the session's pull request record, whoever opened it. Once a workstream watches a pull request, the coding task hears its reviews and CI only as the workstream sends them | FIX-3315 · FIX-3316 checks | The closure, leg a |
| ER-8 | **Removed, not migrated.** Today's workstream entries are abandoned (BP-034); the kit imports nothing from `workforce/src/projects/` | FIX-3310 · FIX-3309, FIX-3312 use | FIX-3310's PR |
| ER-9 | **One vocabulary.** FIX-3309 rewrites the `Workstream` glossary entry once. No child uses a retired name: `waitingOn` and the other hold names, `.ask`, a `row` name, `work` as a verb or tier, `workGroupId` in a contract | FIX-3309 · every child uses | Each PR's vocabulary checks |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| `Workstream` names and the glossary entry | FIX-3310 and FIX-3309 | 3310 merges first; 3309 coins the names after (ER-9) |
| Task `target` routing | FIX-3310 and FIX-3311 | 3310 keeps `target` and removes only the workstream lead; 3311 routes workgroup messages through it |
| Projects' reads of workstream entries (`project-progress.ts`, `readProject`) | FIX-3310 and FIX-3312 | 3310 removes the workstream half; 3312 decides the rest |
| Done at the merge | FIX-3315 and harness-manager's `awaitPullRequests` | Both read the merge. The coding task settles on its own wait; the workstream ends on its judge's verdict. Neither writes the other |
| A pull request's feedback | FIX-3315 and `followPullRequest` | ER-7 |
| Several sessions per teammate | FIX-3311 and FIX-3168 | 3311's spec says whether it builds on FIX-3168 or waits for it ([D1](#d1)'s trigger) |
| Where each piece lives | FIX-3309 and FIX-3315 | The kit depends on core, engine and orchestration only. The Pull Request workstream, which needs GitHub and subscriptions, lives outside the kit |

## For the child specs

Seeds, not rules. Each binds one child.

- **FIX-3308** · Start from the lab's `define.ts`. Settle the block contracts (the phase input,
  the judgement) and the error a bad config throws at define.
- **FIX-3309** · Start from the lab's `flow.ts` and `entries.ts`; drop `host.ts` (ER-6). Prove a
  keyed dispatch from the opening session reaches the same workstream on a repeat (D3's flip).
- **FIX-3315** · Start from the lab's `pull-request.ts` and its test. Reuse harness-manager's
  `replies` poster for threads; keep `awaitPullRequests` as it is.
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

## Analysis · 2026-12-17

**Verdict:** right approach, with changes, folded. No independent analyst could be dispatched
from the authoring session, so this pass ran in the author's context; the coordinator should
run an independent one before the gate.

1. Reuse — two extend verdicts on Adds treated as new in the lab: the key map (keyed dispatch
   exists) and the coding task's own subscription to its pull request. Both folded into D3, ER-6
   and ER-7. The person's question reuses holds (ER-4).
2. Prior art — [Inngest](https://www.inngest.com/docs/reference/functions/step-wait-for-event)
   matches later events to a run by key; [LangGraph](https://langchain-ai.github.io/langgraph/concepts/low_level/)
   routes by conditional edges, stops for a person with `interrupt`, and fails at a recursion
   limit. Ours asks the person at the cap, which suits long-running work.
3. Other shapes — phases on the board (POC D, FIX-2092) lose on board changes (D2). The next
   variant, an issue workstream, copies nothing but its config.
4. New factors — FIX-3168 and FIX-3279 are filed and bear on FIX-3311 only.
5. Necessity — FIX-3311 is the weakest; kept with a trigger (D1).
6. Ergonomics — one import, one config, one flow; verdict names are the app's own.
7. Concerns — D3's flip is unproven: keyed dispatch derives from the parent session.

## How it got here

- **Shape set (2026-12-16)** — the owner chose config of blocks over a phase language, a kit,
  and the reactive Pull Request workstream, after five POCs.
- **Drafted (2026-12-17)** — six children and a closure; the lab's key map and the coding task's
  own subscription replaced by existing pieces (D3).

**Open: none.**
