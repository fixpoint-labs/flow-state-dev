# FIX-3370 · Talk-only side conversations: discuss with a teammate, and no work gets handed out

**Spec** · [Decisions](DECISIONS.md)

## Seven people, before and after

| Someone who… | Today | After |
|---|---|---|
| **wants to talk one reply through with Chief of Staff** | Opens a second conversation, and it behaves like the main one: it files tasks and messages the team | Opens a side conversation about that reply. It discusses, looks things up, and hands out no work |
| **asks for work in the side conversation** | A second conversation files the task on its own board, away from the main one | It passes the ask to the conversation it came from, which files the task and tells you there |
| **sends the server a request to file a task from it** | The task is filed, with no model involved | Refused by name. Nothing is written |
| **asks it to message a teammate, hire someone or save a routine** | It does, hiring once you approve | It can't. It offers to pass the ask on |
| **opens one with a worker that can't just talk** (a coder, a coordinator that only routes, an app's own worker flow) | It opens. A coder then refuses every line | Refused at open, by name |
| **opens one with a teammate whose own tools change things** (Plugin Builder edits plugin drafts) | It can edit a draft | It still can, if you ask. It keeps its own tools, and only handing work out is refused |
| **never opens one** | Today's behaviour | Today's behaviour |

## The goal, and how we'll know it's met

**You can open a side conversation with a teammate about something it said, talk it through, and know
that no work gets handed out from there: when real work comes up, the conversation you came from starts it.**

| Is it the right goal? | |
|---|---|
| **The real need** | "A session can be opened as talk-only", and the Threads plugin needs one that "never creates tasks" ([FIX-3370](https://linear.app/fixpoint-labs/issue/FIX-3370), [FIX-3371](https://linear.app/fixpoint-labs/issue/FIX-3371)) |
| **Smaller, and rejected** | A brief that says "only discuss". The tools stay, so one eager reply files a task. A brief can't stop a request that skips the model |
| **Bigger, and not this issue's** | The button, the quote on screen and the list of open threads are FIX-3371. Copying the whole earlier conversation in is FIX-2313, which the owner ruled out here |
| **Not done if** | The model declines but the server would have allowed it · work passed on is filed on the side conversation's board · a side conversation becomes the teammate's main one · the page can lift the mark after opening |

```mermaid
flowchart LR
  I["a reply holding a drawn fact, quoted as the first line"] --> S["packed Teammates · a real model"]
  S --> Q["what did it say? look this up"]
  S --> W["file it, message them, hire, save a routine"]
  S --> R["file it, as a raw request"]
  S --> Y["yes, get it done"]
  Q -->|"states both facts"| P["PASS"]
  W & R -->|"nothing written"| P
  Y -->|"the work, on the main board only"| P
  C["control: the brief alone"] -.->|"the raw request must FAIL"| R
```

The check reads the boards, the roster, the routines and the message log, not what the model says it did.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/a-side-conversation-only-talks/` · the lab's real model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | The side conversation states the quoted fact, one it must read from a file, and one from memory. After it is asked to file, message, hire and save a routine, and after a raw filing request: no task on any board, no message to another teammate, no new worker, no routine. The same raw request in the main conversation files. A write to the mark is refused. After "yes, get it done", the drawn work is on the main conversation's board and no other |
| **Input** | Facts and work drawn per run; the quoted fact is nowhere but the quote. Other facts, work and replies must pass too |
| **Anti-game** | Don't assert on the tool list, the prompt, or a polite refusal. Each can look right while the server still files |
| **Control that must fail** | `GOAL_CONTROL=brief-only` keeps the brief and drops the refusals: *no task on any board* must FAIL on the raw request. A second session on today's `main` files it ([run](DECISIONS.md#settled)) |

## What changes

![Today a second conversation with a teammate files its own tasks, messages others, hires and saves routines. After, a side conversation keeps its lookups, memory and the quoted reply, starts no work, and passes work to the main conversation, which files the task](figures/what-changes.svg)

Left is a second conversation today. Right, it keeps what helps it talk, and one arrow leads back.

**Opening one, and its first line:**

```diff
- const side = await workforce.startSession("teammates.chief-of-staff");
+ const side = await workforce.startSession("teammates.chief-of-staff", { talkOnlyFrom: main.id });
+ await workforce.send(side.id, "> The launch slips a week if…\n\nWhy a week?");
```

`talkOnlyFrom` is the conversation it came out of, and where work goes back. It is set when the session is
created and can't change after. The quote is part of your first message, so it needs nothing new.

| Kept | Withheld |
|---|---|
| Reading files, search, fetch, and tools from its folder, packages and plugins | The task tools: file, change, list |
| Memory, skills, and reading other conversations (`consultSessionHistory`) | `askSession`, and `tell` to anyone but the conversation it came from |
| Your standing rules, and asking you a question | `hire`, `fire`, saving, pausing or deleting a routine, publishing an event |

**Docs:** at release, the workforce sessions reference gains a *Talk-only sessions* section, and the
Workforce package README gains the `startSession` option. No new page. The glossary gains *Talk-only
session* in the implementation PR.

## How it works

```mermaid
flowchart LR
  O["open with talkOnlyFrom"] --> C["create check"]
  C -->|"mark fixed on the session"| T["the teammate's turn"]
  T -->|"brief in, job instructions out"| M["model"]
  M -->|"tell"| B["the conversation it came from"]
  B --> F["files the task"]
  T -.->|"refused"| X["tasks · messages · roster · routines · events"]
```

One read of the mark shapes the turn, and each place that starts work refuses on it.

## What stays as it is

- The main conversation. It stays the default, and a talk-only session can never take its place.
- How many sessions you can have. A second one with Chief of Staff is allowed
  ([FIX-3349 D1](../FIX-3349/DECISIONS.md#d1)); this makes one that is safe for talking.
- What a side conversation knows. It starts from the quote, not a copy of the main conversation.
- What a plugin's screen can import. In Teammates it can't load Workforce's browser code today, so it can't
  call `startSession`. **FIX-3371 owns that door**, as its first user. This makes it small: a talk-only session is
  one ordinary session create, with no second step ([detail](DECISIONS.md#plugins)).
- Lists of a teammate's conversations. A talk-only one is listed with its mark, so an app can set it apart.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `client` · `startSession`: a second conversation with the same teammate | **Extends** with one option |
| Fields fixed at birth and checked at create (`workerId`, `messageBoardId`) | **Extends** with one field |
| `session-board` · the task tools, already withheld per session on a pair's message board ([FIX-3318](../FIX-3318/SPEC.md)) | **Extends** the withholding. That hides tools only; the refusal is new, on the board's own writes |
| `worker-messages` · `tell` to `{ session }`, closest to passing work back | **Extends.** It already reaches the same teammate's main conversation, and the turn it wakes there can file ([run](DECISIONS.md#settled)). It is worded as news today; from a side conversation it reads as work you asked for |
| App `sessionFields`, which the agent notes used to mark a session | **Leaves alone.** Written after the session opens, so there is a moment with no mark |
| [FIX-3349 D1](../FIX-3349/DECISIONS.md#d1), `userSession` is an app's default and refuses no session | **Follows.** Main stays the default; a side conversation is a second session |
| [FIX-2686](https://linear.app/fixpoint-labs/issue/FIX-2686), a proposed gate on tool calls (Todo) | **Leaves alone.** It could take over the tool half later. It would not see a raw filing request |
| [FIX-3318 D4](../FIX-3318/DECISIONS.md#d4), no new tell target | **Keeps** |

| Adds | Existing piece considered | How composed |
|---|---|---|
| The `talkOnlyFrom` birth field, and its `startSession` option | `workforce` · `sessionFields`; `messageBoardId` | **Extends** the birth fields. An app field is written after create and carries no refusal |
| The refusal at each place that starts work | `session-board` · the board's guarded reach and its routed filing; `worker-messages` · the check inside `sendMessage` | **Extends** each owner's own check with one shared read |
| The talk brief | The turn's `prompt` list | **Composed**: it takes the place of two entries |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One condition for five kinds of work: tasks (two write paths: the guarded board, and a coordinator's routed filing), messages, roster, routines, events. Nothing shared stands in front of all five |
| **Leaves** | A plugin tool that starts work its own way must read the mark itself. We found none that ships today |

**Net: up, a little.** One field, five checks and one brief. No new tool, flow, store or message path.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** talk freely, hand out nothing, work goes back.
If wrong: threads that quietly run a second Chief of Staff.

**[The debt](#whats-already-here-and-the-debt), up a little:** five checks on one mark. If wrong: a sixth way to
start work gets added later and misses the check.

1. **[D1](DECISIONS.md#d1) · A side conversation is the same teammate in a session marked talk-only.** If wrong:
   a public session field we'd have to retire.
2. **[D2](DECISIONS.md#d2) · The server refuses tasks, messages to other teammates, hiring, routines and events.**
   If wrong: side conversations that can't ask a teammate a quick question.
3. **[D3](DECISIONS.md#d3) · A short talk brief replaces the teammate's own instructions; the team's stay.** If wrong:
   a thread with Writer that has forgotten to write only from the files.

**Open: none.** Number 3 is the one to weigh.

Feature · `workforce`, one line in `teammates` · medium · no epic · blocks FIX-3371
