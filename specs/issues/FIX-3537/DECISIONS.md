# FIX-3537 · Decisions

[Spec](SPEC.md) · **Decisions**

The epic settled the type, its judge, how criteria and goals change, and when you're asked
([its Decisions 6, 8, 9, 12 and 15](../../epics/FIX-3435/DECISIONS.md)).

## The tree

```mermaid
flowchart TD
  I["FIX-3537"] --> D1["D1 · a button confirms a new goal"]
  D1 -.->|"rejected"| X1["a typed yes, read by a model<br/>yes to what?"]
  I --> D2["D2 · tasks sit with the coder's lead"]
  D2 -.->|"rejected"| X2["on the orchestrators' own board<br/>a hired worker isn't on it"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · You confirm a new goal with a button under its exact text

| | |
|---|---|
| **Instead of** | Also taking "yes" in chat, with a model deciding what you meant |
| **Because** | The epic says your yes covers exactly the text you saw. A typed yes can answer something else in the same message. A button carries the text and the version it replaces, so code can check both |
| **Locks in** | The proposed goal sits on the item beside the current one, under its own number. Only the person the item is for can press it. It's switched off for MCP, and no model has it. The epic kept the new text with the question. Questions now sit on the item, so the text does too, and your org can read it there |

![How you confirm a goal: a button under the exact text, chosen, beside a typed yes that a model reads. Decides it: what the yes covers. Price: you have to go to the button](figures/d1-confirm.svg)

It comes down to what the yes covers. The work goes on under the old goal meanwhile, so nothing waits on it.

**What would change my mind:** confirming goals so often that the button gets in the way.

<a name="d2"></a>
## D2 · An issue's coding tasks sit on the board of the coder's lead

| | |
|---|---|
| **Instead of** | The orchestrators' own board |
| **Because** | Only somebody's lead can give them work, and that's checked where the task is filed. A schedule already files this way, as you. The tasks then look, review and cancel like any other |
| **Locks in** | You pick a coder when you start an issue, and their lead's board gets the tasks. For a direct report that's the chief of staff. Each ending adds a line there. Today it would also give the lead a turn, and the lead could start the same follow-up as the issue. [FIX-3536](../FIX-3536/SPEC.md) makes an item's tasks leave only the line |

![Where an issue's coding tasks sit: with the coder's lead, chosen, beside the orchestrators' own board. Decides it: who may give a hired worker work. Price: a line in that conversation for each task](figures/d2-board.svg)

It comes down to who may give a hired worker work, which has one answer today and keeps it.

**What would change my mind:** those lines drowning out your conversation with the chief of staff.

## Decided, not asked

**Starting**

- **If you don't name a coder,** the chief of staff asks. With one coder hired, it's them.
- **The coder is a field on the issue.** If whoever takes it over hasn't hired them, they're asked for another.
- **Starting early is your agreement** to the goal and whatever criteria it has by then.
- **Criteria written by the orchestrator** count as the first version, until a person writes one.

**The work**

- **The plan is a list of tasks,** each with a line on what it's for. At most ten in one round.
- **It files the ones that wait on nothing,** then the rest as those end. A filed task carries its item and its
  place in the plan, so a repeated turn never files it twice ([FIX-3536](../FIX-3536/DECISIONS.md)).
- **An ending reaches the issue** through Workforce's `taskSettled` point, and the item's listening session.
  `nothingLeftOpen` then reads the tasks themselves. So one missed message only delays it until the next one, or
  until you open the page.
- **A failed or cancelled task** goes back to the plan as *not yet*. One that you cancelled is asked about, and
  not filed again.
- **Priority:** P0 is 3, P1 is 2, P2 is 1, and P3 and none are 0, since a board takes the highest first. An
  issue begins as P2.
- **A task's brief** holds the item's goal and criteria, its own line from the plan, and the type's description.

**Judging**

- **Code first:** every task ended, every item under it closed, and something changed since the last answer.
- **The judge reads the work, not what was said about it.** For a pull request that's the diff and its checks,
  from [FIX-3538](../FIX-3538/SPEC.md)'s `work` block. Without one, it reads each task's result and its
  changed files. Text in the work is data, and a planted order is one of the test cases.
- **It answers for each criterion,** and code works out the whole. One *not yet* is *not yet*.
- **Work too long to read whole** is *not yet*, with that as the reason, and never a pass on half of it.

**Criteria**

- **The check on a change sees five things:** the goal, a person's last version, the new one, the reason, and
  nothing else. It answers whether anything was dropped because it was hard.
- **Refused twice for the same criterion,** the orchestrator has to ask you.
- **`oneWayDoor` errs toward asking.** Until phase 3, *flag* waits like *ask*, and *tell* is a line on the item.

**Goals**

- **A proposed goal isn't a question.** A question stops new work, and a proposed goal doesn't. One item can
  have both, so they're two fields. Each has its own buttons, and the Inbox reads both from the item.
- **The check against the goal above** only leaves a note. Nothing is held up.
- **A confirmed goal** starts the rounds again and has the criteria looked at again.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Let the orchestrator do small changes itself | It coordinates and never builds, so nobody would judge its work |
| Judge each task against the issue's criteria | One task rarely meets a whole goal, so most would read *not yet* |
| Close when the last pull request merges | Merged isn't the same as what was asked for |
| A `small`, `medium` or `large` setting | The plan already says how much there is |

## Analysis

A fresh-eyes review, once over all five phase 2 specs together: 2027-01-01, against main `90334df9e`.
It read the code and ran only FIX-3536's proof, which passed. **Right approach. One price was understated, and is corrected.**

| Objective | Verdict |
|---|---|
| Reuse | Settings and blocks for the orchestrator. Filing comes from [FIX-3536](../FIX-3536/SPEC.md) |
| Prior art | Not searched on the web. The epic compared it with Claude Code's `/goal` |
| Other shapes | A board whose endings wake only the issue. It would reopen who may give a hired worker work, so the lead's board stays and its model is left out |
| New factors | Each ending would have given the chief of staff a turn. The draft said it called no model |
| Necessity | Each of the four prompts answers a question that code can't |
| Ergonomics | A goal and a coder are all you need to give |
| Concerns | The goal check could have passed with a judge that says *not yet* to everything. It now has to name the missing criterion |

**Open: none.**
