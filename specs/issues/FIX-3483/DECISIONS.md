# FIX-3483 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, and what each choice locks in. The epic already settled that the
item follows the pull request itself ([its Decision 7](../../epics/FIX-3435/DECISIONS.md#d7)), that merged
is final, and that in phase 1 a reopen is seen when the panel opens.

## The tree

```mermaid
flowchart TD
  I["FIX-3483"] --> D1["D1 · what each reviewer last said"]
  D1 -.->|"rejected"| X1["whether GitHub would let it merge<br/>an answer we'd have to piece together"]
  I --> D2["D2 · the item's follow isn't a routine"]
  D2 -.->|"rejected"| X2["list it like any other<br/>deleting it leaves the item quietly wrong"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The item says what each reviewer last said, not whether GitHub would let it merge

| | |
|---|---|
| **Instead of** | One answer: the reviews this repository requires are in |
| **Because** | Each reviewer's word is on one list that we can read whole. The merge answer depends on how many approvals are required, who has write access and who owns the code. GitHub gives that verdict only through its other API, which nothing here uses, so we'd piece it together and sometimes be wrong |
| **Locks in** | *Approved* means at least one reviewer approved and nobody is asking for changes. An old approval still counts, marked as being on an earlier commit |

![What the item says about reviews: what each reviewer last said, chosen, beside whether GitHub would let it merge. Decides it: whether it can be wrong. Price: approved doesn't promise a merge](figures/d1-reviews.svg)

It comes down to whether it can be wrong: repeating GitHub's list can't be, and working out its verdict can.

**What would change my mind:** people merging on our word and being refused. Then we ask GitHub for its
own verdict too.

**The rule, reviewer by reviewer:**

| Their reviews | What counts |
|---|---|
| Approved, then only commented | *Approved*. A comment doesn't take it back, as on GitHub |
| Asked for changes, then approved | *Approved*. The later one wins |
| Asked for changes, then pushed to by the author | *Changes requested*, on an earlier commit. A push doesn't clear it |
| Approved or asked for changes, then dismissed | Nothing, or *commented* if they also commented |
| Only comments | *Commented* |
| Not sent yet, or by the pull request's author | Left out |

For all of them, the first that's true: anyone asking for changes, anyone approving, anyone commenting,
*none*. More than 500 reviews can't be read whole, so that says *unknown* and lists nobody.

<a name="d2"></a>
## D2 · The item's own follow isn't in the list of routines

| | |
|---|---|
| **Instead of** | Listing it with everything else that runs as you |
| **Because** | A listed routine can be paused or deleted. Do that to this one and the item stops hearing, while still showing its last facts as if all were well. Then the next look would start the follow again, so the delete wouldn't even hold |
| **Locks in** | The routines list, and the commands that pause or delete one, skip a follow marked `readsSource`. Only server code can set that mark, so nobody can hide a routine with it |

![Whether the item's follow is in the list of routines: not listed, chosen, beside listed like any other. Decides it: what happens when someone deletes it. Price: the list leaves out one thing that runs as you](figures/d2-routines.svg)

It comes down to what a delete would do: leave you with an item that looks right and isn't.

**What would change my mind:** someone needing to stop one before its pull request ends. Stopping belongs on
the item then, which is what cancel is for in phase 2.

## Decided, not asked

**When an item is made**

- **When it's first recorded, whatever the state**, and again when a later run of that session starts, for
  those recorded as open. That second one is also the upgrade path. Neither is new: harness-manager calls
  `followPullRequest` at both moments today.
- **The task's own follow comes first, as today.** A poll hears only what happens after it starts, so
  anything put before it could lose the task a check. If opening the item then fails, the run's note says
  that, and the task's follow stands.
- **A run with no task gets an item too.** An item belongs to no task, so nothing needs to check for one.
  Every coding run works a task in practice.
- **The state in the run's record is never trusted.** The item closes only on what a look reads.
- **The key is core's `pullRequestKey`**, from `@flow-state-dev/core/harness`, which a browser can import.
- **A renamed repository** can get a second item under its new name. Left alone: it's rare, and harms nothing.

**The follow**

- **What it's made of.** `subscribe` to the item's session, with its tenant, for `review`, `check` and
  `push`, with `hearsClose` and `readsSource`. No task, no screens. Comments aren't heard, since they change
  no fact.
- **It takes nothing from anyone else.** An app can have a coordinator hear what no follow handled. The
  item's follow doesn't count as handling, or that coordinator would go quiet.
- **How it starts again.** The task's follow passes `notAfterClose: true`, which refuses a thread whose close
  it has heard. The item's leaves that out. That's the whole mechanism.
- **Why a merged one never does.** A look follows only when GitHub says open or draft, and GitHub can't
  reopen a merged pull request.
- **Read again after following.** A check that finished between the read and the follow would be missed.
- **A close and a reopen between two polls** can end the follow while GitHub says open. The next look
  starts it again.
- **If following fails but reading worked**, the facts are saved, the reason is logged, and the next look
  tries again.

**Whose access**

- **The person whose task recorded it first**, as the epic says. A second task of theirs changes nothing.
- **Another person's task finds the same item**, and its own follow is unchanged. Their look reads with
  their access and never touches the follow. Taking over is phase 2.
- **When that person loses access**, events stop. The item keeps its facts, their age and the reason. Anyone
  who still has access can refresh it.
- **"Not found" is a failed look, never a close.** GitHub answers that for a private repository you can't see.
- **The reasons are our own sentences**, shown on screen as they are: *No GitHub account is connected.*
  *This GitHub account can't see that pull request.* *GitHub's hourly limit is used up.* *GitHub didn't
  answer.*

**Cost**

- **One poll for both follows.** A poll belongs to a person and a pull request, never to a task or an item.
  It runs while anyone's follow on it is live, so cancelling every task leaves the item's poll running.
- **A poll wakes the item once, however much it found.** The other events are marked heard, and the close is
  still sent. At every five minutes that's about 12 looks an hour, or some 70 of the 5,000 reads
  GitHub allows. Without this, a push with many checks would pass today's limit of 30 messages an hour, and
  a failure after that would never show.
- **An app on webhooks** gets one look per event, up to that same limit of 30 an hour. Past it, the item can
  lag until the next event or a refresh. The close is never held back. Workstation polls.

**Trust**

- **No model reads the item's events.** Today every delivered event goes past a model that looks for
  planted instructions ([FIX-3452](../FIX-3452/DECISIONS.md)). It protects a reader, and here there's none.
  An event that anyone else also hears is still checked. It's skipped only when items are all that hear it.
- **Titles and reviewers' names are other people's text.** They're kept as facts and never as instructions.
  No review's text is kept.

**The code**

- **`look` lives in the type**, and also sets the follow. So it needs the item's session, which is null
  when someone else is looking. It asks whether the item is already followed through `subscriptionsOf`,
  the one name this adds to Workforce's `/internal`.
- **`github()` now requires `workItems()`**, as the epic's kits table says. That kit is a record and a small
  flow, unlike the coding kit that [FIX-3482](../FIX-3482/DECISIONS.md#d2) kept out. FIX-3482's goal check
  gains it in its last step, and so does its upgrade message.
- **What a screen needs is browser-safe:** the type of the facts comes from `@flow-state-dev/github/browser`.
- **The scripted GitHub** that FIX-3482 keeps in `goals/lib/` gains review states, drafts, closing without merging,
  reopening and refusing a read. FIX-3484's check uses it too.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep the task's follow going after a cancel | It would go on waking a run that you stopped |
| Follow in `followPullRequest`, not in the look | A reopened pull request would need a second place that follows |
| Watch closed pull requests for a reopen | A poll for each closed one, for good, to catch something rare |
| Lift the limit of 30 for the item | On a public repository, anyone could then use up your GitHub reads by posting reviews |
| One follow that updates the item and passes events on to the task | The item would have to know its tasks, which is phase 2's. It saves no reads, since the two share a poll |
| Update the facts from the event itself | A repeated or late event would save something false |

## Analysis

A fresh-eyes review, once over all four phase 1 specs together: 2026-12-30, against main `359ee79d0a`.
It read the code and ran nothing. **Sound after one change of order, made here.**

| Objective | Verdict |
|---|---|
| Reuse | The item's follow is an ordinary subscription, on the poll the task already pays for |
| Prior art | Not searched on the web. The comparison is with what this repository already has: the old Pull Request workstream, whose follow named the task |
| Other shapes | The task's follow now starts before the item opens. The draft had it after, and a failure would have said the pull request wasn't followed |
| New factors | An app whose coordinator hears what nobody handled. The item's follow would have silenced it, so it doesn't count |
| Necessity | Each of the four effects stops a named failure: a model call per event, a missed check, a delete that doesn't hold, a silent coordinator |
| Ergonomics | An app adds one line. Nothing to set |
| Concerns | The four effects hang on one mark, so a second user of it gets all four. That's why it's renamed from `anySender` to `readsSource`: hearing every sender isn't a reason to skip the check on outside text |

## How it got here

- **Draft** from the epic's phase 1. Reading the code added three things: events would have gone past a
  model, a busy push would have hit the message limit, and the follow would have shown up as a routine.
- **After the review:** the task's follow comes first, and an item's follow no longer counts as handling an
  event.

**Open: none.**
