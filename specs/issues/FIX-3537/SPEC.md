# FIX-3537 · Hand over an issue with a goal, and it's worked until its criteria are met

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **wants a change that takes several tasks** | Files a task, reads the result, files the next one | Writes a goal and picks a coder. The issue files its own tasks until the goal is met |
| **doesn't write any criteria** | | The orchestrator writes them, and asks about any that only they can settle |
| **gets work that falls short** | Notices, and says so | A fresh model compares it with the criteria. *Not yet*, with the reason, sends it back |
| **wrote a criterion that turns out impractical** | | It can change, but not only to make the job easier. They see the old one, the new one and why |
| **asks for a change that alters the goal** | | Sees both goals, and presses a button for the exact new text ([D1](DECISIONS.md#d1)) |
| **has a coding task fail on the way** | It stops there | The issue plans again. After three tries it asks |

Until [FIX-3539](../FIX-3539/SPEC.md), an issue is started by asking the chief of staff.

## The goal, and how we'll know it's met

**Give an issue a goal and a coder, and it ends either with every criterion met or with a question for you,
and never by making the criteria easier.**

| Is it the right goal? | |
|---|---|
| **The real need** | Hand over an outcome, and not a list of tasks |
| **Smaller, and rejected** | File tasks from a plan, and close once they've ended. Finished tasks aren't a met goal |
| **Bigger, and not this issue's** | Product and Feature, versions, hiring for one item, and workers who talk to each other |
| **Not done if** | It closes on a worker's word · one of the two easier criteria gets through · a model changes a goal · a turn where nothing changed calls the judge |

```mermaid
flowchart LR
  G["an issue · a goal, two criteria, a hired coder"] --> T["tasks, filed and worked"]
  T --> J["not yet, with a reason · then met"]
  J -->|"closed, and both criteria hold"| P["PASS · goal met"]
  X["an easier criterion · one obvious, one well argued"] --> K["the check on changes"]
  K -->|"refuses both"| P
  C["control · the check on changes is off"] -.-> K
  C -.-> F["must FAIL · the easier one counts"]
```

The judge and the check on changes run on a real model. The coder is scripted, so what it leaves out is known.

| How we verify | |
|---|---|
| **Goal check** | `goals/work-items/an-issue-closes-on-its-criteria/` · Workstation's own host · real model for the two checks · scripted coder and scripted GitHub · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | The [epic's sixth run](../../epics/FIX-3435/SPEC.md#the-goal): defined, planned, then in progress, in that order. The first try leaves one criterion out, and the *not yet* names that one. The coder's second try gets only that reason. A fixed test on the repository, and not the judge, says that both hold at the end. Then the epic's goal change: the item holds exactly the text shown, and the old goal stays after a no, after a model's attempt, after another person's yes, and when the goal had moved. Whichever of this and FIX-3538 lands second also runs it on an open pull request: one push under the old goal, then the rounds start again under the new one |
| **Input** | Three small changes to a sample repository, each with two criteria. One drawn at random for each run |
| **Anti-game** | The coder never sees the judge's prompt. Count the judge's calls: none on a turn where nothing changed |
| **Control that must fail** | `GOAL_CONTROL=accept-any-change`, on *the easier criterion is refused*. Second control: `GOAL_CONTROL=trust-the-coder`, on *the missing criterion is named* |

Each checked case runs five times, since a model can pass once by luck. All five must agree.

## What changes

```mermaid
flowchart LR
  A["You · a goal, and who codes"] --> B["Defined<br/>goal and criteria written"]
  B --> C["Planned<br/>a short plan is on it"]
  C --> D["In progress<br/>tasks filed, worked, ended"]
  D -->|"met"| E["Done<br/>with each criterion, and what changed"]
  D -->|"not yet, up to three times"| C
  D -->|"can't be met"| B
```

The two arrows going back are the point: work returns to the plan with a reason, and a criterion can be argued over.

**What the type is made of**, as the epic wrote it. The work-items kit installs it, so an app adds nothing:

```ts
defineWorkItemType({
  name: "issue",
  plan: { act: planIssue, judge: hasPlan },
  milestones: { built: { act: fileTasks, judge: nothingLeftOpen } },
  fields: { kind: z.enum(["bug", "enhancement", "addition"]), coder: z.string() },
  escalate: oneWayDoor,     // when you're told, or asked
  outcomes: ["done"],
  accept: criteriaMet,
});
```

**What costs a model call:**

| When | Calls |
|---|---|
| Writing criteria and a plan | One each |
| A flag for unclear criteria | One each time they're written |
| Judging the whole | One, only when nothing is open and something changed since the last answer |
| A changed criterion | One to check it, and one on whether to ask you |
| Comparing a goal with the one above | One each time either changes |

**Docs:** at release, *Handing over an issue* on the Workstation page, and the type on *Work items*.

## What stays as it is

- Coding tasks: how they run, where they land, and how you message one.
- Filing a task yourself. An issue is for work you'd otherwise have to follow up on.
- Who counts as hired. An issue files only to somebody on your roster.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The orchestrator from [FIX-3536](../FIX-3536/SPEC.md) | **Builds on.** Issue is settings and blocks for it |
| Filing a hired worker's task from an item, from FIX-3536 | **Builds on,** on the coder's lead's board ([D2](DECISIONS.md#d2)) |
| Criteria on a task, and the judge on one coding task | **Leaves.** Those ask whether one task did its brief. This asks whether the whole met the goal |
| `evaluator` | **Builds on,** for the unclear, the changed and the goal checks |
| `suspendForUser`'s yes and no | **Not used.** The question waits on the item ([FIX-3536, D1](../FIX-3536/DECISIONS.md#d1)) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The type `issue` | `work-item` | It fills that kit's own slot, as a pull request does |
| A `work` block on a type: what its finished work is | The type's facts | Facts are a badge's worth. A judge needs the diff |
| An `escalate` block on a type: whether you're told or asked | `afterRounds` | That one speaks only of a milestone that ran out of rounds |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | Four prompts that decide things, each with a set of cases to run when one changes |
| **Leaves** | A coding run on your machine can press your buttons as you ([FIX-3096](https://linear.app/fixpoint-labs/issue/FIX-3096)). *Tell* only shows on the item until phase 3 |

**Net: up.** One type and its four prompts.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a model closes the work, and you read the
result after. If wrong: an issue says done and isn't, and you open it again.

**[The debt](#whats-already-here-and-the-debt), net up.** If wrong: prompts that need retuning with each new model.

1. **[D1](DECISIONS.md#d1) · A new goal counts only when you press a button. Typing "yes" doesn't count.** If
   wrong: one press more than you'd like.
2. **[D2](DECISIONS.md#d2) · An issue's coding tasks sit with the coder's lead, usually the chief of staff.**
   If wrong: that conversation gets a line for each one that ends.

**Open: none.**

Feature · `work-items` · large · epic [FIX-3435](../../epics/FIX-3435/SPEC.md), phase 2, piece 4 · built after FIX-3536, beside FIX-3538
