# FIX-3536 · One orchestrator runs a work item, and can stop, restart or change hands without losing its place

**Spec** · [Decisions](DECISIONS.md) · [Proof](poc/one-session/README.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **starts an item** | Nobody can. An item only watches | Its orchestrator gets a task of its own. It plans, runs each milestone and judges it |
| **cancels that task halfway** | The old kit ended the work with it | The item stays open at its milestone, with nobody holding it |
| **starts it again a week later** | The old kit began from zero | It goes on from that milestone, with the rounds already used, in the same conversation |
| **takes an item over from somebody** | Not possible | Their orchestrator takes it from there. The other one's next write is refused |
| **is asked a question** | The work stops, and hears nothing until they answer | The question waits on the item. Nothing new starts, and the orchestrator still hears a merge ([D1](DECISIONS.md#d1)) |
| **talks to an orchestrator** | | Writes to it like to any teammate. It uses its tools, or says whom to ask |

Nothing in this issue has a screen, and no shipped type has milestones yet.
[FIX-3537](../FIX-3537/SPEC.md) and [FIX-3538](../FIX-3538/SPEC.md) bring the first two.

## The goal, and how we'll know it's met

**An item with milestones gets to a judged end, whoever runs it, however often that run stops, and never
with two runs writing to it.**

| Is it the right goal? | |
|---|---|
| **The real need** | Work that outlives the run doing it ([epic, the goal](../../epics/FIX-3435/SPEC.md#the-goal)) |
| **Smaller, and rejected** | Keep the Workstream Kit, and stop a cancel from ending the work. Its place would still sit in a session |
| **Bigger, and not this issue's** | What an issue or a pull request does at each milestone, workgroups, and plugins adding milestones |
| **Not done if** | A place or a count lives in the session · a cancelled run can still write · an item stops hearing after many events · the old kit is still in the repo |

```mermaid
flowchart LR
  S["a small test type · two milestones, scripted judges"] --> R["start, loop, ask, cancel, start again, take over"]
  E["25 events, and a server restart on the way"] --> R
  R -->|"the item says where it is at every step, and ends done"| P["PASS · goal met"]
  C["control · writes don't check the start number"] -.-> R
  R -.->|"under the control"| F["must FAIL · the cancelled run wrote"]
```

The check reads the item over HTTP, never the session.

| How we verify | |
|---|---|
| **Goal check** | `goals/work-items/an-item-outlives-its-orchestrator/` · Workstation's own host · scripted model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | **a:** starting twice makes one run. **b:** a judge that says *not yet* runs the milestone again, and the count is on the item. **c:** out of rounds, it asks, and the answer counts once. **d:** cancelled, then started again after a restart, it goes on at the same milestone and count. **e:** another person takes over mid-turn, the first run's write is refused and its task ends. Then the first person takes it back. **f:** the 25th event is still acted on. **g:** a typed message makes it use a tool. **h:** a task it files twice is there once, and a refused one says so on the item. **i:** the finished work judged *not yet* goes back to the plan |
| **Input** | Which round passes, which event closes it, and when the cancel lands, drawn at random for each run |
| **Anti-game** | No sleeping for an answer: every wait is for the item to say so. The model is called only in *g* |
| **Control that must fail** | `GOAL_CONTROL=no-start-number`, on *e: the first run changed nothing*. Second control: `GOAL_CONTROL=rounds-in-session`, on *d: the same count* |

## What changes

```mermaid
flowchart LR
  subgraph today["Today · the Workstream Kit"]
    S1["a session · status, milestone, rounds, question"] -->|"copies"| E1["an entry for others to read"]
  end
  subgraph after["After"]
    L["the item's small listening session · one door"] -->|"files, wakes or cancels a task"| O["the orchestrator's session · its conversation"]
    O -->|"every write names its start"| I["the item · status, milestone, rounds, question"]
  end
```

What moved is the left box's contents. The session keeps only the conversation.

**What a type's author writes**, whole, with every line this phase adds:

```diff
  defineWorkItemType({
    name: "report",
    goal: "Answer the question with sources",   // FIX-3535, with fields and parents
+   instructions: "Ask for sources before you judge.",
+   plan: { act: outline, judge: hasOutline },  // from defined to planned
+   milestones: {
+     drafted: { act: writeDraft, judge: isComplete, rounds: 2, afterRounds: "moveOn" },
+     checked: { act: askAnEditor, judge: editorSaysYes },
+   },
+   tools: [draftAgain],
    accept,                                     // an outcome, or now "not yet" with a reason
  })
```

`rounds` is how many times a milestone may run. `afterRounds` is `"ask"`, `"moveOn"`, or a block that
picks one of them or `"again"`. A judge answers *met*, *not yet* or *can't be met*, with a reason. When
`accept` says *not yet* with a reason, the item goes back to its plan, up to three times, and then you're asked.
[FIX-3537](../FIX-3537/SPEC.md) adds two more lines, `escalate` and `work`.

**How it runs:**

```mermaid
flowchart LR
  B["Start · an event · your message or edit<br/>a confirmed goal · a task's end"] --> D["the listening session"]
  D -->|"no open task, and the item is held"| N["file one"]
  D -->|"one is waiting"| W["wake it"]
  N --> T["one turn · accept, then act, then judge"]
  W --> T
  T -->|"saves as it goes"| I["the item"]
  T -->|"nothing to do yet"| H["the task waits, holding nothing open"]
  H -.-> D
```

Everything arrives through one door, and every turn starts by asking whether the item is already finished.

**Docs:** the *Work items* page from [FIX-3535](../FIX-3535/SPEC.md) covers milestones and judges.

## What stays as it is

- Milestones in order, an act and a judge as plain blocks, and a fresh look at the facts each turn.
- The task board. Orchestrators get a board of their own, which is one more use of it.
- GitHub carries reviews and checks to a coding task. The orchestrator forwards nothing.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `workstreams` · its flow: rounds, act and judge routers, verdicts, config checks | **Moves and reworks.** The loop stays. What it saved in the session it now writes to the item |
| `workstreams` · everything else it exports | **Deletes,** with the package ([what replaces each](DECISIONS.md#the-move)) |
| `task-board` · a dispatcher into another flow, `waitExternally`, `steer` | **Builds on.** Proven together in the [POC](poc/one-session/README.md) |
| The item's listening session from [FIX-3481](../FIX-3481/SPEC.md) | **Extends.** It looks, as today, then passes the news on |
| Workforce's `taskSettled` point | **Builds on.** A finished task that is for an item tells that item's listening session |
| `file-on-filers-task-board`, which files as you, for a schedule | **Extends.** An item files, messages and cancels a hired worker's task through it, and hears what came of it |
| `goals/workstream-kit/`, and the lab where a workgroup talks | The first is **replaced** by this goal. The second moves to a test type |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The `orchestrator` flow | The agent flow for hired workers | An orchestrator isn't hired, and runs config where that one runs a model |
| A board for orchestrators | A conversation's task board | That one refuses anybody who isn't on the roster |
| An ending that only adds a line | The coordinator's own setting for that | It covers a whole conversation. This is one task at a time, since the item decides what's next ([FIX-3537, D2](../FIX-3537/DECISIONS.md#d2)) |

| The debt | |
|---|---|
| **Removes** | `packages/workstreams`, its goal, its mechanism entry and its glossary word. About 1,000 lines move, and the copying goes |
| **Adds** | A second session for each item somebody runs, and one more hop for each event |
| **Leaves** | A question reaches the Inbox with [FIX-3539](../FIX-3539/SPEC.md). Until then it's only on the item |

**Net: up.** One flow, one board, questions and filing arrive. One package goes, and its loop moves rather than doubles.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** proven with a test type, before either
real one. If wrong: the loop needs changing once a pull request uses it.

**[The debt](#whats-already-here-and-the-debt), net up.** If wrong: the move costs more than a fresh flow would.

1. **[D1](DECISIONS.md#d1) · A question waits on the item, and the orchestrator keeps listening.** If wrong:
   you answer something that has just stopped mattering.
2. **[D2](DECISIONS.md#d2) · A long-running item goes through several tasks, about one for every 20 messages it's sent.**
   If wrong: finished orchestrator tasks pile up under a busy pull request.

**Open: none.** Number 2 is the one you'll see.

Feature · `work-items`, with small changes in `workforce`, and `workstreams` deleted · large · epic [FIX-3435](../../epics/FIX-3435/SPEC.md), phase 2, piece 3 · built after FIX-3535
