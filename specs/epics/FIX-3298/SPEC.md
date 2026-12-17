# FIX-3298 · A smaller task API: work is a task, a question is an ask

**Spec** · [Decisions](DECISIONS.md)

## Five teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **uses Teammates in its one long session** | Workers ask you for things a teammate could do, and the chief of staff sends researcher and writer "quick asks" as messages. Each lands in a long session and buries the conversation | Work a teammate can do goes out as a task, which runs in a session of its own. `tell` lets a teammate know something and wants no reply. A quick question to a teammate is an `askSession`. Both go to a session the two share, never to either one's long session. You are asked only what no teammate or tool can answer |
| **writes a worker's prompt** | A task turn can get up to nine task tools from six mixins, three ways to ask you, and a message that may or may not want a reply | Three verbs, one meaning each: `tell` wants no reply; a task (`createTask`, `updateTask`, `getTask`, `listTasks`) is work, and nobody blocks on it; an ask blocks for an answer, `askUser` from you and `askSession` from a teammate. The runtime decides how the turn waits |
| **writes a custom worker flow** | Builds `defineSessionBoard`, resolves its board (which can come back empty), and spreads its tools, messages, actions, entries and views by hand | Declares what it does on a message, on a task, and when a task it filed ends. The flow builder adds the board's tools, actions and views. A worker with no delegate that takes tasks is refused by name |
| **shows tasks in an app** | Reads a `held` status, `keptOpenBy` and a list of holds, which disagree, maps stored statuses to display words, and has no read for a task's tree. A long board loads every finished task on each request | Reads one status, a list of holds that says why, and `listTasks({ under })`. A board loads its open tasks; finished ones page in |
| **maintains orchestration and Workforce** | Links a sub-task three ways (`filedByTask`, `PIECE_OF`, `FILED_MARKER`), and keeps a worker's own steps on a second ledger that refuses dependencies across | One `parent` field. A worker's own step is a task for `"self"` on the same board |

**Why now.** Jake, 2026-12-16: "I'm already seeing too many cases in plugin testing where we have
modeled asks instead of tasks, and it creates a bad experience (especially with our single long
lived sessions)." Teammates is where we test on real models, and its one long session per teammate
makes every misplaced ask visible. The storage half of the design shipped (FIX-2944, FIX-2946); what
is left is the API, and the API is what invites the asks.

## The goal, and how we'll know it's met

**In Teammates' one long session, work that a teammate can do goes out as a task, a quick question
to a teammate is an `askSession` into the session the two share, and the person is asked only what no teammate
or tool can answer. An app author builds a worker that files, takes,
splits and hears tasks with the smaller API and nothing else.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake's plugin testing: asks where tasks belong, which bury a long session. Goal 1, validate through real usage: this closes the one failure class plugin testing found here, and adds two real-model goal checks (FIX-3299's and the closure's). Goal 4, keep the foundation honest: three ways to ask, three "not moving" marks and three sub-task links each become one |
| **Smaller, and rejected** | "The prompts say to file a task." FIX-3299's prompts alone can pass a check while the tool list still offers three ways to ask. `sendMessage`'s own text already says "for work someone owes you, file a task", and models still message ([D1](DECISIONS.md#d1), [D2](DECISIONS.md#d2)) |
| **Bigger, and not this epic's** | Lifecycles, phases, verdicts and capped loops (recipes 9 and 12): FIX-3307. A shared or read-only workspace (recipes 8 and 10): FIX-2659, FIX-2929. Workgroups: FIX-3311, FIX-3307's to scope; a workgroup is an N-member message board, reached by `into` ([D3](DECISIONS.md#d3)) |
| **Not done if** | A worker in Teammates asks the person what a teammate's task could answer · a `tell` can ask for a reply · a tell or an `askSession` lands in either one's long session or in a fresh one · an `askSession`'s answering turn can file, delegate or ask · an `askSession` has no time limit, or reaches the person's Inbox · an ask with no task stops reaching the Inbox or resuming its turn (FIX-3307's form) · `defineSessionBoard`, `holdTaskForUser`, the `suspendForUser` tool, the `sendMessage` tool, filing `questions`, the `held` status, `keptOpenBy`, `filedByTask`, `PIECE_OF`, `FILED_MARKER` or the `plan` ledger is in `packages/*/src` · the repro of FIX-2860 or FIX-3111 still fails · a closure finding is open |

```mermaid
flowchart LR
  A["packed Teammates · a real model · one long session"] --> L1["leg a · held-out requests a teammate can do"]
  A --> L2["leg b · a fixture worker on the smaller API"]
  L1 --> R["the board and the Inbox, as the person sees them"]
  L2 --> R
  R -->|"tasks, not asks · the fixture files, splits, hears and asks"| P["PASS · the epic's goal is met"]
  C["control · today's main"] -.-> L1
  L1 -.->|"under the control"| F["must FAIL · asks and messages"]
```

Leg a is the behaviour Jake saw; leg b is what keeps it from coming back with the next worker. On
today's `main` the chief of staff's own prompt sends work by message, so leg a must fail.

| How we verify | |
|---|---|
| **Goal check** | The closure issue's goal check ([FIX-3317](https://linear.app/fixpoint-labs/issue/FIX-3317)), in Teammates packed and installed outside the workspace, on a real model, on one `main` commit after every other child merges. Its clean run is the wrap condition |
| **Signal** | Leg a: each request a teammate can do becomes one task on that teammate; no ask reaches the person for it; no `tell` carries it. A quick fact a teammate knows is one `askSession` to that teammate, on the pair's message board, and neither long session gains the exchange. A request only the person can answer gets exactly one ask, in the Inbox. Leg b: a fixture worker written from the recipes' proposed column (1 to 6, and 11) files, takes, splits and hears tasks, asks the person once with a task and once with no task, and asks a worker's session once. It compiles against the public exports and runs |
| **Input** | A sealed pool of synthetic requests the closure writes and no child runs first; the transcripts were asked for and did not arrive, and join that pool if they do. Never the requests a prompt was tuned on |
| **Anti-game** | Assert on the board and the Inbox as the person reads them, never on a prompt's or a tool's text. Do not edit the fixture to pass |
| **Control that must fail** | Today's `main`: leg a fails (the chief of staff's prompt, `chief-of-staff/WORKER.md:37`, sends facts and copy by message, into both long sessions); leg b does not compile |

## What's in the box

![What's in the box. In the box, this epic: three verbs, tell, task and ask, where tell wants no reply; askUser, to a person with or without a task, and askSession, to a worker on the pair's message board; one waiting status beside the holds; a parent link and a tree read, with your own steps as tasks for self; the board declared once with three entry points; open tasks load and finished ones page in. Composed in, already on main: taskBoard and ctx.fns, ctx.suspendForUser, the wait gate, task holds, task sessions and derived worker sessions, followUpOf, coordinator routing, and FIX-2947's depth and top. Removed: two ask tools and filing questions, sendMessage and its reply request, the held status and keptOpenBy, three sub-task links and the plan ledger, defineSessionBoard and its spreads. Below a fence, not built: lifecycles and verdicts, shared workspaces, workgroups, a migration](figures/end-state.svg)

Everything in the box is a merge of things that exist, so the API gets smaller. The fence holds
the recipes this epic does not take, and where each one lives instead.

**Docs:** the shared story is "tell, task, ask: a worker tells a teammate what it should know,
files a task for anything a teammate can do, and asks, you with `askUser` or a teammate with `askSession`, only
when it must wait for the answer". FIX-3300 carries it in
its changeset for release; FIX-3303 documents the three entry points.

## The set · as of 2026-12-17

This table is the reviewed snapshot. Linear holds live state. The issue specs come later, as one
spec-set PR.

| Issue | What it delivers | Why the set needs it | Status |
|---|---|---|---|
| [FIX-3299](https://linear.app/fixpoint-labs/issue/FIX-3299) | Prompts and tool text say when to tell, file a task, or ask. `sendMessage` becomes `tell`, which wants no reply (`replyRequested` and `wait` go); coins *Tell*. A real-model goal check | Jake's driver, now. Ships before any API change, and every later child keeps its check green | Backlog |
| [FIX-3301](https://linear.app/fixpoint-labs/issue/FIX-3301) | One `waiting` status beside the holds list that already says why; the stored status uses the words apps show, and apps' mappings go | Three "not moving" marks become one; FIX-2860 and FIX-3111 are their disagreement | Backlog |
| [FIX-3318](https://linear.app/fixpoint-labs/issue/FIX-3318) | Message boards: one per pair of workers, N members for a workgroup, a user-scoped record each member reads from its own side; its messages are the message log's rows, its sender the server's. Moves tell's landing between workers there | The landing `tell` and `askSession` share, and the record FIX-3311's workgroups build on. Split out of FIX-3300 by the spec set ([D3](DECISIONS.md#d3)) | In Spec Review · blocked by FIX-3299 |
| [FIX-3300](https://linear.app/fixpoint-labs/issue/FIX-3300) | One ask, two tools. `askUser`, to a person: in a task turn, in a turn with no task, and at filing. `askSession`, to a worker: onto the pair's message board or one a named session carries, answered with no work tools, under a time limit | Three ways to ask a person become one tool, and a message's wait becomes the other. The one ask, for this epic and FIX-3307 ([D3](DECISIONS.md#d3)) | Backlog · blocked by FIX-3299, FIX-3301, FIX-3318 |
| [FIX-3302](https://linear.app/fixpoint-labs/issue/FIX-3302) | `parent`; your own steps are tasks for `"self"` on the same board; `listTasks({ under })` | Three links and a second ledger become one field, and a tree anyone can read | Backlog · blocked by FIX-3301, FIX-2947 |
| [FIX-3303](https://linear.app/fixpoint-labs/issue/FIX-3303) | The task board, declared once on the existing `taskBoard`, and three entry points; `defineSessionBoard`, its resolver and its spreads go | Recipes 1 to 3: the custom worker's plumbing | Backlog |
| [FIX-3304](https://linear.app/fixpoint-labs/issue/FIX-3304) | Three entry points | **Merges into FIX-3303** ([D1](DECISIONS.md#d1)): a mixin can't carry the entries it would remove | Backlog · proposed to close |
| [FIX-3305](https://linear.app/fixpoint-labs/issue/FIX-3305) | `listTasks({ under })`; one status vocabulary | **Splits into FIX-3302 and FIX-3301** ([D1](DECISIONS.md#d1)): `listTasks` already filters by `filedByTask` | Backlog · proposed to close |
| [FIX-3306](https://linear.app/fixpoint-labs/issue/FIX-3306) | A board loads its open tasks; finished ones page in. **Deferrable**: performance, not verb misuse | A long session's board grows for weeks (BP-033) | Backlog · blocked by FIX-3302 |
| [FIX-3317](https://linear.app/fixpoint-labs/issue/FIX-3317) · closure · **required** | The QA run: the goal check, each team's journey, each child's goal check, the seams | The only child that proves the whole | Backlog · blocked by every other child |

9 children filed, 7 with work once D1 is signed, 1 closure. FIX-3318 was split out of FIX-3300 by
the spec set, on the owner's question. FIX-3304 and FIX-3305 met their
collapse triggers while drafting: a mixin carries no actions, views or entries, so removing
`defineSessionBoard` is the entry points' change too; and `listTasks` already filters by
`filedByTask`. On sign-off they close, their scope moved as the table says. FIX-3306 is the weakest
fit to the API; it stays because Teammates' long session is the board that grows. If FIX-3299's
check passes and the next plugin-testing round has no misplaced asks, the owner may stop the API
children there ([D1](DECISIONS.md#d1)).

## How the issues flow into each other

```mermaid
flowchart LR
  A["FIX-3299 · tell, task, ask, in the prompts"] -->|"the refusal and its goal check"| B["FIX-3300 · askUser · askSession"]
  A -->|"tell, renamed"| MB["FIX-3318 · message boards"]
  MB -->|"the landing askSession posts to"| B
  W["FIX-3301 · one waiting status"] -->|"the holds an ask writes"| B
  W -->|"a hold for open children"| P["FIX-3302 · parent and the tree"]
  X["FIX-2947 · depth and top on the row · consumed"] -.-> P
  P -->|"the key layout"| S["FIX-3306 · open tasks load"]
  M["FIX-3303 · the board and three entry points"]
  Z["FIX-3317 · closure · required"]
```

An edge is what one issue hands the next; a dashed input is consumed, not owned. FIX-3299, FIX-3301
and FIX-3303 start in parallel. Every child blocks the closure issue; those edges are left out of
the picture. FIX-3311, in FIX-3307, builds workgroups on FIX-3318's boards; FIX-3309 consumes FIX-3300's ask ([seams](DECISIONS.md#coordination-seams)).

## What stays as it is

- **Correcting finished work** (`followUpOf`, recipe 7) and **routing through a coordinator**
  (recipe 13). They are the bar the other recipes should read like.
- **Lifecycles, phases, verdicts and loops** (recipes 9 and 12). FIX-3307 owns them.
- **Workspaces and run settings** (recipes 8 and 10): `mode` shipped in FIX-2878; `workspace` is
  FIX-2659's and FIX-2929's.
- **A message's delivery** (`messages/send-message.ts`), as `tell`, and its log, whose rows are a
  message board's messages and whose sender the server stamps (FIX-3318). Only its name, its reply and
  its wait go ([D2](DECISIONS.md#d2)). Whether a reply inside a workgroup is still needed is FIX-3311's question.
- **`getTask`'s wait**, the row's `wait` slot. It is one request waiting on a task's end, not a
  task that isn't moving.
- **The task session**: one per task and worker (`taskSessionKey`, `workforce/src/conversation-board/board.ts:484`).
- **The derived worker session id** (`workers/derive-session-id.ts`). A worker's session on a
  message board is one more of its criteria, the board's id (FIX-3318), the same criteria
  FIX-3168's sessions use. The worker sessions view's list of a person's conversations leaves it
  out ([D3](DECISIONS.md#d3)).
- **`ctx.suspendForUser`**, the engine's stop for a person, which every `askUser` rides. An `askSession`
  parks on the wait gate instead (`waitOnRequest`), as a message's wait does today, so it
  never reaches the Inbox.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| The Task API Recipes page (artifact, `main` at `5a370a88`) | **Quarried.** Its proposed column is this design, without recipes 8 to 10 and 12. Its storage notes predate FIX-2946: boards are already per-session copies, with no partitions |
| FIX-2944 ([#5880](https://github.com/fixpoint-labs/flow-state-dev/pull/5880)): SQL prefix reads use the index | **Builds on.** FIX-3306 starts there |
| FIX-2946 ([#5997](https://github.com/fixpoint-labs/flow-state-dev/pull/5997)): a session's board, `ctx.fns.<name>` and `.at({ session })` | **Builds on.** The one way code reaches a board (ER-6) |
| FIX-2878: `mode` on a task, in place of `harnessFeature` | **Kept.** Recipe 8 |
| FIX-3097: the coding-run judge removed | **Kept removed.** Verdicts are FIX-3307's |
| [FIX-2947's spec](https://github.com/fixpoint-labs/flow-state-dev/blob/main/specs/issues/FIX-2947/SPEC.md) (merged in [#5783](https://github.com/fixpoint-labs/flow-state-dev/pull/5783)): depth and the top task on each row; the chain record goes | **Builds on.** The chain limits' home. FIX-3302 lands after it |
| FIX-1876 D3: *Ask* means only a question to a person | **Amended.** *Ask* becomes the umbrella, a blocking question, still never delivering work, with two tools: `askUser` and `askSession`. FIX-3300's PR edits the entry's `ask-symbol` sweep to admit exactly those names ([D3](DECISIONS.md#d3)) |
| FIX-2239, FIX-2318: `sendMessage({ wait })`, a blocking reply by message (`messages/wait-for-reply.ts`) | **Reshaped** into `askSession`: it parks on the wait gate as today, with an `external` hold on a task, and goes to the pair's message board (FIX-3318), not the long session ([D3](DECISIONS.md#d3)) |
| FIX-2317: a question is one kind of hold | **Kept.** FIX-3301 makes waiting one status beside it |
| FIX-3307's epic spec ([#6614](https://github.com/fixpoint-labs/flow-state-dev/pull/6614), open), ER-4: a workstream asks with `suspendForUser` | **Amended by agreement:** FIX-3300 owns the call; whichever merges second renames ([D3](DECISIONS.md#d3)) |

| Adds | Existing piece considered | Verdict, and how composed |
|---|---|---|
| `tell` (FIX-3299) | `sendMessage` and its delivery | **Reuses** the delivery under one name, less the reply and the wait |
| `askUser` and `askSession` (FIX-3300) | `holdTaskForUser`, the `suspendForUser` tool, filing `questions`, `ctx.suspendForUser`; `sendMessage({ wait })` | **`askUser` replaces three tools**, on `ctx.suspendForUser` and the holds' two sources (`tasks/schema/hold.ts`). **`askSession` replaces a message's wait**: it **reuses** a message's delivery and the wait gate, with an `external` hold on a task, posting to FIX-3318's board; `into` is today's `{ session }` target. No new transport |
| Message boards (FIX-3318) | The message log (`messages/message-log.ts`); a worker session per asker and target | **Extends** the log: each row gains `messageBoardId`, and a small `messageBoards` record keeps a board's members and a window of its row ids. A worker's session on it is keyed by one more criterion |
| The `waiting` status (FIX-3301) | The `held` status; `Task.holds`; the Inbox view's `waiting` (`inbox/task-view.ts:28`) | **Reuses** `holds` for why, and **extends** the status with the view's word |
| `parent` and `listTasks({ under })` (FIX-3302) | `filedByTask`, its two markers, and `listTasks`' `filedByTask` filter | **Replaces** three links with one, and **extends** the filter to a tree |
| The task board, declared once (FIX-3303) | `taskBoard` and `ctx.fns.<name>`; `defineSessionBoard` | **Reuses `taskBoard`.** No `defineBoard` or `boards()` beside it (ER-6) |
| Three entry points (FIX-3303) | The `work` entry, the `onTaskSettled` and message entries; `workerFlow`'s `roles` | **Extends** `worker-roles`: today's entries, declared rather than spread; `work` renamed `onTaskReceived` |
| An index on open tasks (FIX-3306) | FIX-2532's field indexes; FIX-2944's ranges | **Extends** them |

| The debt | |
|---|---|
| **Removes** | Two ask tools and filing questions; `sendMessage`'s name, `replyRequested`, and `wait` on a message with its `wait-for-reply.ts`; the `held` status and `keptOpenBy`; three sub-task links and the `plan` ledger; `defineSessionBoard` in nine package files and 24 goal files; `taskSettledEntry`'s policy and `decideNotice` |
| **Adds** | Two tools (`askUser`, `askSession`), one renamed tool (`tell`), one field, one status word, one index, one small collection (`messageBoards`, members and a window over the log's rows); one entry renamed (`onTaskReceived`) |
| **Leaves** | Shift Manager's devteam worker (`em.mts`) on `defineSessionBoard`: FIX-3303 moves it, or it goes with Shift Manager. The goals that prove a removed behaviour (`asks-a-person-one-way`, `a-worker-plans-its-own-steps`) are rewritten by the child that removes it, not kept green on the old API |

**Net: down.** Every Add replaces two or more things; `tell` is a rename that drops two options.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** work as tasks, a quick fact as an
ask in the session the pair shares, and the person asked only what no one else can answer, in Teammates on a
real model; and a fixture worker on the smaller API. If wrong: we ship a smaller API and the long
session still fills with asks, or we keep a tool surface that invites them.

**[The set's debt](#whats-already-here-and-the-debt), net down:** each Add replaces two or more
things. If wrong: a renamed API with the old one still beside it.

1. **[D1](DECISIONS.md#d1) · Seven children and a closure, behaviour first.** If wrong: a cycle on
   Goal 4 cleanup that the prompts alone would have made unnecessary.
2. **[D2](DECISIONS.md#d2) · Three verbs: `tell` wants no reply, a task is work, an ask blocks (`askUser`, `askSession`).**
   If wrong: `sendMessage` renamed across prompts and a demo for no gain.
3. **[D3](DECISIONS.md#d3) · One ask, two tools, `askUser` and `askSession`, owned by FIX-3300.** An
   `askSession` or a tell to a worker goes to the pair's message board (FIX-3318), or `into` one a session
   carries; never a fresh one. If wrong: what the target learns there misses the work in its long
   session, or FIX-3307 renames once.

**Open: none.**

Epic · 10 issues · Teammates and plugins · Goal 1, validate through real usage · Goal 4, keep the
foundation honest
