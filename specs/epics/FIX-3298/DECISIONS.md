# FIX-3298 · Decisions

[Spec](SPEC.md) · **Decisions**

The calls above any one child: what was chosen, what lost, and what each locks in for the
children and the closure. Three are the sign-off surface. The rest are recorded so no child
reopens them.

## The tree

```mermaid
flowchart TD
  E["FIX-3298"] --> D1["D1 · seven children and a closure, behaviour first"]
  D1 -.->|"rejected"| X1["the prompts alone · FIX-3299"]
  E --> D2["D2 · three verbs · tell, task, ask"]
  D2 -.->|"rejected"| X2["a message that may ask for a reply"]
  D2 -.->|"rejected"| X2b["one tool · a mode argument or a router"]
  E --> D3["D3 · askUser and askSession · FIX-3300 owns both"]
  D3 -.->|"rejected"| X3["each epic asks its own way · into a long or a fresh session"]
  D3 -.->|"rejected"| X3b["one ask with a target · fields, wait and limit differ"]
```

<a name="d1"></a>
## D1 · Seven children and a closure, behaviour first

| | |
|---|---|
| **Instead of** | FIX-3299 alone: prompts and tool text that say "file a task", with no change to the API |
| **Because** | A task turn is offered up to nine task tools and three ways to ask, and the chief of staff's prompt tells it to send work by message. A prompt that says "file a task" fights that tool list, and every new worker prompt fights it again. FIX-3299 goes first anyway: it gives relief now, and a goal check every API child keeps green |
| **Locks in** | Eight were filed, and the spec set split a ninth, FIX-3318, message boards, out of FIX-3300; seven have work. FIX-3304 merges into FIX-3303, because a mixin carries no actions, views or entries, so removing `defineSessionBoard` changes the entries too. FIX-3305 splits: its tree read into FIX-3302 (`listTasks` already filters by `filedByTask`), its status mappings into FIX-3301. FIX-3299 ships before FIX-3300 |

**What would change my mind:** FIX-3299's goal check passes on a real model in Teammates, and the
next plugin-testing round shows no misplaced asks. Then the API half is Goal 4 cleanup, and the
owner may stop it there and put the cycle on work that moves Goal 1. That is read when FIX-3299
merges.

![D1 trade-off: seven children and a closure with the prompts first, chosen, beside the prompts alone; decided by whether the tool list still invites the asks; the price is six children of API change](figures/d1-behaviour-first.svg)

It comes down to the tool list: prompts alone leave three ways to ask on offer.

<a name="d2"></a>
## D2 · Three verbs, one meaning each: tell, task, ask

| | |
|---|---|
| **Instead of** | Keeping `sendMessage`'s `replyRequested` and `wait`, with prompts and a refusal judging which messages carry work. That is Teammates' rule today: "quick asks are messages" (`chief-of-staff/WORKER.md:37`) |
| **Because** | The owner, 2026-12-17: "very clear unambiguous tools for ask and task, and we should add tell." **Tell** lets another session know something and wants no reply. A **task** is work with a result, and the filer doesn't block on it. An **ask** blocks for an answer: `askUser` from a person, `askSession` from another worker's session ([D3](#d3)). A message's reply lands in the teammate's long session and comes back into yours; `sendMessage`'s own text already says "for work someone owes you, file a task", and models still message. With one meaning per tool, work can't go by `tell`. A tell or an `askSession` between workers lands in a session with context, the pair's message board by default, never either top-level long session ([D3](#d3)) |
| **Locks in** | FIX-3299 renames `sendMessage` to `tell`, removes `replyRequested` and `wait`, rewrites the chief of staff's prompt, and coins the *Tell* glossary entry. Until FIX-3300 lands, a quick fact costs a task; after, it is an `askSession`. FIX-3259's demo, which shows a message-based quick ask, changes |

**Separate tools, not one.** The owner asked whether one tool could pick among the paths.
Rejected, two ways. One tool with a mode argument only moves the choice into an argument: its
merged schema has fields that apply to one mode each, which strict schemas handle badly (BP-016),
and its description covers three things. One tool that routes for itself adds a hidden model call
and hides the failure this epic fixes: an ask for work is quietly rerouted instead of refused by
name. Separate tools give each its own short description, fields and refusals, and the choice shows
in traces, where FIX-3299's goal check reads it. The same argument splits a person's question from
an agent's into two tools under the one verb ([D3](#d3), the owner, 2026-12-17): their fields,
landing, wait and time limit all differ, so a target argument would be a mode argument.

This departs from two frameworks on purpose: A2A lets the callee answer with a message, and a
message there can carry work. CrewAI's split of "delegate work" from "ask question" is the
nearest prior art, and D3's `askSession` is its "ask question", sent onto the pair's message board
because ours has a long session per teammate.

**What would change my mind:** plugin testing shows a tell's information sitting on a message board
while the work it was for runs in the target's long session. Then a tell gains that session as a
target, by a follow-up that amends ER-1. Or FIX-3299's check shows models still mispick among the
tools at a rate a router would fix; then one routing tool is weighed again.

![D2 trade-off: three verbs, tell, task and ask, chosen, beside a message that may ask for a reply with prompts judging what is work; decided by what stops the next prompt from sending work by message; the price is a renamed tool and a changed demo](figures/d2-work-is-a-task.svg)

It comes down to the next prompt: a tool with two meanings gets used for both.

<a name="d3"></a>
## D3 · One ask, two tools: `askUser` for a person, `askSession` for a worker's session, owned by FIX-3300

| | |
|---|---|
| **Instead of** | Each epic asking its own way: FIX-3307 building on `suspendForUser` while this epic replaces it. Or an ask only a task can make. Or one `ask` whose target picks a person or an agent (this card's first form, amended by the spec set). Or a question to an agent that lands in its long session, as `sendMessage({ wait })` does today. Or one in a fresh session, where the agent has only its memory and instructions |
| **Because** | Two callers need the ask with no task: a workstream is a session, not a task (FIX-3307 ER-4), and a plain turn in Teammates asks too. The `suspendForUser` tool already has that form. An ask to an agent needs context. The owner, 2026-12-17: "by default one worker talking to another is like a DM session just between them. They might have a history of working together that is useful." So it goes to a **message board**: one per pair of workers and user, reused by every ask and tell between them in either direction, each worker reading it from its own side (owner, #6619, below). Or, named with `into`, to a session the caller has for that topic, such as a workgroup's. A question that would need a fresh session is a task. A person's question and an agent's share no field beyond the prompt: one lands in the Inbox and may wait a week, the other lands on a message board, parks on the wait gate and has a time limit, so they are two tools, as D2's argument against a mode says. The owner, 2026-12-17: "Consult is a good idea, but it creates confusion because ask and tell seem like things that go with each other, but ask is actually about humans and consult is about workers. I wonder if it should just be askUser and askSession". *Ask* stays the umbrella word: a blocking question, with two named tools. One owner keeps both names |
| **Locks in** | FIX-3300 owns the call; FIX-3318 owns message boards. To a person: on a task it holds the task and resumes it on the answer; with no task it suspends the turn, the Inbox lists it with no task, and the answer goes back there (FIX-3307's seam, unchanged). `askSession`, to a worker's session, parks on the wait gate, never a person's stop, so it never reaches the Inbox: a task turn's task goes `waiting` on an `external` hold the answer releases; a turn with no task parks with no hold. The answering turn gets no tool that files, delegates or asks, so real work must be a task. An `askSession` has a time limit, and one from a turn that is answering one is refused by name, so no chain or cycle forms. `askUser` keeps today's deadline rule; its kinds are `question`, `approval` and `review`. FIX-3300 widens *Ask* to the umbrella and admits exactly the two tool names in its `ask-symbol` sweep. Whichever of FIX-3300 and FIX-3309 merges second renames its call |

**A message board, read by perspective (owner, #6619).** The spec set first keyed a DM
session as one more worker-session criterion. The owner: that "creates two separate half-duplex
sessions per pair: `A → B` lands in `(worker: B, askingWorker: A)`, while `B → A` lands in
`(worker: A, askingWorker: B)`. Neither side sees the other direction's history, so it isn't a real
shared DM and becomes throwaway work once Workgroups (FIX-3311) land." A session belongs to one
worker, so a history both read lives outside both: a user-scoped message board, which FIX-3318
builds as a `messageBoards` record of members and a window over the message log's rows, whose
sender the server already stamps. With no `into`, the pair's two-member board id comes from the sorted pair; with
`into` a session whose state carries a `messageBoardId`, that board is used. A turn on
a message board reads its history from the record by perspective (its own messages as `assistant`,
others' as `user`, named) and appends its final outward message; its own session keeps its tool
calls, reasoning and wait-gate state private. "This gives true bidirectional DMs out of the box
(one shared history per pair) and establishes the exact N-participant primitive Workgroups
(FIX-3311) need."

**A message board, beside the task board (owner, 2026-12-17).** The record was first called a
shared conversation, which collides with a *worker conversation*, a person's session with a worker
(`workerConversations`, FIX-2725, FIX-3168). The owner: "maybe we solve that by saying TaskBoard and
MessageBoard. Like the concept is a "Board" ... Boards are resources. Boards track things. So the
concept of Board doesn't need to be owned by tasks. It would mean though that we always say
taskBoard or messageBoard not just board." So: collection `messageBoards`, state key
`messageBoardId`. A pair's board has two members; a FIX-3311 workgroup's has N. *Board* becomes a
generic word with two kinds, and public names always qualify it (ER-6). Not `MessageChannel`: the
DOM already has a global `MessageChannel`. Not *thread*: the glossary guards it, and it already
names a routine's `internal:<topic>` thread. A worker's session on a message board carries the
board's id as one more criterion (`WorkerSessionCriteria`), so the person's list leaves it out, as
it leaves out task, delegate and lead sessions today.

FIX-3311's workgroups become N-member message boards, reached by `into` a session that
carries one. FIX-3311 still scopes them, and stays FIX-3307's.

**What would change my mind:** FIX-3299's goal check shows models choosing between `askUser` and
`askSession` wrongly (asking the person what a teammate knows) more often than with one tool. Then one
`ask` with a target is weighed again. Or FIX-3168's design keys teammate
sessions some other way than their criteria; then a worker's session on a message board
moves to that key, so a teammate's sessions keep one.

![D3 trade-off: askUser for a person and askSession for a worker's session, owned by FIX-3300, chosen, beside each epic asking its own way and a question into a long or a fresh session; decided by who calls it and what the answer needs, a workstream with no task and a teammate with shared history; the price is a cross-epic contract, a message board per pair, and a wider Ask entry](figures/d3-one-ask.svg)

It comes down to the answer's context: the pair's history, not a long session's noise or a blank one.

## Who owns what

![Who owns what: eight rules by eight issues, each rule with one owner](figures/ownership.svg)

Read a row: one *owns* cell is where the rule is decided and built; a *uses* cell must not
re-decide it; a *checks* cell is where the closure proves it.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | **Three verbs, one meaning each.** `tell` lets another session know and wants no reply. A task is work with a result, and nobody blocks on it. An ask blocks for an answer: `askUser` from a person, `askSession` from a worker. Between workers, a tell or an `askSession` lands on the pair's message board or the one a session named with `into` carries, never either top-level long session and never a fresh one. Anything a teammate or a delegate can do is a task for them. The person is asked only what no teammate or tool can answer | FIX-3299 · FIX-3300, FIX-3318 use · FIX-3317 checks | The closure, leg a |
| ER-2 | **One ask, two tools: `askUser` to a person, `askSession` to a worker's session.** `askUser`'s `kind` is one of `question`, `approval` (with `onReject`), `review`, batched in its schema: on a task it holds the task and resumes it on the answer; with no task it suspends the turn and the answer returns there; at filing it holds the new task. One Inbox item per ask; no third answer route beside the holds' two sources, and no second question field. `askSession` goes to the pair's message board (FIX-3318), one per pair and user and read by each worker from its own side, or `into` a session the asking worker can reach. One ask per turn across both tools, guarded per request (`turn-wait.ts`). It parks on the wait gate, never `ctx.suspendForUser`, so it never reaches the Inbox; the answering turn gets no tool that files, delegates or asks; it always has a time limit; and an `askSession` from an answering turn is refused by name. FIX-3309 uses `askUser` ([D3](#d3)) | FIX-3300 · FIX-3318 uses · FIX-3317 checks | FIX-3300's spec review; the closure, legs a and b |
| ER-3 | **One way to say "not moving":** status `waiting`, with `holds` saying why. Each hold names what releases it, open children included. The `held` status and `keptOpenBy` go; `getTask`'s `wait` slot stays. A release follows the filing rule for its assignee | FIX-3301 · FIX-3300, FIX-3302 use | FIX-3300's and FIX-3302's spec review |
| ER-4 | **One status vocabulary:** the stored status is what an app shows. It takes the words the Inbox view shows today (`inbox/task-view.ts:28`), without `held`. No app or view keeps a mapping | FIX-3301 · FIX-3317 checks | FIX-3301's PR |
| ER-5 | **One link to a parent:** `parent`, read as a tree with `listTasks({ under })`. A worker's own step is a task for `"self"` on the same board, so it may depend on a delegate's task. A parent ends after its children. Depth and breadth limits stay where FIX-2947 puts them, on the row | FIX-3302 · FIX-3306 uses | FIX-3306's spec review |
| ER-6 | **One way for code to reach a task board:** the `taskBoard` mixin and `ctx.fns.<name>`, with `.at({ session })` for another session's. No `defineBoard` or `boards()` beside them. *Board* is generic, of two kinds, task board and message board, and a public name always qualifies it (owner) | FIX-3303 · FIX-3302, FIX-3318 use | Each spec review |
| ER-7 | **Three entry points:** a worker flow declares `onMessageReceived`, `onTaskReceived` and `onTaskSettled` (`work` renamed, owner); the flow builder adds the rest. Nothing is spread by hand | FIX-3303 · FIX-3317 checks | The closure, leg b |
| ER-8 | **No read loads a whole board to find what is open** (BP-033). Finished tasks are read a page at a time | FIX-3306 · FIX-3302 uses | FIX-3302's spec review |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| The ask tools' text and refusal | FIX-3299 and FIX-3300 | 3299 lands on today's tools first, with `tell` and no reply; until 3300 lands, a quick fact is a task. 3300 keeps its goal check green on `askUser` and `askSession` |
| The one ask, across epics | FIX-3300 and FIX-3309 (FIX-3307) | 3300 owns it (ER-2). 3309 uses what is on `main` when it lands; whichever merges second renames its call. FIX-3307's ER-4 is being amended on #6614 to name FIX-3300 |
| Tell's landing | FIX-3299 and FIX-3318 | 3299 renames `sendMessage` to `tell` and removes the reply, where messages land today. 3318 opens message boards and moves tell's landing between workers there |
| The ask's landing | FIX-3318 and FIX-3300 | 3318 owns the board, its perspective read and the server-set sender, and lands first. 3300's `askSession` writes its question and its answer as log rows on that board, stamped the same way, and owns `into` |
| Workgroups | FIX-3318 and FIX-3311 (FIX-3307) | 3318 owns message boards, the pair default and posting to a session that carries one; 3300 owns `askSession`'s `into`. 3311's workgroups become N-member message boards: a workgroup session carries a `messageBoardId`, and `into` it appends there. 3311 owns who is in a workgroup and its sessions; its question, "can a reply between members be scoped to a workgroup session?", becomes yes, by that record |
| Sessions beyond a teammate's long one | FIX-3318, FIX-3168 and FIX-3311 (FIX-3307) | One way to key and find them: the worker-session criteria on `main` (`WorkerSessionCriteria`, the derived id). 3318 adds a message board's id, for a worker's session on one; a workgroup is a message board, so 3311 needs no key of its own; 3168's extra conversations carry the worker alone, which the worker sessions view lists (`workerConversations`). That list leaves out a session carrying any other key, so a session on a message board never shows where 3168 lists a teammate's sessions. The shared record is named apart from 3168's conversations ([D3](#d3)). None waits on another. #6614 names the same owner |
| A worker's question, from a workstream | FIX-3300 and FIX-3309 (FIX-3307 ER-4) | ER-4 covers `askUser`, the person's form, and is unchanged but for the name. A workstream that needs a worker's answer calls `askSession`; whether it does is FIX-3309's call, not a second way |
| The demo's quick ask | FIX-3299, FIX-3300 and FIX-3259 (#6556) | 3259's demo shows the chief of staff messaging researcher for facts. Whichever merges second moves it to a task, and to an `askSession` once 3300 lands |
| A task's holds | FIX-3301 and FIX-3300 | 3301 owns the list's kinds and the status; 3300 writes its holds through them |
| Open children | FIX-3301 and FIX-3302 | `keptOpenBy: "filed"` becomes a hold on open children. 3301 defines it and writes it where the mark is written today, so `main` is whole between the merges; 3302 only changes how the writer finds the children, by `parent` |
| The chain's limits | FIX-3302 and FIX-2947 | 2947 moves depth and the top task onto the row; 3302 keeps them and lands after |
| Two open bugs | FIX-3301 and FIX-2860, FIX-3111 | 3301's spec names each bug's end, and their repros become its tests. FIX-3111 may land first on the direct route; 3301 keeps its rule on release |
| The board view | FIX-3303 and FIX-3282 | 3282 moves the board view out of the coding kit; 3303 adds no second view |
| The key layout | FIX-3302 and FIX-3306 | 3306 indexes the layout 3302 writes: a flat key, open status and `parent`. Until 3306 pages, 3302 adds no whole-board list on the dispatch path |
| Stored-shape breaks | FIX-3301 and FIX-3302 | Each abandons stored tasks (BP-034). They ship in the same release, so a tester's boards are abandoned once (the spec set's `adhd` pass) |
| Glossary entries | FIX-3299, FIX-3300, FIX-3301, FIX-3303, FIX-3318 | 3299 coins *Tell* and retires the `sendMessage` tool name, `replyRequested` and a message's `wait`; `tell` is retired by no entry today. 3318 coins *Message board* and makes *Board* a generic word, always qualified in public names (owner). 3303 renames the bare-board public names `main` has and adds the sweep that holds the rule. 3300 widens *Ask* to the umbrella (a blocking question, to a person with `askUser` or to a worker's session with `askSession`; still never delivering work), and edits its `ask-symbol` sweep, which refuses `ask[A-Z]\w*`, to admit exactly `askUser` and `askSession` and their tool names while still refusing every other ask-built identifier. `consult` was weighed and rejected: `consultSessionHistory` already reads a conversation without waking it, and the owner found ask beside consult confusing. 3301 edits *Hold*; 3303 edits *Task tools* if the tool set changes. Each in the PR that changes the name |

### Verification pools

Two request pools prove ER-1 on a real model, kept apart.

- **FIX-3299's pool** is the development pool. Every child keeps its check green, so prompts are
  tuned against it: it proves no regression, never the goal.
- **The closure's pool** (FIX-3317 D1) is written last, by the closure's implementation, and no
  child runs it. It sits under `goals/`, readable by anyone, so it is held out only until leg a has
  run; prompt tuning after that needs a fresh pool. Transcripts, if they arrive, join this one.

## For the child specs

Seeds, not rules. Each binds one child.

- **FIX-3299** · Start from the chief of staff's prompt (lines 25 and 37) and Jake's transcripts.
  They did not arrive: build the check's requests from that prompt's own cases; the closure keeps
  its own sealed pool, which transcripts join if they come. The control is today's `main`. Count the 11 source files that read
  `replyRequested`. A message's `wait` goes; FIX-3300 reshapes `wait-for-reply.ts`'s blocking half.
- **FIX-3300** · Settle the filing field's name with the *Ask* entry's `ask-mark` sweep (settled: `askUser`); its
  `ask-symbol` sweep refuses `askAgent`, so the agent form is not a free `ask…` name (now `askSession`, admitted by name). `kind:
  "input"`'s no-task behaviour becomes `question`. Say whether the holds' two sources stay two.
  For the agent form: the message board's criterion (now FIX-3318's) on `WorkerSessionCriteria`, listed in
  `CRITERIA_STATE_KEYS` so `workerConversations` leaves it out of a person's list; the `into` check,
  which today's `{ session }` target (`messages/message-target.ts`) already makes on the session's
  own record (BP-031); the hold an ask to an agent writes (an `external` hold released by the
  answer's delivery, `due` for the limit); and which tools a turn on a tell keeps.
- **FIX-3301** · `holds` exists; this adds the status. Give `keptOpenBy: "steer"` a home. Say how
  the Inbox tells "waiting on you" from "waiting on a teammate" once the stored word is wider.
- **FIX-3302** · The plan's answer survives the ledger (`MAX_ANSWERS_AGAIN`); one board, one runner.
- **FIX-3303** · Extend `worker-roles` rather than declaring beside `roles`. Weigh past-tense
  names (`onTaskSettled`'s siblings) for the other two (settled: `onTaskReceived`, owner). Home the entries a worker flow wires today
  (`dispatch`, `checkWaitingTask`, `onTaskSteered`, `fileScheduledTask`). `onTaskSettled` still
  goes through the ending's record when `decideNotice` goes. Decide `reportProgress`,
  `listDelegates` and `tell` by name against ER-1 and ER-2.
- **FIX-3306** · Bound the reads with an index; no archive (decided in review, below).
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
  session id, not keyed dispatch, so the pair keeps one history ([D3](#d3)). The DM session was
  later replaced by a message board (the owner's review of #6619).
- **One way to key a teammate's other sessions (architect review, round 1).** The DM session,
  FIX-3168's extra conversations and FIX-3311's workgroup sessions all key on the worker-session
  criteria; the conversation list leaves the DM session out. FIX-3311's question is left to
  FIX-3311, no longer answered here. Folded into [D3](#d3), ER-2 and the seams. Since amended:
  workgroups are message boards (the owner's review of #6619).
- **An agent's question parks on the wait gate (Greptile P1 on #6618; the spec set, FIX-3300 D2).**
  `ctx.suspendForUser` makes a user stop, which the Inbox lists; a message's wait parks on the wait
  gate (reason `"wait"`), which it doesn't. Folded into [D3](#d3), ER-2, and the spec's *what stays*
  and *not done if*. A time limit binds an agent's question only: a person keeps today's rule.
- **`askUser` and `askSession` (owner, 2026-12-17).** D2's argument against a mode applied to one
  `ask` with a target. The owner: "I wonder if it should just be askUser and askSession". Folded
  into [D2](#d2), [D3](#d3), ER-1, ER-2, the glossary seam and the figures. *Ask* stays the
  umbrella word.
- **The entry points keep `main`'s names (the spec set, FIX-3303 D1).** `onMessageReceived` and
  `onTaskSettled` exist and are past tense; `work` is named in 49 files. Folded into ER-7. Since
  amended: `work` becomes `onTaskReceived` (the owner's review of #6619).
- **The closure keeps a sealed pool (the spec set, FIX-3317 D1).** The transcripts did not arrive;
  FIX-3299's pool is tuned against. Folded into the spec's *Input* row.
- **No archive, and FIX-3306 is deferrable (the spec set, FIX-3306 D1; Cursor's review).** Folded
  into the set table and the box.
- **The spec-set review (#6619, second look and Cursor).** FIX-3299 keeps the message log's reply
  fields and FIX-3300 owns the answer-to-gate link. FIX-3301 defines and writes the children hold;
  FIX-3302 finds the children by `parent`. A `"self"` step costs one turn, as a plan step does today.
  The no-taker refusal runs in the installation's roster pass, beside `roleProblems`, which sees one
  flow. `turn-wait.ts` goes. Two pools, under [verification pools](#verification-pools). FIX-3300
  stays one issue in two PRs. From Greptile's eleven: the filing field is `askUser`, which the
  `ask-mark` sweep allows; `approval` and `review` always suspend and a `confirm` on a task always
  holds; a task with unmet `deps` is `queued`; the plan's answer step stays in `planned`, parent or
  not; the builder always runs the settlement effects. Folded into the seams and the members' specs.
  The owner's review, next, supersedes `turn-wait.ts` going, the kinds and the plan's answer step.
- **The owner's review of #6619 (2026-12-17).** Five decisions, his words in each member's DECISIONS:
  a message board replaces the DM session ([D3](#d3), ER-1, ER-2, the workgroup and session
  seams); `turn-wait.ts` stays, slimmed, per request, over both tools ("Keep the ~30-line per-request
  `taken` guard"); `confirm` merges into `approval` with `onReject`, three kinds, batching in the
  schema; `work` becomes `onTaskReceived` ("the cheapest time to make the public API uniform", ER-7);
  a worker's own steps are tasks for `"self"`. He left FIX-3302's two runners to the engineer: one
  dispatcher, by FIX-3302 D2's measurements. Earlier the same day: one `askUser` call carries
  several questions.
- **Message board (owner, 2026-12-17).** The shared conversation is renamed a *message board*,
  beside the task board; *Board* becomes generic and always qualified. Not `MessageChannel` (the
  DOM's global) and not *thread* (guarded; a routine's `internal:<topic>` thread). Folded into
  [D3](#d3), ER-6, the glossary seam, FIX-3300 and FIX-3303.
- **Message boards, their own child (owner's question, 2026-12-17).** "So are we building
  MessageBoards? I didn't see a spec specific to that." Split out of FIX-3300 into FIX-3318, which
  blocks FIX-3300 and FIX-3311 and takes tell's landing. "We will also have cases where
  SessionMessageBoard and SessionTaskBoard are both set for a session": FIX-3318 D3. Its reuse
  pass made the board a window over the message log's rows, not a second store, and the sender
  the server's (BP-031). Folded into D1's count, D3, ER-1, ER-2, ER-6, the seams and the box.

## What the end-state POC showed

None built. The recipes page puts today's code beside the proposed code for each recipe.

## Analysis · 2026-12-17

**Verdict:** right approach, with changes, folded. `analysis` and `reuse-review` ran on the draft
in this session. `adhd` ran in the spec set (2026-12-17) on the division into issues: five frames,
one after another in one context, because isolated sub-agents were again unavailable. Watermark:
2026-12-15.

1. Reuse: none of the Adds is a second mechanism. `ask` extends `ctx.suspendForUser` and the holds;
   `waiting` reuses `holds`; `parent` and the tree read extend `filedByTask` and its filter; the
   board reuses `taskBoard`; the entry points extend `worker-roles`; the index extends FIX-2532's.
2. Prior art: LangGraph's `interrupt` is one pause with one resume, with or without a task (D3).
   A2A's `input-required` is one waiting state (ER-3). A2A's message answers are the opposite of
   D2; D2 says why. CrewAI's "ask question" became D3's ask to an agent, after the owner's direction.
3. Other shapes: the strongest was a subtraction, removing a message's reply instead of judging
   which messages carry work. **Folded into D2.** Second, a smaller division. **Folded into D1**:
   six children. **The `adhd` pass on the division:** the strongest alternative split is one
   stored-shape child (FIX-3301 and FIX-3302 together), so stored tasks are abandoned once, not
   twice. It would put the ask behind FIX-2947, which FIX-3302 waits on, so the division stands;
   what changed is a seam: the two ship in one release. The runner-up, FIX-3300 not blocked by
   FIX-3301, changes nothing: both start at once and FIX-3300 waits on FIX-3299 anyway.
4. New factors: FIX-3259's demo and FIX-3282's board view became seams. FIX-3168 weakens the
   "one long session" premise over time; single-session mode stays, so it doesn't move the
   approach.
5. Necessity: it should exist, leaner. D1's mind-change test is read when FIX-3299 merges.
6. Ergonomics: `onMessage` and `onTask` break the past-tense pattern; the stored `waiting` is wider
   than the Inbox's; `"self"` is a literal. Seeds for FIX-3301 and FIX-3303.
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
  can go to an agent, into the pair's DM session or a named topic session (since replaced by a
  message board). FIX-3300 owns it.
- **Merged (2026-12-17)** — the owner merged #6618.
- **Spec set (2026-12-17)** — an agent's question parks on the wait gate; the ask splits into
  `askUser` and `askSession` (owner); `main`'s entry names; a sealed closure pool; no archive. Listed under
  *Epic amendments* in the spec-set PR.
- **Owner's review of #6619 (2026-12-17)** — message boards, three kinds, `onTaskReceived`,
  `"self"`, a slimmed turn guard. Then message boards became their own child, FIX-3318.

**Open: none.**
