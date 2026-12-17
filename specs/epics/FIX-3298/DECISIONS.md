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
  E --> D2["D2 · three verbs · tell, task, ask"]
  D2 -.->|"rejected"| X2["a message that may ask for a reply"]
  D2 -.->|"rejected"| X2b["one tool · a mode argument or a router"]
  E --> D3["D3 · one blocking ask, to a person or an agent"]
  D3 -.->|"rejected"| X3["each epic asks its own way · an ask into a long or a fresh session"]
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
## D2 · Three verbs, one meaning each: tell, task, ask

| | |
|---|---|
| **Instead of** | Keeping `sendMessage`'s `replyRequested` and `wait`, with prompts and a refusal judging which messages carry work. That is Teammates' rule today: "quick asks are messages" (`chief-of-staff/WORKER.md:37`) |
| **Because** | The owner, 2026-12-17: "very clear unambiguous tools for ask and task, and we should add tell." **Tell** lets another session know something and wants no reply. A **task** is work with a result, and the filer doesn't block on it. An **ask** blocks for an answer, from a person or another agent ([D3](#d3)). A message's reply lands in the teammate's long session and comes back into yours; `sendMessage`'s own text already says "for work someone owes you, file a task", and models still message. With one meaning per tool, work can't go by `tell`. Tell and ask between workers land in a session with context, the pair's DM session by default, never either top-level long session ([D3](#d3)) |
| **Locks in** | FIX-3299 renames `sendMessage` to `tell`, removes `replyRequested` and `wait`, rewrites the chief of staff's prompt, and coins the *Tell* glossary entry. Until FIX-3300 lands, a quick fact costs a task; after, it is an ask. FIX-3259's demo, which shows a message-based quick ask, changes |

**Three tools, not one.** The owner asked whether one tool could pick among the three paths.
Rejected, two ways. One tool with a mode argument only moves the choice into an argument: its
merged schema has fields that apply to one mode each, which strict schemas handle badly (BP-016),
and its description covers three things. One tool that routes for itself adds a hidden model call
and hides the failure this epic fixes: an ask for work is quietly rerouted instead of refused by
name. Three tools give each its own short description, fields and refusals, and the choice shows
in traces, where FIX-3299's goal check reads it. Within `ask`, a person or an agent is the target,
not a second tool.

This departs from two frameworks on purpose: A2A lets the callee answer with a message, and a
message there can carry work. CrewAI's split of "delegate work" from "ask question" is the
nearest prior art, and D3's ask is its "ask question", sent into the pair's DM session because
ours has a long session per teammate.

**What would change my mind:** plugin testing shows a tell's information sitting in a DM session
while the work it was for runs in the target's long session. Then a tell gains that session as a
target, by a follow-up that amends ER-1. Or FIX-3299's check shows models still mispick among the
three tools at a rate a router would fix; then one routing tool is weighed again.

![D2 trade-off: three verbs, tell, task and ask, chosen, beside a message that may ask for a reply with prompts judging what is work; decided by what stops the next prompt from sending work by message; the price is a renamed tool and a changed demo](figures/d2-work-is-a-task.svg)

It comes down to the next prompt: a tool with two meanings gets used for both.

<a name="d3"></a>
## D3 · One blocking ask, to a person or an agent, owned by FIX-3300

| | |
|---|---|
| **Instead of** | Each epic asking its own way: FIX-3307 building on `suspendForUser` while this epic replaces it. Or an ask only a task can make. Or an ask to an agent that lands in its long session, as `sendMessage({ wait })` does today. Or one in a fresh session, where the agent has only its memory and instructions |
| **Because** | Two callers need the ask with no task: a workstream is a session, not a task (FIX-3307 ER-4), and a plain turn in Teammates asks too. The `suspendForUser` tool already has that form. An ask to an agent needs context. The owner, 2026-12-17: "by default one worker talking to another is like a DM session just between them. They might have a history of working together that is useful." So it goes to a **DM session**: one per asker, target and user, reused by every ask and tell between them. Or, named with `into`, to a session the caller has for that topic, such as a workgroup's. A question that would need a fresh session is a task. One owner keeps one name |
| **Locks in** | FIX-3300 owns the call and the DM session. To a person: on a task it holds the task and resumes it on the answer; with no task it suspends the turn, the Inbox lists it with no task, and the answer goes back there (FIX-3307's seam, unchanged). To an agent, it blocks the same way: the asking task goes `waiting` on a hold the answer releases, or the turn with no task suspends. The answering turn gets no tool that files, delegates or asks, so real work must be a task. An ask has a time limit, and an ask from a turn that is answering one is refused by name, so no chain or cycle forms. FIX-3300 widens the *Ask* entry. Whichever of FIX-3300 and FIX-3309 merges second renames its call |

**Keyed by the worker session's derived id, not keyed dispatch.** Keyed dispatch hashes the parent
session into the run (`deriveDispatchRunSessionId`), so a worker asking from its long session and
then from a task session would open two DM sessions and split their history. The derived worker
session id is per user, organisation, flow and criteria (`workers/derive-session-id.ts`), and its
criteria already name the conversation a delegate session serves. FIX-3300 adds the asking worker
as one more criterion: one DM session, wherever the asker works from, with no stored map.

**One way to key a teammate's other sessions.** The DM session is not a second scheme beside
FIX-3168's several sessions per teammate or FIX-3311's workgroup sessions. All three are worker
sessions keyed and found by their criteria (`WorkerSessionCriteria`): the DM session by the asker,
a workgroup session by one more key of FIX-3311's, and the extra conversations FIX-3168 lets a
person switch between by the worker alone. The worker sessions view already lists a person's
conversations with a worker (`workerConversations`, FIX-2725), and leaves out any session that
carries another key, as it leaves out task, delegate and lead sessions today. So a DM session
stays out of the list where FIX-3168 shows a teammate's sessions: the person doesn't converse
there; it holds the pair's exchanges.

The `into` target leaves FIX-3311's question answerable: a reply between members could be scoped to
a workgroup session that way. FIX-3311 answers it, and stays FIX-3307's to scope.

**What would change my mind:** FIX-3300's spec finds that one tool can't cover a person and an
agent, or the no-task form, without a third answer route beside the two `main` has. Then it is an
Open item for the owner, never decided away by dropping a form. Or FIX-3168's design keys teammate
sessions some other way than their criteria; then the DM session moves to that key, so a
teammate's sessions keep one.

![D3 trade-off: one blocking ask to a person or an agent, owned by FIX-3300, chosen, beside each epic asking its own way and an ask into a long or a fresh session; decided by who calls it and what the answer needs, a workstream with no task and a teammate with shared history; the price is a cross-epic contract, a DM session per pair, and a wider Ask entry](figures/d3-one-ask.svg)

It comes down to the answer's context: the pair's history, not a long session's noise or a blank one.

## Who owns what

![Who owns what: eight rules by seven issues, each rule with one owner](figures/ownership.svg)

Read a row: one *owns* cell is where the rule is decided and built; a *uses* cell must not
re-decide it; a *checks* cell is where the closure proves it.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | **Three verbs, one meaning each.** `tell` lets another session know and wants no reply. A task is work with a result, and nobody blocks on it. `ask` blocks for an answer. Between workers, a tell or an ask lands in the pair's DM session or a session named with `into`, never either top-level long session and never a fresh one. Anything a teammate or a delegate can do is a task for them. The person is asked only what no teammate or tool can answer | FIX-3299 · FIX-3300 uses · FIX-3317 checks | The closure, leg a |
| ER-2 | **One `ask`, to a person or an agent.** To a person, `kind` is one of `question`, `confirm`, `approval`, `review`: on a task it holds the task and resumes it on the answer; with no task it suspends the turn and the answer returns there; at filing it holds the new task. To an agent, it goes to the pair's DM session, one per asker, target and user, keyed by the asker as one more worker-session criterion on the derived id, or `into` a session the asker can reach; it blocks the same way, and the answering turn gets no tool that files, delegates or asks. Every ask has a time limit, and an ask from an answering turn is refused by name. One tool, and one Inbox item per ask to a person; no third answer route beside the holds' two sources, and no second question field. FIX-3309 uses the person's form ([D3](#d3)) | FIX-3300 · FIX-3317 checks | FIX-3300's spec review; the closure, legs a and b |
| ER-3 | **One way to say "not moving":** status `waiting`, with `holds` saying why. Each hold names what releases it, open children included. The `held` status and `keptOpenBy` go; `getTask`'s `wait` slot stays. A release follows the filing rule for its assignee | FIX-3301 · FIX-3300, FIX-3302 use | FIX-3300's and FIX-3302's spec review |
| ER-4 | **One status vocabulary:** the stored status is what an app shows. It takes the words the Inbox view shows today (`inbox/task-view.ts:28`), without `held`. No app or view keeps a mapping | FIX-3301 · FIX-3317 checks | FIX-3301's PR |
| ER-5 | **One link to a parent:** `parent`, read as a tree with `listTasks({ under })`. A worker's own step is a task for `"me"` on the same board, so it may depend on a delegate's task. A parent ends after its children. Depth and breadth limits stay where FIX-2947 puts them, on the row | FIX-3302 · FIX-3306 uses | FIX-3306's spec review |
| ER-6 | **One way for code to reach a board:** the `taskBoard` mixin and `ctx.fns.<name>`, with `.at({ session })` for another session's. No `defineBoard` or `boards()` beside them | FIX-3303 · FIX-3302 uses | Each spec review |
| ER-7 | **Three entry points:** a worker flow declares `onMessage`, `onTask` and `onTaskSettled`; the flow builder adds the rest. Nothing is spread by hand | FIX-3303 · FIX-3317 checks | The closure, leg b |
| ER-8 | **No read loads a whole board to find what is open** (BP-033). Finished tasks are read a page at a time | FIX-3306 · FIX-3302 uses | FIX-3302's spec review |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| The ask tools' text and refusal | FIX-3299 and FIX-3300 | 3299 lands on today's tools first, with `tell` and no reply; until 3300 lands, a quick fact is a task. 3300 keeps its goal check green on `ask` |
| The one ask, across epics | FIX-3300 and FIX-3309 (FIX-3307) | 3300 owns it (ER-2). 3309 uses what is on `main` when it lands; whichever merges second renames its call. FIX-3307's ER-4 is being amended on #6614 to name FIX-3300 |
| Tell's landing | FIX-3299 and FIX-3300 | 3299 renames `sendMessage` to `tell` and removes the reply, where messages land today. 3300 opens the DM session and moves tell's landing there with the ask's |
| Workgroup sessions | FIX-3300 and FIX-3311 (FIX-3307) | 3300 owns the DM default and the `into` parameter. 3311 owns workgroup and topic sessions, and plugs in as an `into` target. That leaves its question, "can a reply between members be scoped to a workgroup session?", answerable; FIX-3311 answers it |
| Sessions beyond a teammate's long one | FIX-3300, FIX-3168 and FIX-3311 (FIX-3307) | One way to key and find them: the worker-session criteria on `main` (`WorkerSessionCriteria`, the derived id). 3300 adds the asker for the DM session; 3311 keys a workgroup session as one more criterion; 3168's extra conversations carry the worker alone, which the worker sessions view lists (`workerConversations`). That list leaves out a session carrying any other key, so the DM session never shows where 3168 lists a teammate's sessions. None waits on another. #6614 names the same owner |
| An ask to an agent, from a workstream | FIX-3300 and FIX-3309 (FIX-3307 ER-4) | ER-4 covers the person's form and is unchanged. A workstream asks an agent through ER-2's agent form, the same call; whether it does is FIX-3309's call, not a second ask |
| The demo's quick ask | FIX-3299, FIX-3300 and FIX-3259 (#6556) | 3259's demo shows the chief of staff messaging researcher for facts. Whichever merges second moves it to a task, and to an ask once 3300 lands |
| A task's holds | FIX-3301 and FIX-3300 | 3301 owns the list's kinds and the status; 3300 writes its holds through them |
| Open children | FIX-3301 and FIX-3302 | `keptOpenBy: "filed"` becomes a hold on open children, a kind 3301 defines and 3302 writes |
| The chain's limits | FIX-3302 and FIX-2947 | 2947 moves depth and the top task onto the row; 3302 keeps them and lands after |
| Two open bugs | FIX-3301 and FIX-2860, FIX-3111 | 3301's spec names each bug's end, and their repros become its tests. FIX-3111 may land first on the direct route; 3301 keeps its rule on release |
| The board view | FIX-3303 and FIX-3282 | 3282 moves the board view out of the coding kit; 3303 adds no second view |
| The key layout | FIX-3302 and FIX-3306 | 3306 indexes the layout 3302 writes |
| Glossary entries | FIX-3299, FIX-3300, FIX-3301, FIX-3303 | 3299 coins *Tell* and retires the `sendMessage` tool name, `replyRequested` and a message's `wait`; `tell` is retired by no entry today. 3300 widens *Ask* to a blocking question to a person or an agent, still never delivering work, and re-reads its `ask-prose` sweep, which refuses "asked worker". 3301 edits *Hold*; 3303 edits *Task tools* if the tool set changes. Each in the PR that changes the name |

## For the child specs

Seeds, not rules. Each binds one child.

- **FIX-3299** · Start from the chief of staff's prompt (lines 25 and 37) and Jake's transcripts.
  Until they arrive, build the check's requests from that prompt's own cases; the held-out set
  comes from the transcripts. The control is today's `main`. Count the 11 source files that read
  `replyRequested`. A message's `wait` goes; FIX-3300 reshapes `wait-for-reply.ts`'s blocking half.
- **FIX-3300** · Settle the filing field's name with the *Ask* entry's `ask-mark` sweep; its
  `ask-symbol` sweep refuses `askAgent`, so the agent form is the same `ask` with a target. `kind:
  "input"`'s no-task behaviour becomes `question`. Say whether the holds' two sources stay two.
  For the agent form: the DM session's criterion on `WorkerSessionCriteria`, listed in
  `CRITERIA_STATE_KEYS` so `workerConversations` leaves the DM session out of a person's list; the `into` check,
  which today's `{ session }` target (`messages/message-target.ts`) already makes on the session's
  own record (BP-031); the hold an ask to an agent writes (an `external` hold released by the
  answer's delivery, `due` for the limit); and which tools a DM-session turn on a tell keeps.
- **FIX-3301** · `holds` exists; this adds the status. Give `keptOpenBy: "steer"` a home. Say how
  the Inbox tells "waiting on you" from "waiting on a teammate" once the stored word is wider.
- **FIX-3302** · The plan's answer step (`planned`, `MAX_ANSWERS_AGAIN`) survives the ledger;
  one board then serves two modes.
- **FIX-3303** · Extend `worker-roles` rather than declaring beside `roles`. Weigh past-tense
  names (`onTaskSettled`'s siblings) for the other two. Home the entries a worker flow wires today
  (`dispatch`, `checkWaitingTask`, `onTaskSteered`, `fileScheduledTask`). `onTaskSettled` still
  goes through the ending's record when `decideNotice` goes. Decide `reportProgress`,
  `listDelegates` and `tell` by name against ER-1 and ER-2.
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
- **Not in this epic:** recipes 8, 9, 10 and 12, and workgroup sessions themselves (FIX-3311).

## Decided in review

- **Tell, task, ask (owner, 2026-12-17).** Three tools, one meaning each; an ask may go to an
  agent. Folded into [D2](#d2), [D3](#d3), ER-1 and ER-2, and FIX-3300's scope. The person's ask
  and FIX-3307's seam are unchanged.
- **Three tools, not one (owner question, 2026-12-17).** One tool with a mode, or one that routes
  for itself, rejected in [D2](#d2); stands unless the owner objects.
- **The session matters (owner, 2026-12-17).** Tell and ask between workers go to the pair's DM
  session, or `into` a topic session; never a fresh one, which is task territory. This replaced a
  first fold that sent an agent's ask into a short session of its own. Keyed by the derived worker
  session id, not keyed dispatch, so the pair keeps one history ([D3](#d3)).
- **One way to key a teammate's other sessions (architect review, round 1).** The DM session,
  FIX-3168's extra conversations and FIX-3311's workgroup sessions all key on the worker-session
  criteria; the conversation list leaves the DM session out. FIX-3311's question is left to
  FIX-3311, no longer answered here. Folded into [D3](#d3), ER-2 and the seams.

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
   A2A's `input-required` is one waiting state (ER-3). A2A's message answers are the opposite of
   D2; D2 says why. CrewAI's "ask question" became D3's ask to an agent, after the owner's direction.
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
- **Owner's direction (2026-12-17)** — tell, task and ask. `sendMessage` becomes `tell`; an ask
  can go to an agent, into the pair's DM session or a named topic session. FIX-3300 owns it.

**Open: none.**
