# FIX-3484 · Workstation task screen: a badge and a panel for the pull request

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **opens a task whose pull request has a failing check** | Sees *PR #7031 ↗*. Finding out takes a trip to GitHub | Sees *PR #7031 · Checks failing*. Pressing it opens the checks and reviews right there |
| **opens two tasks that worked on one pull request** | Sees a bare link in each, while that task waits on it | Sees the same facts in both |
| **comes back to a task they cancelled** | Finds no badge, only the branch's name | Finds the badge, still up to date, until GitHub says merged or closed |
| **reopens a closed pull request on GitHub** | Reads *closed* in the *Pull Requests* tab, for good | Opens the panel on the task, and it says *Open*. The tab still says closed ([D3](DECISIONS.md#d3)) |
| **looks while GitHub can't be read** | Has no facts here to look at | Sees the last ones, how old they are, and why the read failed |
| **has a pull request from before the upgrade, or a task with none** | Sees the link to GitHub, or no badge | The same |

## The goal, and how we'll know it's met

**From any task that worked on a pull request, you can see how that pull request stands on GitHub,
even after the task is cancelled.**

| Is it the right goal? | |
|---|---|
| **The real need** | Know where a piece of work stands, whoever is working on it ([FIX-3435](../../epics/FIX-3435/SPEC.md#the-goal)). This is the part the Teammates release waits for |
| **Smaller, and rejected** | "The badge shows open or merged." Each run's own copy could nearly do that, but it holds no checks or reviews, and two tasks could disagree |
| **Bigger, and not this issue's** | A list of pull requests with its own filter, reviews that start by themselves and taking work over (phase 2), and a wider pull request screen (FIX-2961) |
| **Not done if** | The badge is right only after someone presses *Refresh* · it's gone once the task is cancelled · two tasks show different facts · a failed read looks like a fresh one |

```mermaid
flowchart LR
  I["two tasks, two conversations, one pull request"] --> S["both task sheets in a real browser"]
  G["GitHub stand-in · checks, reviews, merge, close, reopen"] --> S
  S -->|"same words in both, before and after both are cancelled"| P["PASS · goal met"]
  C["control · the sheet before this change"] -.-> S
  S -.->|"under the control"| F["must FAIL · no badge on a cancelled task"]
```

The check compares what the page says with what the stand-in was set to.

| How we verify | |
|---|---|
| **Goal check** | `goals/workstation-lab/a-pull-request-outlives-its-tasks/` · no model, scripted coder · real browser, driven as `one-task-screen` is · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | The [epic's four checks](../../epics/FIX-3435/SPEC.md#phase-1-the-core), on screen. **a:** a check fails and a reviewer asks for changes; with nothing pressed, the badge says *Checks failing*, and the panel names the reviewer. **b:** the second task's sheet says the same. **c:** both tasks are stopped; the check then passes, and both badges move to *Changes requested* with nothing pressed. **d:** a merge shows *Merged*; a second pull request shows *Closed*, then *Open* once it's reopened and its panel opened. **e:** the stand-in refuses a read; the panel keeps the last facts with their age and the reason |
| **Input** | A title and a reviewer's name drawn at random for each run. Any other pair must pass too |
| **Anti-game** | Don't read the stored record in place of the page. Don't press *Refresh* before reading a or c |
| **Control that must fail** | The pages built from the source before this change, on *c: badge still there*. Second control: a badge that reads the run's own copy must fail *c: moved with nothing pressed* |

## What changes

![A task's sheet today and after. Today its place line links PR #7031 to GitHub with no state. After, the badge says Checks failing and is pressed open: title, state, GitHub checks, two reviews, when GitHub was read, and Refresh, above the same result and button. Below, what the badge says in each case](figures/sheet.svg)

Look at the place line. The badge says one thing about the pull request, and its panel opens right
under it. Everything else on the sheet stays where it was. Until this lands, the badge opens GitHub.

**What the badge says** is the number and one state. The first that's true wins
([D2](DECISIONS.md#d2)):

| | Badge | Pressing it |
|---|---|---|
| 1 | *PR #7031 · Merged*, or *Closed* | Opens the panel |
| 2 | *PR #7031 · Checks failing* | Opens the panel |
| 3 | *PR #7031 · Changes requested* | Opens the panel |
| 4 | *PR #7031 · Draft* | Opens the panel |
| 5 | *PR #7031 · Open* | Opens the panel |
| | *PR #7031*: nothing has been read from GitHub yet | Opens the panel, which reads it |
| | *PR #7031 ↗*: nothing keeps track of it, such as one recorded before the upgrade | Opens GitHub, as today |

**What the panel says.** Opening it reads GitHub again, and the facts we have stay up meanwhile:

| Part | Words |
|---|---|
| Title | The pull request's own, and it's the link to GitHub |
| State | *Open*, *Draft*, *Merged*, *Closed without merging* |
| GitHub checks | *Passed*, *Failing*, *Running*, *None reported*, *Couldn't be read*. Left out once it's merged or closed |
| Reviews | *maya asked for changes*, *leo approved*, *ana commented*, with *on an earlier commit* where it is. *No reviews yet*, *Couldn't be read* |
| Last line | *Read from GitHub 2 min ago*, or *GitHub hasn't been read yet*, beside *Refresh* |
| After a failed read | The reason, in a sentence, such as *This GitHub account can't see that pull request.* Then *This is from 2 h ago* |

**The badge and the button do different jobs.** The badge opens the facts here. *View PR #7031*, the
sheet's one button, still opens GitHub, where you merge.

```mermaid
flowchart LR
  T["task's run · the pull requests it recorded"] -->|"host, repository, number"| K["the item's key"]
  K --> V["live view of the item"] --> B["badge and panel · every task on it"]
  B -->|"opening the panel, or Refresh"| L["look"] --> H["GitHub"]
  E["a check, review, push or close"] --> L
  L -->|"saves what it read"| V
```

**Docs:** at release, the Workstation page's words on a finished task gain the badge and its panel.
No new page.

## What stays as it is

- The sheet's order, its one button, and what *Back* and Esc do.
- Merging, approving and commenting happen on GitHub. Nothing here does any of them.
- A task that keeps its work on your computer shows its branch, and no badge.
- A second task on a pull request shows the badge once its own run has recorded it.
- The *Pull Requests* tab, the badges on cards, and the tab's *Refresh* ([D3](DECISIONS.md#d3)).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The place line, `TaskPlace.tsx`, from [FIX-3461](../FIX-3461/DECISIONS.md#decided-not-asked) | **Extends.** That spec left the panel this spot |
| The task's pull requests, `pullRequestsOf` | **Leaves alone** for *View PR*. It lists only what a task waits on, so a cancelled task has none. The badges get a list of their own |
| The run's own record, `recordedPullRequests` | **Builds on**, for which pull requests a task has. No longer for how they stand |
| The item, its view and its look (FIX-3481, FIX-3483) | **Builds on** |
| `pullRequestKey` and `pullRequestRefFromUrl` in `core/harness` | **Builds on.** That entry is made for browsers too |
| `refreshPullRequests`, behind the tab's *Refresh* | **Leaves alone.** It reads every open one, and never a closed one |
| The line *Checked 3 min ago · every 5 min* | **Keeps**, for a waiting task, while no panel is open |
| [ER-4](../../epics/FIX-3458/DECISIONS.md): a pull request's status has one source | **Keeps** on the task screen. The tab follows in phase 2 ([D3](DECISIONS.md#d3)) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The panel, opened in place | `app-ui-slots` · `resultSections`, `sheets` | Those are for plugins. It opens the way an earlier round's report does on this sheet (`RoundLine`) |
| One function: the item's facts in, the badge's word out | `pullRequestLabel`, `STATES` in `PullRequestsList.tsx` | Composed: that label and those icons, with the word chosen first |

| The debt | |
|---|---|
| **Removes** | On the sheet: *Opened pull request #7031 into main. It has merged*, once the badge says so. Everywhere a task shows: the word *PR open*, now *Waiting on PR* |
| **Adds** | Two records of a pull request's state on one page: the item on the sheet, and the run's copy in the tab and on cards. Phase 2's list pays it ([FIX-3279](https://linear.app/fixpoint-labs/issue/FIX-3279)) |
| **Leaves** | Pull requests from before the upgrade stay links until a run records them again |

**Net: up, until phase 2.** The second record is the whole of it.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** seeing how it stands, and changing nothing.
If wrong: the release waits for a panel people skip on their way to GitHub.

**[The debt](#whats-already-here-and-the-debt), net up until phase 2.** If wrong: the tab and the sheet
disagree in front of someone, and they trust neither.

1. **[D1](DECISIONS.md#d1) · The panel opens under the badge, not in a rail or a sheet of its own.** If
   wrong: a long list of reviews pushes the result off the screen.
2. **[D2](DECISIONS.md#d2) · The badge says what needs you first, not only GitHub's open or closed.** If
   wrong: a word you didn't expect hides one you did.
3. **[D3](DECISIONS.md#d3) · The *Pull Requests* tab keeps its own copy until phase 2.** If wrong: a
   reopened pull request reads closed there, and people call that a bug.

**Open: none.** Number 3 is the one to weigh.

Feature · `workstation` · medium · epic [FIX-3435](../../epics/FIX-3435/SPEC.md), phase 1, piece 7 · built after FIX-3483
