# FIX-3461 · Workstation task screen: the ask, the result and one button

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **opens a finished task whose work is a pull request** | Finds a row of changed files, then the steps. There's no result until the pull request merges, and the checks and screenshots never show | Reads what they asked, where it went, and the result with its checks, screenshots, files and commits. The steps are folded |
| **finishes a task on a branch** | Picks between *Done (keep branch)*, *Request changes* and *Merge locally* | Presses *Accept*. The task ends, and the branch stays as it is |
| **wants something changed** | Looks for *Request changes* on one task and *Send* on another | Types. The button now says *Ask for changes* |
| **filed work to a pull request that refuses it** | Gets the reason among the other delivery buttons | Reads why at the top. The button says *Try again*, and *Keep it on its branch* is beside it |
| **comes back to a run that died partway** | Finds *Try again* above a separate box that says its words are only kept | Presses *Try again*. Anything typed goes with it |
| **writes a plugin** | Can't add to a task | Adds one section under the result. It can't move or hide the ask, the result or the button |

**[Try the screen](poc/task-screen/)**: a clickable mockup with ten states, both themes, and a
plugin section you can break.

## The goal, and how we'll know it's met

**You open a finished task and, from one screen, see what you asked, what came back and where it
went, and finish it with one button, wherever the work went.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's: "You can't accept what you can't read" ([FIX-3458](../../epics/FIX-3458/SPEC.md)) |
| **Smaller, and rejected** | "The review screen has one button." A pull request is the default place, and that path has no review screen, so most tasks would stay as they are |
| **Bigger, and not this issue's** | GitHub's own checks and reviews on the screen. FIX-3435's panel, in the place this leaves |
| **Not done if** | Only a branch task shows the full result · a second way to finish is left on the sheet · typed words are dropped, or start two runs · a branch moves on *Accept* · a refused push offers *Accept* as if it had landed · a plugin that throws takes the ask, the result or the button with it |

```mermaid
flowchart LR
  I["one ask, filed to each place"] --> R["scripted coder · GitHub stand-in"]
  R --> S["the task screen in a real browser"]
  S -->|"same order and result · one button that does what it says"| P["PASS · goal met"]
  C["control · the screen before this change"] -.-> S
  S -.->|"under the control"| F["must FAIL · no result on the pull request task"]
```

The check reads the page, then the task and the repository after the button is pressed. The dashed path is the same run on the old screen.

| How we verify | |
|---|---|
| **Goal check** | `goals/workstation-lab/one-task-screen/` · no model, scripted coder · real browser · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | A new pull request, an existing one, a local branch and the current branch each show the ask, the place, then this run's own words, checks, screenshot and two files, with one button. After a reload, *Accept* has ended each branch task and every branch is where it was. *Ask for changes* gives exactly one more run, holding the typed words. A pull request whose branch moved says so, and no branch on the remote changed. A dead run's next run holds the typed words |
| **Input** | One ask that changes two files, runs one check and leaves a screenshot. The stand-in moves the pull request's branch for the refusal; the server is stopped mid-run for the dead run. A second ask with other files must pass too |
| **Anti-game** | Don't grade on a button's label alone, or on a rendered fixture. Both pass while the button does nothing |
| **Control that must fail** | The screen before this change, on *result shown on the pull request task*. Second control: a test plugin that throws, drawn without its error fence, must fail *button still there* |

## What changes

![Three task sheets: today for a pull request, today for a branch, and one order for every task after: ask, place, result, one plugin section, folded steps, one box and one button](figures/one-screen.svg)

Read the left column against the right. The pull request is the default place, and it's the one
missing the most today.

**The one button:**

| The task is… | Box empty | Something typed |
|---|---|---|
| queued, running, or waiting on work it filed | *Send*, off | *Send* |
| asking a question | *Answer*, off | *Answer* |
| finished, on a branch | *Accept* | *Ask for changes* |
| finished, pull request open | *View PR #N* ([D1](DECISIONS.md#d1)) | *Ask for changes* |
| finished, and the place refused it, or its branch moved | *Try again*, with *Keep it on its branch* beside it | *Ask for changes* |
| finished, waiting for your review, and its pull request takes no push from here | *Accept*: the task then waits for the merge | *Ask for changes* |
| finished, but someone else's pull request is open from its branch and can take a push | *Push to PR #N*, with *Keep it on its branch* beside it | *Ask for changes* |
| failed, cancelled or stopped partway | *Try again* | *Try again*, with the words |
| held until you let it start, such as a teammate's wider place | *Let it start* | no box; *Stop* is the no |
| done | none; *Ask ‹teammate› to follow up* | no box |

The first match from what the task waits on wins, so an open pull request never hides a question or a
refusal. *Stop* stays in the header until the task ends.

**What a plugin author writes**, the same way as today's other slots:

```diff
  contributes: () => ({
    [WORKSTATION_KIT.slots.panelTabs]: { decisions: { title: "Decisions", entry: uiEntry("tab.tsx") } },
+   [WORKSTATION_KIT.slots.resultSections]: { coverage: { title: "Coverage", entry: uiEntry("coverage.tsx") } },
  })
```

**Docs:** at release, update the Workstation plugins page (its slot table and a short *Result
sections* part) and the Workstation page's words on finishing a task. No new page. The contributor
page `workstation-from-a-checkout.md` changes with the code. The release issue publishes the shared
story.

## What stays as it is

- The sheet, its close behaviour and what *Back* does. FIX-3275 owns those.
- Where work goes. That's chosen when the task is filed, in #6993, which merges before this is built.
- The Inbox, and the review form other apps use, with their ways to land.
- Following a pull request: GitHub comments still reach the run, and merging still
  ends the task. The line saying whether anything checks the pull request stays, with *It's merged*.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The task sheet, `Popups.tsx` and `TaskReview.tsx` | **Extends** in place, with no second screen. What `lines.tsx`, `RunningChanges.tsx` and `WaitingCard.tsx` import from `TaskReview.tsx` moves to its own module |
| The live files and commits of a run (`runChangesViewRef`) | **Builds on**, for the result on every place |
| A run's checks, words and screenshots (`manager.ts`, `run-record.ts`) | **Extends.** All three exist when a run finishes, but only a waiting review shows them. The next turn clears the checks, and the screenshots are deleted |
| The task's ask, `goal`, on every board entry | **Builds on.** Nothing reads it on this screen today |
| The board's answers: accept, revise, steer, retry, release | **Builds on.** The button picks from these. No new answer |
| `app-ui-slots`, and the panel's error fence | **Extends** by one slot |
| [ER-2](../../epics/FIX-3458/DECISIONS.md): *Accept* on every finished task | **Amends**, for an open pull request ([D1](DECISIONS.md#d1)) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The slot `resultSections` | `app-ui-slots` · `panelTabs`, `sheets` | A panel tab sits beside the sheet and a sheet covers it. This is the same kind of slot in a new place |
| The finished run's words, checks and screenshots, kept with the task | The run record's `checks` and `waitOutput`; the board view's `detail` | Extended: a copy per task. The record is shared with follow-ups, and its next turn clears it, so its latest values can't be a task's result |
| Deleting the screenshots when the task ends | `discardScreenshots` | It takes one task's images and runs only inside a review. A merge skips that, and *Stop* starts no run, so the same delete needs a second caller |
| One function: task and typed words in, button out | `reviewChoices`, `waitsFor`, `isStuck` (all in #6993) | Extends `reviewChoices`, so there is one place that decides, not a second beside it |

| The debt | |
|---|---|
| **Removes** | From Workstation: *Done (keep branch)*, the delivery buttons, *Close task now*, *Merge locally*, and the separate steer, question and review footers |
| **Adds** | Screenshots kept while a pull request is open: the latest run's only, within today's limit of 12 screens, before and after. A second caller of the delete. Both permanent by design |
| **Leaves** | A refused pull request can be retried or kept on its branch, but not sent to a different pull request from here. File it again for that |

**Net: flat.** Three footers become one. One slot, and evidence kept with the task, are added.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the same screen for every place.
If wrong: we build for the default path when branches were the need.

**[The debt](#whats-already-here-and-the-debt), net flat.** If wrong: screenshots pile up for tasks nobody
cleans after.

1. **[D1](DECISIONS.md#d1) · While a pull request is open, the button opens it. It doesn't say
   *Accept*.** This changes ER-2. If wrong: a finished task that never offers *Accept* feels unfinished.
2. **[D2](DECISIONS.md#d2) · *Accept* never merges a local branch.** If wrong: people merge by hand
   what a button did before.
3. **[D3](DECISIONS.md#d3) · A pull request task shows the same result as any other.** If wrong: we
   keep screenshots nobody opens.

**Open: none.** Number 1 is the one to weigh.

Feature · `workstation` + `harness-manager` · medium · epic FIX-3458 · built after #6993 merges
