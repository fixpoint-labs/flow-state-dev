# FIX-3483 · Every pull request a task records gets one work item, open until GitHub says merged or closed

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **cancels a task while its pull request is open** | The task's follow then hears only the close. A check that fails is heard by nobody | The pull request has an item with a follow of its own. It still hears every check, review and push |
| **runs a second task on the same pull request** | Each task's session keeps its own copy, and neither holds checks or reviews | Both tasks find one item |
| **closes a pull request, then reopens it** | The recorded copy stays closed | The same item opens again when someone opens its panel, and it's followed again |
| **records a pull request that's already merged** | Nothing follows it | It gets its item, closed as merged from the start |
| **wants to know what a review said** | We only know whether the latest commit has one | Sees what each reviewer last said, and whether it was about the latest commit |
| **upgrades with pull requests already open** | | Nothing changes until a run records or follows one again. Then its item is made |

Nobody sees this on a screen yet. [FIX-3484](../FIX-3484/SPEC.md) shows it.

## The goal, and how we'll know it's met

**A pull request that a task records has one item. The item says what GitHub says, and only GitHub's
merge or close ends it.**

| Is it the right goal? | |
|---|---|
| **The real need** | Know where a piece of work stands, whoever is working on it ([FIX-3435](../../epics/FIX-3435/SPEC.md#the-goal)) |
| **Smaller, and rejected** | Make the item, and read GitHub only when its panel opens. The badge would then be wrong until someone pressed it |
| **Bigger, and not this issue's** | Reviews that start by themselves, the reviewer plugin's work (FIX-3353), items for pull requests no task recorded, and a task's link to its item. All are phase 2 |
| **Not done if** | Cancelling a task quiets its item · a failed read closes an item · a merged one is ever followed again · following costs a model call · the task's own follow changes |

```mermaid
flowchart LR
  T["two tasks, two sessions, one pull request"] --> I["the item, read over HTTP"]
  G["scripted GitHub · checks, reviews, merge, close, reopen"] --> I
  I -->|"says what GitHub was set to, after both tasks are cancelled"| P["PASS · goal met"]
  C["control · the item's follow names the task"] -.-> I
  I -.->|"under the control"| F["must FAIL · the new check never arrives"]
```

The check changes the scripted GitHub, waits for a poll, and compares the two.

| How we verify | |
|---|---|
| **Goal check** | `goals/work-items/a-pull-request-closes-only-when-github-says/` · Workstation's own host, polling every minute · scripted coder and scripted GitHub · no model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | The [epic's four checks](../../epics/FIX-3435/SPEC.md#phase-1-the-core), at the level of the record. **a:** a recorded pull request has an item with its checks and reviews. **b:** a second task's session finds the same one. **c:** both tasks are cancelled, a check fails, and the item says so with nothing pressed. **d:** one merges and closes as merged. Another closes unmerged, reopens, and is open after one look. Then a new check reaches it with nothing pressed. **e:** one recorded already merged is closed from the start, with no follow |
| **Input** | Check names, titles and reviewers drawn at random for each run |
| **Anti-game** | Don't call `look` before reading a, b or c. Count the calls to the outside-text model: the item's events must add none |
| **Control that must fail** | `GOAL_CONTROL=follow-names-task`, on *c: the failed check arrived*. Second control: `GOAL_CONTROL=never-after-close`, on *d: the new check arrived* |

FIX-3484's check covers the same steps on the screen, in a real browser.

## What changes

![One pull request over its life. Today each task's follow hears only the close once you cancel. The item's own follow hears everything from the first record to the close, stops while the pull request is closed, and hears everything again after it's reopened and its panel opened, until the merge](figures/who-hears.svg)

Look at the third column. Cancelling both tasks quiets both of their follows, and the item's goes on.

**What the item keeps**, all read from GitHub and nowhere else:

| Fact | Value |
|---|---|
| `title`, `url`, `head` | As GitHub gives them. `head` is the latest commit |
| `state` | `open`, `draft`, `merged` or `closed` |
| `checks` | `green`, `running`, `red`, `none` when nothing is required and nothing has reported, or `unknown` when they can't be read whole. Null once it's merged or closed |
| `reviews` | One word for all of them, `said`, and each reviewer's own, `by` ([D1](DECISIONS.md#d1)) |

```ts
reviews: {
  said: "changes-requested" | "approved" | "commented" | "none" | "unknown",
  by: { login: string, said: "changes-requested" | "approved" | "commented", onHead: boolean }[],
}
```

**What an app adds.** The GitHub kit now needs the work items kit, so an app without it refuses to start
and says so:

```diff
  kits: [
    workforce({ … }),
+   workItems(),
    github({ provider, poll: true }),
```

**How it works:**

```mermaid
flowchart LR
  R["a run records a pull request, or follows it again"] -->|"after the task's own follow"| O["openWorkItem · make or find"]
  O --> L["look · read GitHub"]
  E["a review, check, push or close"] --> L
  P["the panel opens, or Refresh"] --> L
  L -->|"open, and not followed"| F["follow it, then read again"]
  L -->|"merged or closed"| S["stop following"]
  L --> A["save the facts · accept says merged, closed or not yet"]
  F -.->|"brings"| E
```

One step decides whether the item is followed, from what GitHub just said. So a reopened pull request
needs no code of its own.

**Docs:** at release, *Following a run's pull requests* in `reference/harness-runs.md` gains a paragraph
on the item. No new page.

## What stays as it is

- The task's own follow: what it hears, whom it trusts, and how it ends.
- What a run does when it can't follow a pull request. It says so in a note and carries on. A problem with
  the item is a note too, and never stops the task's follow.
- Tasks that deliver to a local branch. They get no item. Nor do pull requests outside github.com.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `followPullRequest`, called for each recorded pull request | **Extends.** It follows for the task as today, then opens the item, even for one already merged or closed, which it skips today |
| `subscriptions` · `subscribe`, `hearsClose` | **Builds on.** The item's follow is a subscription like any other |
| `checksOf`, `requiredChecks`, `everyPage`, kept by FIX-3482 | **Extends** in one place: no checks at all says `none`, where today it says `running` |
| `readPullRequest`, which says only whether the latest commit has a review | **Replaces** with a read of what each review said |
| The old Pull Request workstream's follow ([FIX-3315](../FIX-3315/DECISIONS.md#d1)) | **Replaces.** It named the task, so a cancel ended it |
| `work-item` from [FIX-3481](../FIX-3481/SPEC.md) | **Builds on.** This is its first type |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The type `pull-request` | `work-item` | It fills that kit's slot. `accept` is a comparison, with no model |
| Four effects for a follow marked `readsSource` | `subscriptions` · its mark `anySender` | **Renamed.** Today that mark only lets every sender through, and nothing sets it once FIX-3482 is in. The new name says what's true of the session: it reads GitHub itself. The four effects are new, each with a test: no model reads its events, a poll wakes it once, it isn't a routine ([D2](DECISIONS.md#d2)), and it doesn't count as somebody handling the event |

| The debt | |
|---|---|
| **Removes** | `readPullRequest`. The rest of the old workstream goes in FIX-3482 |
| **Adds** | One more follow per open pull request, on the poll its task's follow already uses. About six reads of GitHub per look |
| **Leaves** | A closed pull request isn't watched, so a reopen shows when someone opens the panel. The run's own copy of the state stays, for the *Pull Requests* tab |

**Net: up a little.** One type and four small effects of a mark that exists, under a clearer name. No new option.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the item copies GitHub and does nothing
about it. If wrong: phase 1 ships a record people expected to act.

**[The debt](#whats-already-here-and-the-debt), net up a little.** If wrong: we read GitHub for pull
requests nobody looks at.

1. **[D1](DECISIONS.md#d1) · *Approved* means a reviewer said so, not that GitHub would let it merge.** If
   wrong: someone reads *approved*, goes to merge, and GitHub refuses.
2. **[D2](DECISIONS.md#d2) · The item's follow isn't in your list of routines.** If wrong: something reads
   GitHub with your account, and that list doesn't say so.

**Open: none.** Number 2 is the one to weigh.

Feature · `github`, with small changes in `workforce` and `workstation` · medium · epic [FIX-3435](../../epics/FIX-3435/SPEC.md), phase 1, piece 6 · built after FIX-3481 and FIX-3482
