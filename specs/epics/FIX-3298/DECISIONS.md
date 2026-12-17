# FIX-3298 · Decisions

[Spec](SPEC.md) · **Decisions**

The calls above any one child: what was chosen, what lost, and what each locks in for the
children and the closure. Three are the sign-off surface. The rest are recorded so no child
reopens them.

## The tree

```mermaid
flowchart TD
  E["FIX-3298"] --> D1["D1 · six children and a closure, behaviour first"]
  D1 -.->|"rejected"| X1["the prompts alone · FIX-3299"]
  E --> D2["D2 · a message between workers asks for no reply"]
  D2 -.->|"rejected"| X2["keep replies · prompts judge what is work"]
  E --> D3["D3 · one ask, owned here, with a no-task form"]
  D3 -.->|"rejected"| X3["each epic asks its own way"]
```

<a name="d1"></a>
## D1 · Six children and a closure, behaviour first

| | |
|---|---|
| **Instead of** | FIX-3299 alone: prompts and tool text that say "file a task", with no change to the API |
| **Because** | A task turn is offered up to nine task tools and three ways to ask, and the chief of staff's prompt tells it to send work by message. A prompt that says "file a task" fights that tool list, and every new worker prompt fights it again. FIX-3299 goes first anyway: it gives relief now, and a goal check every API child keeps green |
| **Locks in** | Eight were filed; six have work. FIX-3304 merges into FIX-3303, because a mixin carries no actions, views or entries, so removing `defineSessionBoard` changes the entries too. FIX-3305 splits: its tree read into FIX-3302 (`listTasks` already filters by `filedByTask`), its status mappings into FIX-3301. FIX-3299 ships before FIX-3300 |

**What would change my mind:** FIX-3299's goal check passes on a real model in Teammates, and the
next plugin-testing round shows no misplaced asks. Then the API half is Goal 4 cleanup, and the
owner may stop it there and put the cycle on work that moves Goal 1. That is read when FIX-3299
merges.

![D1 trade-off: six children and a closure with the prompts first, chosen, beside the prompts alone; decided by whether the tool list still invites the asks; the price is six children of API change](figures/d1-behaviour-first.svg)

It comes down to the tool list: prompts alone leave three ways to ask on offer.

<a name="d2"></a>
## D2 · A message between workers asks for no reply; anything that needs an answer is a task

| | |
|---|---|
| **Instead of** | Keeping `sendMessage`'s `replyRequested` and `wait`, with prompts and a refusal judging which messages carry work. That is Teammates' rule today: "quick asks are messages" (`chief-of-staff/WORKER.md:37`) |
| **Because** | A message lands in the teammate's one long session, and its reply in yours. A task runs in its own task session, one per task and worker (`taskSessionKey`), and only its result comes back. `sendMessage`'s own text already says "for work someone owes you, file a task", and models still message: a judgement in a prompt doesn't hold. Without a reply to ask for, a request for work can't go by message |
| **Locks in** | FIX-3299 removes `replyRequested` and `wait` from worker-to-worker messages, and rewrites the chief of staff's prompt. A quick fact costs a task. FIX-3259's demo, which shows a message-based quick ask, changes. An answer between workers comes back only with FIX-3311's workgroups, if its spec proves it right |

This departs from two frameworks on purpose: CrewAI gives agents "delegate work" and "ask question"
as separate tools, and A2A lets the callee answer with a message. Neither has our cost: one long
session per teammate, which every reply lands in.

**What would change my mind:** FIX-3311 shows a question between teammates, inside a workgroup
session, that a task would make worse. Then that reply comes back there, scoped to the workgroup,
and ER-1 is amended by a follow-up.

![D2 trade-off: no reply between workers, so work is a task, chosen, beside keeping replies and letting prompts judge what is work; decided by what stops the next prompt from sending work by message; the price is a task for a quick fact and a changed demo](figures/d2-work-is-a-task.svg)

It comes down to the next prompt: tool text already forbids it, and models still message.

<a name="d3"></a>
## D3 · One way to ask a person, owned by FIX-3300, with a no-task form

| | |
|---|---|
| **Instead of** | Each epic asking its own way: FIX-3307 building on `suspendForUser` while this epic replaces it. Or an ask only a task can make |
| **Because** | Two callers need the ask with no task: a workstream is a session, not a task (FIX-3307 ER-4), and a plain turn in Teammates asks too. The `suspendForUser` tool already has that form (`kind: "input"` on a turn with no task). One owner keeps one name. The name is `ask`: the glossary's *Ask* entry already means only a question to a person (FIX-1876 D3) |
| **Locks in** | FIX-3300 owns the call and edits the *Ask* entry, whose sweeps refuse `ask`-built identifiers and an `ask` field today. On a task, `ask` holds the task and resumes it on the answer; with no task, it suspends the turn, the Inbox lists it with no task, and the answer goes back to that turn. Whichever of FIX-3300 and FIX-3309 merges second renames its call |

**What would change my mind:** FIX-3300's spec finds that one tool can't cover both forms without a
third answer route beside the two `main` has. Then it is an Open item for the owner, never decided
away by dropping the no-task form.

![D3 trade-off: one ask owned by FIX-3300 with a no-task form, chosen, beside each epic asking its own way; decided by who else calls it, a workstream with no task; the price is a cross-epic contract and a glossary edit](figures/d3-one-ask.svg)

It comes down to the workstream: it asks with no task, so the one ask must too.

## Who owns what

![Who owns what: eight rules by seven issues, each rule with one owner](figures/ownership.svg)

Read a row: one *owns* cell is where the rule is decided and built; a *uses* cell must not
re-decide it; a *checks* cell is where the closure proves it.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | **Work is a task.** Anything a teammate or a delegate can do is filed as a task for them. A message between workers asks for no reply. The person is asked only what no teammate or tool can answer | FIX-3299 · FIX-3300 uses · FIX-3317 checks | The closure, leg a |
| ER-2 | **One way to ask a person:** `ask({ kind, prompt })`, `kind` one of `question`, `confirm`, `approval`, `review`. On a task it holds the task and resumes it on the answer; with no task it suspends the turn and the answer returns there; at filing it holds the new task. One tool and one Inbox item per ask; no third answer route beside the holds' two sources, and no second question field. FIX-3309 uses it ([D3](#d3)) | FIX-3300 · FIX-3317 checks | FIX-3300's spec review; the closure, leg b |
| ER-3 | **One way to say "not moving":** status `waiting`, with `holds` saying why. Each hold names what releases it, open children included. The `held` status and `keptOpenBy` go; `getTask`'s `wait` slot stays. A release follows the filing rule for its assignee | FIX-3301 · FIX-3300, FIX-3302 use | FIX-3300's and FIX-3302's spec review |
| ER-4 | **One status vocabulary:** the stored status is what an app shows. It takes the words the Inbox view shows today (`inbox/task-view.ts:28`), without `held`. No app or view keeps a mapping | FIX-3301 · FIX-3317 checks | FIX-3301's PR |
| ER-5 | **One link to a parent:** `parent`, read as a tree with `listTasks({ under })`. A worker's own step is a task for `"me"` on the same board, so it may depend on a delegate's task. A parent ends after its children. Depth and breadth limits stay where FIX-2947 puts them, on the row | FIX-3302 · FIX-3306 uses | FIX-3306's spec review |
| ER-6 | **One way for code to reach a board:** the `taskBoard` mixin and `ctx.fns.<name>`, with `.at({ session })` for another session's. No `defineBoard` or `boards()` beside them | FIX-3303 · FIX-3302 uses | Each spec review |
| ER-7 | **Three entry points:** a worker flow declares `onMessage`, `onTask` and `onTaskSettled`; the flow builder adds the rest. Nothing is spread by hand | FIX-3303 · FIX-3317 checks | The closure, leg b |
| ER-8 | **No read loads a whole board to find what is open** (BP-033). Finished tasks are read a page at a time | FIX-3306 · FIX-3302 uses | FIX-3302's spec review |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| The ask tools' text and refusal | FIX-3299 and FIX-3300 | 3299 lands on today's tools first; 3300 keeps its goal check green on `ask` |
| The one ask, across epics | FIX-3300 and FIX-3309 (FIX-3307) | 3300 owns it (ER-2). 3309 uses what is on `main` when it lands; whichever merges second renames its call. FIX-3307's ER-4 is being amended on #6614 to name FIX-3300 |
| Asks between workers | FIX-3299 and FIX-3311 (FIX-3307) | 3299 removes the reply (ER-1). 3311's spec says whether a reply inside a workgroup is right; if so, ER-1 is amended |
| The demo's quick ask | FIX-3299 and FIX-3259 (#6556) | 3259's demo shows the chief of staff messaging researcher for facts. Whichever merges second moves it to a task |
| A task's holds | FIX-3301 and FIX-3300 | 3301 owns the list's kinds and the status; 3300 writes its holds through them |
| Open children | FIX-3301 and FIX-3302 | `keptOpenBy: "filed"` becomes a hold on open children, a kind 3301 defines and 3302 writes |
| The chain's limits | FIX-3302 and FIX-2947 | 2947 moves depth and the top task onto the row; 3302 keeps them and lands after |
| Two open bugs | FIX-3301 and FIX-2860, FIX-3111 | 3301's spec names each bug's end, and their repros become its tests. FIX-3111 may land first on the direct route; 3301 keeps its rule on release |
| The board view | FIX-3303 and FIX-3282 | 3282 moves the board view out of the coding kit; 3303 adds no second view |
| The key layout | FIX-3302 and FIX-3306 | 3306 indexes the layout 3302 writes |
| Glossary entries | FIX-3300, FIX-3301, FIX-3303 | 3300 edits *Ask*; 3301 edits *Hold*; 3303 edits *Task tools* if the tool set changes. Each in the PR that changes the name |

## For the child specs

Seeds, not rules. Each binds one child.

- **FIX-3299** · Start from the chief of staff's prompt (lines 25 and 37) and Jake's transcripts.
  Until they arrive, build the check's requests from that prompt's own cases; the held-out set
  comes from the transcripts. The control is today's `main`. Count the 11 source files that read
  `replyRequested`.
- **FIX-3300** · Settle the filing field's name with the *Ask* entry's `ask-mark` sweep. `kind:
  "input"`'s no-task behaviour becomes `question`. Say whether the holds' two sources stay two.
- **FIX-3301** · `holds` exists; this adds the status. Give `keptOpenBy: "steer"` a home. Say how
  the Inbox tells "waiting on you" from "waiting on a teammate" once the stored word is wider.
- **FIX-3302** · The plan's answer step (`planned`, `MAX_ANSWERS_AGAIN`) survives the ledger;
  one board then serves two modes.
- **FIX-3303** · Extend `worker-roles` rather than declaring beside `roles`. Weigh past-tense
  names (`onTaskSettled`'s siblings) for the other two. Home the entries a worker flow wires today
  (`dispatch`, `checkWaitingTask`, `onTaskSteered`, `fileScheduledTask`). `onTaskSettled` still
  goes through the ending's record when `decideNotice` goes. Decide `reportProgress`,
  `listDelegates` and `sendMessage` by name against ER-2.
- **FIX-3306** · Name the archive's age, and whether it is a mark or a move.
- **FIX-3317** · Leg b's fixture lives where the closure PR keeps it running after the wrap.

## Decided while drafting, recorded so no child reopens them

- **No `defineBoard` and no `boards()`.** The recipes page sketched them; `taskBoard` and
  `ctx.fns.<name>` already do that job (owner, 2026-11-28, FIX-2946; glossary *A session's board*).
  Workforce's session board is already a `taskBoard` (`board.ts:1230`), and so is the plan
  (`plan.ts:463`).
- **The stored status takes the Inbox's words.** One vocabulary, the one apps already show.
- **The `wait` slot stays.** It is `getTask`'s waiter, never model-facing, not a "not moving" mark.
- **Stored tasks are abandoned, never migrated or read twice** (BP-034). Each removed name is
  refused by name.
- **Not in this epic:** recipes 8, 9, 10 and 12, and the workgroups question.

## Decided in review

None yet.

## What the end-state POC showed

None built. The recipes page puts today's code beside the proposed code for each recipe.

## Analysis · 2026-12-17

**Verdict:** right approach, with changes, folded. `analysis` and `reuse-review` ran on the draft
in this session. `adhd` did not run: the session could not start sub-agents, so objective 3 below
is one pass, not isolated frames. Watermark: 2026-12-15.

1. Reuse: none of the Adds is a second mechanism. `ask` extends `ctx.suspendForUser` and the holds;
   `waiting` reuses `holds`; `parent` and the tree read extend `filedByTask` and its filter; the
   board reuses `taskBoard`; the entry points extend `worker-roles`; the index extends FIX-2532's.
2. Prior art: LangGraph's `interrupt` is one pause with one resume, with or without a task (D3).
   A2A's `input-required` is one waiting state (ER-3). CrewAI's "ask question" tool and A2A's
   message answers are the opposite of D2; D2 now says why.
3. Other shapes: the strongest was a subtraction, removing a message's reply instead of judging
   which messages carry work. **Folded into D2.** Second, a smaller division. **Folded into D1**:
   six children.
4. New factors: FIX-3259's demo and FIX-3282's board view became seams. FIX-3168 weakens the
   "one long session" premise over time; single-session mode stays, so it doesn't move the
   approach.
5. Necessity: it should exist, leaner. D1's mind-change test is read when FIX-3299 merges.
6. Ergonomics: `onMessage` and `onTask` break the past-tense pattern; the stored `waiting` is wider
   than the Inbox's; `"me"` is a literal. Seeds for FIX-3301 and FIX-3303.
7. Concerns: `main` already has two answer routes for a person's answer (`tasks/schema/hold.ts`).
   **Folded:** ER-2 forbids a third. The `wait` slot is not a "not moving" mark. **Folded:** it
   stays. 24 goal files use `defineSessionBoard`. **Folded** into the debt.

## How it got here

- **Design (2026-12-16)** — the Task API Recipes page; Jake's plugin-testing driver. Recipes 9 and
  12 went to FIX-3307.
- **Drafted (2026-12-17)** — eight children and a closure; FIX-3317 filed. The one ask is owned
  here with a no-task form, by agreement with FIX-3307. `defineBoard` and `boards()` dropped for
  `taskBoard`.
- **Analysis (2026-12-17)** — six children with work (FIX-3304 and FIX-3305 merge); a message
  between workers asks for no reply; the `wait` slot stays; ER-2 allows the two answer routes
  `main` has and no third.

**Open: none.**
