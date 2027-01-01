# FIX-3539 · See every piece of work, who has it, and what it needs from you

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **wonders how an issue is going** | Asks the chief of staff, or opens its tasks one by one | Opens *Work* and sees its milestone, who has it and what it waits on |
| **wants to start one** | Describes it in chat | Presses *New issue*, writes a goal and picks a coder. Chat works too |
| **is asked something by an orchestrator** | It isn't in the Inbox | It's in the Inbox beside everything else, with its answers as buttons |
| **comes back to work that somebody else has** | | Presses *Take over*. Or *Stop*, and it stays where it is for later |
| **has a busy repository connected** | | Other people's pull requests wait under *Observed*, out of the way |
| **opens their tasks** | One long list | Tasks for the same item sit together under its name ([D2](DECISIONS.md#d2)) |

## The goal, and how we'll know it's met

**You can start, follow, answer, stop and take over any piece of work from the screen, without asking a
worker where it stands.**

| Is it the right goal? | |
|---|---|
| **The real need** | The work outlives its tasks now, so it needs a place of its own to be seen |
| **Smaller, and rejected** | Only the list. You'd see that it's waiting, and have nowhere to answer |
| **Bigger, and not this issue's** | A board with columns, a roadmap, an item's workgroup messages, and notices that don't stop the work |
| **Not done if** | A screen keeps its own copy of a status · a button works that the server would refuse · an answer in the Inbox and one on the page can both count · a question is only on the page |

```mermaid
flowchart LR
  N["New issue, in a real browser"] --> L["the list and its page follow it by themselves"]
  L --> Q["its question is in the Inbox · answered there"]
  Q --> S["Stop · then Take over, as somebody else"]
  S -->|"the page says what the record says, at each step"| P["PASS · goal met"]
  C["control · the Inbox reads only hired workers"] -.-> Q
  C -.-> F["must FAIL · the question never shows"]
```

The browser only clicks and reads. What it reads is compared with the record over HTTP.

| How we verify | |
|---|---|
| **Goal check** | `goals/work-items/follow-and-steer-an-item/` · Workstation's own host and pages in Chromium · scripted model, coder and GitHub · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | **a:** an issue started from the form reaches *done* on the page with no reload. **b:** its question shows in the Inbox and on the page, and answering one clears the other. **c:** *Stop* leaves its milestone. *Take over* by another person shows their name. **d:** a stranger's pull request shows only under *Observed*. **e:** its tasks sit under its name, for the chief of staff and the coder alike |
| **Input** | Titles, the question and the milestone it's stopped at drawn at random for each run |
| **Anti-game** | No reload, and no action sent except by a click. Screenshots at 1280 and 390 wide, light and dark, in the PR |
| **Control that must fail** | `GOAL_CONTROL=inbox-workers-only`, on *b: the question shows in the Inbox* |

## What changes

![Workstation with the new Work tab. On the left, a list grouped by type: two issues and a pull request, each with its milestone, who has it, and a dot on the one that waits for you; Observed is folded at the bottom. On the right, the page of the issue that waits: its goal, its question with two answers, its criteria, its tasks and what it touches. Stop and Cancel sit at the top](figures/work.svg)

Look at the question: it's the first thing on the page under the goal, and it's the same one the Inbox shows.

**What's on an item's page, in this order:** its title, state and who has it · the goal · a question, if there
is one · a goal waiting for your yes · the milestones, with rounds used · criteria, each with its last verdict ·
tasks · links · history.

**What each button needs:**

| Button | Shown when |
|---|---|
| *Start* | Nobody has it, and nothing blocks it |
| *Stop* | You have it. The item stays where it is |
| *Take over* | Somebody else has it |
| *Cancel* | It's open. *Reopen* takes its place after that, where the type allows it |

**Docs:** at release, *Following your work* on the Workstation page, with one screenshot.

## What stays as it is

- A task's own screen, its badge and the pull request's panel under it.
- The Inbox's look, and how you answer there.
- The My Work plugin. It keeps its own list, and shows an item's question too ([D3](DECISIONS.md#d3)).
- The chief of staff. Everything here can also be asked for in chat.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `pages` and `sidebars`, Workstation's slots | **Builds on.** *Work* is one of each, like a plugin's |
| The `item` view and `lookAtWorkItem` from [FIX-3481](../FIX-3481/SPEC.md) | **Extends** with a list, and the buttons' actions |
| The Inbox view, which reads hired workers' questions | **Leaves.** The page joins it with the items' own questions ([D1](DECISIONS.md#d1)) |
| A teammate's *Pull Requests* tab, on copies its runs kept | **Extends.** It reads the shared records, as [FIX-3484](../FIX-3484/DECISIONS.md#d3) said phase 2 would |
| My Work, a plugin in review ([#6811](https://github.com/fixpoint-labs/flow-state-dev/pull/6811)) | **Leaves.** *Work* gives it what waits on you, through the two views it reads from any tab ([D3](DECISIONS.md#d3)) |
| The *Tasks* lists | **Extends** with a group for each item |
| [FIX-3279](https://linear.app/fixpoint-labs/issue/FIX-3279), the Workstreams tab | **Replaces.** It closes as covered by this |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The *Work* list and an item's page | The task's sheet | An item has many tasks. A sheet over one of them is the wrong way round |
| A view that lists items | The `item` view | That one reads a single item, by its key |

| The debt | |
|---|---|
| **Removes** | The state that each run saved for its own pull request, and the code that refreshed it |
| **Adds** | One more tab on the rail |
| **Leaves** | No search, and no order for done and observed ones. All open items that are for somebody load at once |

**Net: up.** Two screens arrive, and the second copy of a pull request's state goes.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** every kind of work in one plain list. If
wrong: a tab nobody opens, because chat was enough.

**[The debt](#whats-already-here-and-the-debt), net up.** If wrong: a rail with one tab too many.

1. **[D1](DECISIONS.md#d1) · An item's question is in the Inbox and on its page, and either one answers it.**
   If wrong: the same question in two places reads as two.
2. **[D2](DECISIONS.md#d2) · An orchestrator's own task never has a card.** If wrong: you look for the task you
   started, and find its item.
3. **[D3](DECISIONS.md#d3) · *Work* and the My Work plugin stay two screens, and an item's question shows in
   both.** If wrong: two tabs with close names, and you open the wrong one.

**Open: none.** The picture is the one to look at.

Feature · `workstation`, with views in `work-items` · large · epic [FIX-3435](../../epics/FIX-3435/SPEC.md), phase 2, the rest of piece 7 · built after FIX-3537 and FIX-3538
