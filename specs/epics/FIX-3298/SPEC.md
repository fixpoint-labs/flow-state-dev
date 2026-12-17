# FIX-3298 · A smaller task API: work is a task, a question is an ask

**Spec** · [Decisions](DECISIONS.md)

## Five teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **uses Teammates in its one long session** | Workers ask you for things a teammate could do, and the chief of staff sends researcher and writer "quick asks" as messages. Each lands in a long session and buries the conversation | Work a teammate can do goes out as a task, which runs in a session of its own. A message between teammates asks for no reply. You are asked only what no teammate or tool can answer |
| **writes a worker's prompt** | A task turn can get up to nine task tools from six mixins, and three ways to ask you, with rules about which one ends the turn | Five tools: `createTask`, `updateTask`, `getTask`, `listTasks` and `ask`. The runtime decides how the turn waits |
| **writes a custom worker flow** | Builds `defineSessionBoard`, resolves its board (which can come back empty), and spreads its tools, messages, actions, entries and views by hand | Declares what it does on a message, on a task, and when a task it filed ends. The flow builder adds the board's tools, actions and views. A worker with no delegate that takes tasks is refused by name |
| **shows tasks in an app** | Reads a `held` status, `keptOpenBy` and a list of holds, which disagree, maps stored statuses to display words, and has no read for a task's tree. A long board loads every finished task on each request | Reads one status, a list of holds that says why, and `listTasks({ under })`. A board loads its open tasks; finished ones page in |
| **maintains orchestration and Workforce** | Links a sub-task three ways (`filedByTask`, `PIECE_OF`, `FILED_MARKER`), and keeps a worker's own steps on a second ledger that refuses dependencies across | One `parent` field. A worker's own step is a task for `"me"` on the same board |

**Why now.** Jake, 2026-12-16: "I'm already seeing too many cases in plugin testing where we have
modeled asks instead of tasks, and it creates a bad experience (especially with our single long
lived sessions)." Teammates is where we test on real models, and its one long session per teammate
makes every misplaced ask visible. The storage half of the design shipped (FIX-2944, FIX-2946); what
is left is the API, and the API is what invites the asks.

## The goal, and how we'll know it's met

**In Teammates' one long session, work that a teammate can do goes out as a task, and the person is
asked only what no teammate or tool can answer. An app author builds a worker that files, takes,
splits and hears tasks with the smaller API and nothing else.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake's plugin testing: asks where tasks belong, which bury a long session. Goal 1, validate through real usage: this closes the one failure class plugin testing found here, and adds two real-model goal checks (FIX-3299's and the closure's). Goal 4, keep the foundation honest: three ways to ask, three "not moving" marks and three sub-task links each become one |
| **Smaller, and rejected** | "The prompts say to file a task." FIX-3299's prompts alone can pass a check while the tool list still offers three ways to ask. `sendMessage`'s own text already says "for work someone owes you, file a task", and models still message ([D1](DECISIONS.md#d1), [D2](DECISIONS.md#d2)) |
| **Bigger, and not this epic's** | Lifecycles, phases, verdicts and capped loops (recipes 9 and 12): FIX-3307. A shared or read-only workspace (recipes 8 and 10): FIX-2659, FIX-2929. Asks between workers in a workgroup: FIX-3311 |
| **Not done if** | A worker in Teammates asks the person what a teammate's task could answer · a worker can still ask a teammate for a reply by message · an ask with no task stops reaching the Inbox or resuming its turn (FIX-3307's form) · `defineSessionBoard`, `holdTaskForUser`, the `suspendForUser` tool, filing `questions`, the `held` status, `keptOpenBy`, `filedByTask`, `PIECE_OF`, `FILED_MARKER` or the `plan` ledger is in `packages/*/src` · the repro of FIX-2860 or FIX-3111 still fails · a closure finding is open |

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
| **Signal** | Leg a: each request a teammate can do becomes one task on that teammate; no ask reaches the person for it; no `sendMessage` carries it. A request only the person can answer gets exactly one ask, in the Inbox. Leg b: a fixture worker written from the recipes' proposed column (1 to 6, and 11) files, takes, splits and hears tasks, and asks once with a task and once with no task. It compiles against the public exports and runs |
| **Input** | Held-out requests from Jake's plugin-testing transcripts, which FIX-3299 collects. Never the requests a prompt was tuned on |
| **Anti-game** | Assert on the board and the Inbox as the person reads them, never on a prompt's or a tool's text. Do not edit the fixture to pass |
| **Control that must fail** | Today's `main`: leg a fails (the chief of staff's prompt, `chief-of-staff/WORKER.md:37`, sends facts and copy by message); leg b does not compile |

## What's in the box

![What's in the box. In the box, this epic: work is a task, and a message between workers asks for no reply; one ask, with or without a task; one waiting status beside the holds; a parent link and a tree read, with your own steps as tasks for me; the board declared once with three entry points; open tasks load and finished ones page in. Composed in, already on main: taskBoard and ctx.fns, ctx.suspendForUser, task holds, task sessions, followUpOf, coordinator routing, and FIX-2947's depth and top. Removed: two ask tools and filing questions, a message's reply request, the held status and keptOpenBy, three sub-task links and the plan ledger, defineSessionBoard and its spreads. Below a fence, not built: lifecycles and verdicts, shared workspaces, asks between workers, a migration](figures/end-state.svg)

Everything in the box is a merge of things that exist, so the API gets smaller. The fence holds
the recipes this epic does not take, and where each one lives instead.

**Docs:** the shared story is "work is a task, a question is an ask: a worker files a task for
anything a teammate can do, and asks you only what no one else can answer". FIX-3300 carries it in
its changeset for release; FIX-3304 documents the three entry points.

## The set · as of 2026-12-17

This table is the reviewed snapshot. Linear holds live state. The issue specs come later, as one
spec-set PR.

| Issue | What it delivers | Why the set needs it | Status |
|---|---|---|---|
| [FIX-3299](https://linear.app/fixpoint-labs/issue/FIX-3299) | Prompts and tool text say when to file a task and when to ask. A message between workers asks for no reply (`replyRequested` and `wait` go). A real-model goal check | Jake's driver, now. Ships before any API change, and every later child keeps its check green | Backlog |
| [FIX-3301](https://linear.app/fixpoint-labs/issue/FIX-3301) | One `waiting` status beside the holds list that already says why; the stored status uses the words apps show, and apps' mappings go | Three "not moving" marks become one; FIX-2860 and FIX-3111 are their disagreement | Backlog |
| [FIX-3300](https://linear.app/fixpoint-labs/issue/FIX-3300) | One `ask({ kind, prompt })`: in a task turn, in a turn with no task, and at filing | Three ways to ask become one. The one way to ask a person, for this epic and FIX-3307 ([D3](DECISIONS.md#d3)) | Backlog · blocked by FIX-3299, FIX-3301 |
| [FIX-3302](https://linear.app/fixpoint-labs/issue/FIX-3302) | `parent`; your own steps are tasks for `"me"` on the same board; `listTasks({ under })` | Three links and a second ledger become one field, and a tree anyone can read | Backlog · blocked by FIX-3301, FIX-2947 |
| [FIX-3303](https://linear.app/fixpoint-labs/issue/FIX-3303) | The board, declared once on the existing `taskBoard`, and three entry points; `defineSessionBoard`, its resolver and its spreads go | Recipes 1 to 3: the custom worker's plumbing | Backlog |
| [FIX-3304](https://linear.app/fixpoint-labs/issue/FIX-3304) | Three entry points | **Merges into FIX-3303** ([D1](DECISIONS.md#d1)): a mixin can't carry the entries it would remove | Backlog · proposed to close |
| [FIX-3305](https://linear.app/fixpoint-labs/issue/FIX-3305) | `listTasks({ under })`; one status vocabulary | **Splits into FIX-3302 and FIX-3301** ([D1](DECISIONS.md#d1)): `listTasks` already filters by `filedByTask` | Backlog · proposed to close |
| [FIX-3306](https://linear.app/fixpoint-labs/issue/FIX-3306) | A board loads its open tasks; finished ones page in and archive | A long session's board grows for weeks (BP-033) | Backlog · blocked by FIX-3302 |
| [FIX-3317](https://linear.app/fixpoint-labs/issue/FIX-3317) · closure · **required** | The QA run: the goal check, each team's journey, each child's goal check, the seams | The only child that proves the whole | Backlog · blocked by every other child |

8 children filed, 6 with work once D1 is signed, 1 closure. FIX-3304 and FIX-3305 met their
collapse triggers while drafting: a mixin carries no actions, views or entries, so removing
`defineSessionBoard` is the entry points' change too; and `listTasks` already filters by
`filedByTask`. On sign-off they close, their scope moved as the table says. FIX-3306 is the weakest
fit to the API; it stays because Teammates' long session is the board that grows. If FIX-3299's
check passes and the next plugin-testing round has no misplaced asks, the owner may stop the API
children there ([D1](DECISIONS.md#d1)).

## How the issues flow into each other

```mermaid
flowchart LR
  A["FIX-3299 · work is a task, in the prompts"] -->|"the refusal and its goal check"| B["FIX-3300 · one ask"]
  W["FIX-3301 · one waiting status"] -->|"the holds an ask writes"| B
  W -->|"a hold for open children"| P["FIX-3302 · parent and the tree"]
  X["FIX-2947 · depth and top on the row · consumed"] -.-> P
  P -->|"the key layout"| S["FIX-3306 · open tasks load"]
  M["FIX-3303 · the board and three entry points"]
  Z["FIX-3317 · closure · required"]
```

An edge is what one issue hands the next; a dashed input is consumed, not owned. FIX-3299, FIX-3301
and FIX-3303 start in parallel. Every child blocks the closure issue; those edges are left out of
the picture. FIX-3309, in FIX-3307, consumes FIX-3300's ask ([seams](DECISIONS.md#coordination-seams)).

## What stays as it is

- **Correcting finished work** (`followUpOf`, recipe 7) and **routing through a coordinator**
  (recipe 13). They are the bar the other recipes should read like.
- **Lifecycles, phases, verdicts and loops** (recipes 9 and 12). FIX-3307 owns them.
- **Workspaces and run settings** (recipes 8 and 10): `mode` shipped in FIX-2878; `workspace` is
  FIX-2659's and FIX-2929's.
- **`sendMessage`**, for telling a teammate something. It asks for no reply ([D2](DECISIONS.md#d2)).
  Whether an ask between workers is right inside a workgroup is FIX-3311's question.
- **`getTask`'s wait**, the row's `wait` slot. It is one request waiting on a task's end, not a
  task that isn't moving.
- **The task session**: one per task and worker (`taskSessionKey`, `workforce/src/conversation-board/board.ts:484`).
- **`ctx.suspendForUser`**, the engine's stop for a person, which every ask rides.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| The Task API Recipes page (artifact, `main` at `5a370a88`) | **Quarried.** Its proposed column is this design, without recipes 8 to 10 and 12. Its storage notes predate FIX-2946: boards are already per-session copies, with no partitions |
| FIX-2944 ([#5880](https://github.com/fixpoint-labs/flow-state-dev/pull/5880)): SQL prefix reads use the index | **Builds on.** FIX-3306 starts there |
| FIX-2946 ([#5997](https://github.com/fixpoint-labs/flow-state-dev/pull/5997)): a session's board, `ctx.fns.<name>` and `.at({ session })` | **Builds on.** The one way code reaches a board (ER-6) |
| FIX-2878: `mode` on a task, in place of `harnessFeature` | **Kept.** Recipe 8 |
| FIX-3097: the coding-run judge removed | **Kept removed.** Verdicts are FIX-3307's |
| [FIX-2947's spec](https://github.com/fixpoint-labs/flow-state-dev/blob/main/specs/issues/FIX-2947/SPEC.md) (merged in [#5783](https://github.com/fixpoint-labs/flow-state-dev/pull/5783)): depth and the top task on each row; the chain record goes | **Builds on.** The chain limits' home. FIX-3302 lands after it |
| FIX-1876 D3: *Ask* means only a question to a person | **Kept.** The one ask's name ([D3](DECISIONS.md#d3)) |
| FIX-2317: a question is one kind of hold | **Kept.** FIX-3301 makes waiting one status beside it |
| FIX-3307's epic spec ([#6614](https://github.com/fixpoint-labs/flow-state-dev/pull/6614), open), ER-4: a workstream asks with `suspendForUser` | **Amended by agreement:** FIX-3300 owns the call; whichever merges second renames ([D3](DECISIONS.md#d3)) |

| Adds | Existing piece considered | Verdict, and how composed |
|---|---|---|
| One `ask` tool (FIX-3300) | `holdTaskForUser`, the `suspendForUser` tool, filing `questions`, `ctx.suspendForUser` | **Replaces three tools with one**, on `ctx.suspendForUser` and the holds' two sources (`tasks/schema/hold.ts`) |
| The `waiting` status (FIX-3301) | The `held` status; `Task.holds`; the Inbox view's `waiting` (`inbox/task-view.ts:28`) | **Reuses** `holds` for why, and **extends** the status with the view's word |
| `parent` and `listTasks({ under })` (FIX-3302) | `filedByTask`, its two markers, and `listTasks`' `filedByTask` filter | **Replaces** three links with one, and **extends** the filter to a tree |
| The board, declared once (FIX-3303) | `taskBoard` and `ctx.fns.<name>`; `defineSessionBoard` | **Reuses `taskBoard`.** No `defineBoard` or `boards()` beside it (ER-6) |
| Three entry points (FIX-3303) | The `work` entry, the `onTaskSettled` and message entries; `workerFlow`'s `roles` | **Extends** `worker-roles`: today's entries, declared rather than spread |
| An index on open tasks (FIX-3306) | FIX-2532's field indexes; FIX-2944's ranges | **Extends** them |

| The debt | |
|---|---|
| **Removes** | Two ask tools and filing questions; `replyRequested` and `wait` on a message; the `held` status and `keptOpenBy`; three sub-task links and the `plan` ledger; `defineSessionBoard` in nine package files and 24 goal files; `taskSettledEntry`'s policy and `decideNotice` |
| **Adds** | One tool, one field, one status word, one index, three entry names |
| **Leaves** | Shift Manager's devteam worker (`em.mts`) on `defineSessionBoard`: FIX-3303 moves it, or it goes with Shift Manager. The goals that prove a removed behaviour (`asks-a-person-one-way`, `a-worker-plans-its-own-steps`) are rewritten by the child that removes it, not kept green on the old API |

**Net: down.** Every Add replaces two or more things.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** tasks, not asks, in Teammates on
a real model, and a fixture worker on the smaller API. If wrong: we ship a smaller API and the long
session still fills with asks, or we keep a tool surface that invites them.

**[The set's debt](#whats-already-here-and-the-debt), net down:** each Add replaces two or more
things. If wrong: a renamed API with the old one still beside it.

1. **[D1](DECISIONS.md#d1) · Six children and a closure, behaviour first.** If wrong: a cycle on
   Goal 4 cleanup that the prompts alone would have made unnecessary.
2. **[D2](DECISIONS.md#d2) · A message between workers asks for no reply; work is a task.** If
   wrong: a quick fact costs a task, and Teammates feels slower.
3. **[D3](DECISIONS.md#d3) · One `ask`, owned here, with a no-task form.** If wrong: FIX-3307 waits
   on this epic's name, or renames once.

**Open: none.**

Epic · 9 issues · Teammates and plugins · Goal 1, validate through real usage · Goal 4, keep the
foundation honest
