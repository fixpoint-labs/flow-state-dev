# FIX-3535 · A work item can be agreed, planned, held and linked, not only watched

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **thinks of work before anyone starts it** | There's nowhere to put it but a task | Adds an item. It's *proposed* until its goal is agreed, then *defined*, *planned* and *in progress* |
| **says "cancel the login issue" to the chief of staff** | Nothing can cancel an item | It's cancelled, because their own message asked for that item. The chief of staff can't do it unasked ([D1](DECISIONS.md#d1)) |
| **has a piece of work that waits on another** | Nothing records it | Links the two. Each one shows what it waits on and what waits on it |
| **takes over from somebody else** | Two runs could both write | The first run's next write is refused, and it stops |
| **reads a task a month later** | Its item is found by guessing from the pull request | The task says which item it was for, and which ones it opened |
| **upgrades with pull request items already saved** | | They read as before, with nothing rewritten |

Nobody sees this on a screen yet. [FIX-3539](../FIX-3539/SPEC.md) shows it, and
[FIX-3536](../FIX-3536/SPEC.md) is the first thing that holds an item.

## The goal, and how we'll know it's met

**One record says what a piece of work is for, how far it is, who has it and what it waits on, and no
writer can break the rules about who may change which part.**

| Is it the right goal? | |
|---|---|
| **The real need** | Everything in phase 2 reads and writes this record: the orchestrator, Issue, reviews and the screens |
| **Smaller, and rejected** | Only the fields a pull request's review needs. Issue would then reshape a record people already have saved |
| **Bigger, and not this issue's** | Running the work (FIX-3536), checking changed criteria and confirming a goal (FIX-3537), versions, and items only you can see |
| **Not done if** | A rule lives in a screen or a prompt and not in the write · a phase 1 item has to be rewritten · a model can close an item, change a goal, or cancel one on its own |

```mermaid
flowchart LR
  P["a store saved by phase 1's code"] --> W["the app, on the new code"]
  A["a person over HTTP · a scripted chief of staff · two holders"] --> W
  W -->|"every allowed write lands, every other is refused by name"| G["PASS · goal met"]
  C["control · the limit isn't checked in the write"] -.-> W
  W -.->|"under the control"| F["must FAIL · an item appears where it may not"]
```

The check makes the same writes as a person, as a model, and as a run that has been replaced.

| How we verify | |
|---|---|
| **Goal check** | `goals/work-items/the-write-keeps-the-rules/` · Workstation's own host · scripted model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | **a:** a pull request item saved by phase 1's code reads the same, then takes a goal and a link. **b:** a tool call outside its limit changes nothing and says whom to ask. **c:** a loop of parents is refused. **d:** two links added at once both stay. **e:** after a takeover, a write with the old number changes nothing. **f:** "cancel it" works when you typed it, and not on a turn an event started, nor when you typed something else and a pull request's text asked for it. Nor on an item that a model renamed to the title you typed, or when two open items fit |
| **Input** | Names, goals and the order of the two racing writes drawn at random for each run |
| **Anti-game** | Read each result back over HTTP. A refusal that only the tool's answer shows doesn't count |
| **Control that must fail** | `GOAL_CONTROL=no-limit`, on *b: nothing was added*. Second control: `GOAL_CONTROL=no-start-number`, on *e: the old run changed nothing*. Third control: `GOAL_CONTROL=any-title`, on *f: the renamed item wasn't cancelled* |

## What changes

```mermaid
flowchart LR
  subgraph today["Today · a pull request's copy"]
    T["facts · outcome · who it's for"]
  end
  subgraph after["After · the work itself"]
    direction TB
    W1["what it's for · title, goal, criteria, priority, the type's own fields"]
    W2["how far it is · status, plan, milestone, rounds, progress note, question"]
    W3["who has it · holder, and a number that goes up at each start"]
    W4["what it touches · parent, blocked by, relates"]
    W5["facts · outcome · who it's for, as today"]
  end
  today --> after
```

The bottom line is what's saved now. Everything above it starts empty, so an old item is already valid.

**Who may write what.** Each line is checked inside the write, against the record as it is then:

| Part | Who |
|---|---|
| Status, plan, milestone, rounds, progress note, question | The holder, with its number. A person's start takes an item through the steps it's missing |
| Agreeing to an item, which makes it *defined* | A person, the chief of staff, or the orchestrator of the item above for one that's easy to undo |
| A change you asked for, in your words | A person. The chief of staff on a turn your own message started |
| Title, links, priority, a type's fields | Anyone in the org. An orchestrator only within its limit |
| Goal | The person the item is for. Anyone else in the org, and any model, can only propose one, which sits beside it until that person confirms |
| Criteria | The person the item is for, or the holder through FIX-3537's check |
| Outcome | The type's own check. A person too, unless that check reads a fact, like merged |
| Cancelled | A person. An orchestrator can withdraw an item it proposed, until somebody starts it |

**What an app's author writes.** The new lines are optional. `facts` and `look` become optional too, for work
with no outside source. A type from phase 1 is still a type:

```diff
  defineWorkItemType({
    name: "report",
    description: "A written answer to one question.",
+   goal: "Answer the question with sources",
+   fields: { audience: z.enum(["team", "customer"]) },
+   parents: ["issue"],
    outcomes: ["done"],
    accept,
  })
```

**The tools** are four, for every type: read, add, change and link items. An app hands them out with a
limit that code sets and a model never sees.

**Docs:** at release, a *Work items* page under Build takes the place of *Workstreams*.

## What stays as it is

- The look, the follow and the close of a pull request's item.
- Tasks. A task gets a link to its item, in the details it already carries.
- An item's storage: org-wide, private to the package, read through the flow.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `work-item` · its record, `saveLook`, `updateStateWith` | **Extends.** Same place, same kind of write, more fields, each empty by default |
| `resource-edges`, with the fix in FIX-3534 | **Builds on.** Links are edges. A child stores its parent, and a blocked item stores what blocks it |
| A collection's index, which holds several values per record | **Builds on.** "What links here" is an index over an item's links |
| `isUserTurn`, the server's mark for a turn your message started | **Builds on** ([D1](DECISIONS.md#d1)) |
| The task board's `patchMetadata` | **Builds on.** It writes a task's link to its item |
| MCP on a flow, and each action's `mcp: { enabled: false }` | **Builds on.** A remote worker gets the same writes, and the ones only a person may do are left out |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Write functions for the table above | Flow actions alone | A run would hand each step to another session and wait for it ([epic D4](../../epics/FIX-3435/DECISIONS.md#d4)) |
| A check that your message asks for this, on this item | The trusted reviewers tool's own check | The same checks: the server's mark, your message names it, and a small model says you asked and didn't paste it. There's no approval in the Inbox ([D1](DECISIONS.md#d1)) |
| Four item tools | The task tools | A task is work given to somebody. These take a limit, and never file one |

| The debt | |
|---|---|
| **Removes** | The glossary's *Workstream*, once FIX-3536 deletes the code |
| **Adds** | One wide record. Its parts are separate writes, so they don't grow into each other |
| **Leaves** | An item only you can see waits for a type that needs one. Somebody else's edit reaches the holder on its next turn, not at once |

**Net: up.** More fields on one record, and no second one.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the whole record at once, before
anything uses all of it. If wrong: a field nobody needed is saved on every item.

**[The debt](#whats-already-here-and-the-debt), net up.** If wrong: one record that everything depends on
gets hard to change.

1. **[D1](DECISIONS.md#d1) · The chief of staff can cancel, reopen or start an item when your own message
   asks for it.** If wrong: a misread message cancels something, and you reopen it.

**Open: none.**

Feature · `work-items`, with small changes in `github` and `workstation` · large · epic [FIX-3435](../../epics/FIX-3435/SPEC.md), phase 2, the rest of piece 2 · built after FIX-3534
