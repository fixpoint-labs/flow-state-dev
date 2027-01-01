# FIX-3484 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, and what each choice locks in. The epic already decided that
the item is found from the pull request ([decision 7](../../epics/FIX-3435/DECISIONS.md#d7)), and that
opening the panel reads GitHub ([phase 1](../../epics/FIX-3435/SPEC.md#phase-1-the-core)).

## The tree

```mermaid
flowchart TD
  I["FIX-3484"] --> D1["D1 · the panel opens under the badge"]
  D1 -.->|"rejected"| X1["a rail in the sheet<br/>narrows the result"]
  D1 -.->|"rejected"| X2["a sheet of its own<br/>covers the result"]
  I --> D2["D2 · the badge says what needs you first"]
  D2 -.->|"rejected"| X3["only open, draft, merged, closed<br/>a failing check still says Open"]
  I --> D3["D3 · the tab keeps its own copy until phase 2"]
  D3 -.->|"rejected"| X4["move the tab now<br/>it needs phase 2's list"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The panel opens in place, right under its badge

| | |
|---|---|
| **Instead of** | A rail down the side of the task's sheet, where you first pictured pull requests. Or a sheet of its own over the task's |
| **Because** | The sheet has no rail now. [FIX-3461](../FIX-3461/SPEC.md) made it one column, at most 768 pixels wide, and the changed files and screenshots need that width. A second sheet would cover the result you're judging. This sheet already opens an earlier round's report in place |
| **Locks in** | Short facts only. Who holds the work, and starting a review, come in phase 2 and have to fit here or go to the wider screen (FIX-2961) |

![Where the pull request's panel opens: under the badge, chosen, beside a rail in the sheet and a sheet of its own. Decides it: what happens to the result. Price: the result moves down while the panel is open](figures/d1-place.svg)

It comes down to the result: a rail squeezes it, and another sheet hides it.

**What would change my mind:** a panel that regularly fills more than half the sheet.

<a name="d2"></a>
## D2 · The badge says the number and the one state that needs you first

| | |
|---|---|
| **Instead of** | GitHub's own four states: open, draft, merged and closed |
| **Because** | *Open* is true of nearly every pull request you'd look at, so it tells you nothing. A failing check, or a reviewer asking for changes, is why you'd open it. A failing check comes first, because it's a fact and not an opinion |
| **Locks in** | One word can hide another. A draft with a failing check says *Checks failing*, and the panel says both. People learn this order, so changing it later confuses them |

![What the badge says: the state that needs you first, chosen, beside only GitHub's four states. Decides it: what you learn without pressing. Price: one word can hide another](figures/d2-word.svg)

It comes down to what you learn without pressing: *Open* says the same over a red check and a green one.

**What would change my mind:** people reading *Checks failing* on a draft as a problem to fix now.

<a name="d3"></a>
## D3 · Until phase 2, only the task's sheet reads the shared record

| | |
|---|---|
| **Instead of** | Moving the *Pull Requests* tab, the cards and the finished line in the conversation to it now |
| **Because** | The tab sorts and counts every pull request a teammate's tasks ever recorded, so it needs the state of all of them at once. That's the list, which the epic puts in phase 2. Pull requests from before the upgrade aren't in the shared record at all, so the tab would need its own copy anyway |
| **Locks in** | Two places can disagree. After a merge, the sheet can be right a few minutes before the tab. A reopened pull request reads *closed* in the tab until phase 2 |

![Which screens read the shared record in phase 1: the task's sheet only, chosen, beside the tab and cards too. Decides it: what the tab needs. Price: the tab can say something older than the sheet](figures/d3-tab.svg)

It comes down to what the tab needs: every pull request's state at once, which is the list itself.

**What would change my mind:** the two disagreeing during the release's ten asks.

## Decided, not asked

- **A task's badges are the pull requests its run recorded**, the ones it still waits on first, then
  the open ones. A follow-up runs in the same session as the task before it, so it shows the same ones. Trying a
  task again drops its link to the earlier run, so the builder checks that its badges stay. They're listed by
  a function of their own, since *View PR* uses today's.
- **Several badges sit in one wrapping row.** One panel is open at a time, under the row, headed with
  its number. Nothing remembers which was open.
- **The key comes from the pull request's link**, by the function that made the record's own key. A
  pull request that isn't on github.com stays plain text, with no panel, as today.
- **A request for changes counts until that reviewer takes it back**, on an older commit too. GitHub
  goes on blocking the merge until then, and the badge shouldn't disagree with GitHub.
- **Running checks aren't on the badge.** They finish by themselves, so there's nothing to do about them,
  and the badge would change with every push. The panel says it.
- **The panel's row is called *GitHub checks*.** The result under it has checks too, the ones the
  coder ran, and those can pass while GitHub's fail.
- ***Approved* isn't on the badge.** Whether it may merge is GitHub's call, and it can need more than
  one approval.
- **Until the item answers, the badge is today's link.** If it never answers, it stays that link.
- **Opening the panel always looks**, a merged one too. *Refresh* does the same. Neither sends a second
  look while one is running, and a look already running in another tab isn't a failure.
- **A failed read never clears a fact.** No access to the repository is a failed read, with its reason.
  The panel shows the reason *your* read just gave. Before you've read, it shows the one saved with the
  item, which [FIX-3481](../FIX-3481/DECISIONS.md) keeps only from its owner's reads.
- **Anyone who can open the task can press *Refresh*.** That's the person it belongs to, and it reads
  with their GitHub account.
- ***PR open* becomes *Waiting on PR***, on the sheet and on cards. It's what the task is doing. The
  badge says how the pull request is, so the two can't contradict each other.
- **The sheet shows one age at a time.** The *Checked 3 min ago* line hides while a panel is open.
- **The title and reviewers' names are other people's text.** They're drawn as plain text, and the
  link must be a github.com address, as today.
- **The badge is a button that says it's folded or open**, named *Pull request #7031, checks failing*.
  Focus stays on it, and a screen reader hears when a read lands or fails. Every state has an icon and
  a word, never only a colour. On a phone the rows stack, and *Refresh* is as tall as the sheet's other buttons.
- **"Work item" isn't a word on this screen.** People see a pull request.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Fill the plugin slot `resultSections` with it | It would sit under the result, away from its badge. FIX-3461 keeps that slot for plugins |
| The badge opens GitHub, and a second control opens the panel | Two controls for one pull request, and *View PR* already opens GitHub |
| Name each check in the panel | The record holds one word for all of them. GitHub has the logs you'd want next |
| When the panel finds a merge, run the tab's *Refresh* too | It reads every open pull request you have, to fix one row that corrects itself soon |

## Analysis

A fresh-eyes review, once over all four phase 1 specs together: 2026-12-30, against main `359ee79d0a`.
It read the code and ran nothing. **Sound.**

| Objective | Verdict |
|---|---|
| Reuse | The sheet, its badge and *Refresh* are extended. A saved item reaches an open screen live already |
| Prior art | Not searched on the web. The comparison is with what this repository already has, and with GitHub's own words for checks and reviews |
| Other shapes | The rail, and a sheet of its own, were weighed (D1) |
| New factors | FIX-3461's button uses the same list of pull requests as the badge, so the badge gets a list of its own |
| Necessity | Without it, nobody sees anything phase 1 makes |
| Ergonomics | One press for the detail, and one word before it |
| Concerns | D3: the tab and the sheet can disagree until phase 2 |

## How it got here

- **Draft.** FIX-3461 is already built, and left the panel its place. Reading the code added three
  things: a cancelled task has no badge today, *PR open* would have contradicted a merged badge, and
  *running* could also mean that no check reported. FIX-3483 now tells those two apart.

**Open: none.**
