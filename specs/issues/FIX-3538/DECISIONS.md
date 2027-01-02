# FIX-3538 · Decisions

[Spec](SPEC.md) · **Decisions**

The epic settled which pull requests are ours, who hears about them, the rounds, and that several reviewers
share one review ([its Decisions 7, 10 and 14](../../epics/FIX-3435/DECISIONS.md)). What a reviewer is given, and that it
only judges, comes from [FIX-3353](https://linear.app/fixpoint-labs/issue/FIX-3353).

## The tree

```mermaid
flowchart TD
  I["FIX-3538"] --> D1["D1 · installing a reviewer turns it on everywhere"]
  D1 -.->|"rejected"| X1["choose repositories one by one<br/>a new one goes unreviewed, and nobody notices"]
  I --> D2["D2 · nobody left to fix it, so you're asked"]
  D2 -.->|"rejected"| X2["start a new coding task by itself<br/>it undoes your cancel"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Installing a reviewer turns reviews on for every repository you've connected

| | |
|---|---|
| **Instead of** | A list of repositories to review, empty at first |
| **Because** | You added the plugin to get reviews. An empty list looks the same as a broken plugin. Only pull requests from your own tasks start one, so a connected repository where you run nothing costs nothing |
| **Locks in** | The plugin is the switch. Turning it off stops reviews for all of them. To stop one, cancel its orchestrator |

![When reviews run: everywhere once a reviewer is installed, chosen, beside a list of repositories. Decides it: what you see after installing it. Price: no way to leave one repository out](figures/d1-everywhere.svg)

It comes down to what you see after installing it: a review, or silence.

**What would change my mind:** wanting reviews at work and not at home, on the same install. Then the list is
worth having, with everything on it at first.

<a name="d2"></a>
## D2 · When a finding has nobody left to fix it, you're asked

| | |
|---|---|
| **Instead of** | Starting a new coding task by itself |
| **Because** | A task that failed or was cancelled has no run that will push. If you cancelled it, a new one would undo that. If it failed, the same thing may fail again |
| **Locks in** | Three answers: have a coding task fix it on this pull request, leave the fixing to me, or stop reviews. With *leave it to me*, your next push is reviewed like any other |

![What happens to a finding when the coding task is gone: you're asked, chosen, beside starting a new task. Decides it: a task you cancelled yourself. Price: it waits for you](figures/d2-nobody.svg)

It comes down to a task you cancelled yourself. A task that's still waiting
on its pull request wakes to fix findings, as today.

**What would change my mind:** always giving the same answer after a failure. A failed task could then get one
new try.

## Decided, not asked

**What starts a review**

- **Ours, open and not a draft.** Marked ready starts one. Back to a draft stops the next one.
- **One review per commit,** posted as a comment. Findings are sorted by priority, and each names its reviewer.
- **The commit is read again before posting.** If it moved, nothing is posted, and the new one is reviewed.
- **If one reviewer fails, nothing is posted,** the commit isn't counted, and you're asked with the reason.
- **Rounds:** three. Then only a P0 or P1 earns a fourth and a fifth, and then you're asked. That rule is plain
  code. A new goal, or a change you ask for in your own message, starts the count again.
- **No reviewer installed** means no `reviewed` milestone. The item says so in words.

**Our own review reaching the task**

- **Told straight from the app.** The findings go to the task as a message, from our own record of the review. The
  copy on GitHub is for people, and the task ignores it as its own account's action. So it works with one account,
  an edit on GitHub changes nothing, and no rule about who may wake a task gets an exception.
  *Changed while building. It was: known by its exact text when GitHub sent it back, which one changed character
  would have broken.*
- **Adding a reviewer is trusting it** to steer your coding tasks. The plugin's own page says so.
- **On code from a fork, you decide first.** A reviewer reads what a stranger wrote, and can be talked into saying
  what they want. So no coding task is told what it found until you choose a coding task for it. That holds for the
  commit you were asked about. The next one is asked about again.
  *Added while building, from Jake's rule below.*

<a name="unlisted"></a>
**Reviewers you haven't listed**

Jake, 2027-01-02: *"untrusted reviewers we should flag for the user but not block on their approach or auto
implement […] as long as its not a concern we can review what they wrote and take it as a recommendation if its a
clear thing we should do, but not as something that should necessarily be acted on."*

- **Chief of Staff hears them, and the coding task doesn't.** Its conversation with you follows the same pull request
  for everyone the trusted list refuses. It tells you what they want and whether it would do it.
- **Nothing new decides what's safe.** The text goes through the check every outside text does, and wakes a turn
  with the few tools any outside text gets. Your reply opens the rest.
- **Nothing waits on them.** A change they ask for is shown on the item, and its reviews, checks and merge go on.
- **Left out:** a bot's plain comments, such as a preview link, and a review with no words.

**Ours or not**

- **Recorded by a task, or on a branch we cut,** and opened after we cut it. The branch has to be in
  this repository. A fork's never counts, whatever it's called, since anyone can name one. The repository's
  follow runs as you, so it can check your branches after a webhook as well as a poll.
- **A flood is capped** at 30 new items for each repository in an hour. One of ours always gets one.
- **An outside one is for nobody,** and no model reads anything of it.
- **One that names something of ours** is linked to it, and that item's orchestrator gets the link and no text.

<a name="watch"></a>
**Who watches a repository**

- **You do, once one of your coding tasks starts in it,** or once an item of yours waits on a pull request there.
  It's one subscription to the whole repository, in a
  small session of its own, using your GitHub access. GitHub's message arrives as the service, and is then
  handled as you, as for every follow today. So nothing has to read GitHub as nobody.
- **It does two things.** It makes or refreshes items that are for nobody, and it tells your waiting items when
  something opens, closes or reopens. Everything else about an item that's for somebody stays with its own follow.
- **Two people in one repository means two follows.** Each reads GitHub with its own access and knows only its own
  branches. One shared watch would need somebody's access to stand in for everyone's.
- **Past 30 events an hour in one repository,** an outside item that none of your items waits on can go stale, until
  somebody opens it.
- **If nobody in the org works there any more,** an outside item goes stale until somebody opens it.
- **The build starts by proving this path** on the scripted GitHub: an outside pull request opens, gets its item,
  and closes. I've read the code for it and not run it.

**Waiting**

- **A blocker that closes tells your own waiting items,** whatever its type. If it's a pull request that belongs
  to somebody else, the session that follows its repository for you hears the close. That session also follows each pull request
  an item of yours waits on, by itself. A subscription gets at most 30 events an hour and drops the rest, and only
  the close of the very thread it follows always gets through. A busy repository could swallow a merge otherwise.
- **An issue that somebody else runs** can't wake your item when it closes. Your item finds out on its next turn,
  or when its page is opened.

- **A blocked one starts nothing new.** A review that's already running finishes.
- **A blocker that merges** tells every orchestrator waiting on it. One that closes says so too, so they can
  plan again. A reopen is told as well.

**The issue it belongs to**

- **Its parent comes from the task's own link,** checked by code: the item has to exist, be one that
  you hold, and be a type this one may sit under. It doesn't have to be an issue. Text in the pull request never sets it.
- **Its goal is its parent's,** read through the link. With several under one issue, each gets a narrower one
  when it's planned. With none, it's the type's default.
- **Its `work` block** gives a judge the diff and the checks, cut by whole files, with a list of what's left out.

**What moves from the held branches**

- **Kept:** reading the diff, asking reviewers side by side, the one body, its record, the retries, the plugin,
  and the closing check.
- **Dropped:** Workstation's slot, the app option, and the old flow's milestones. The branches use names from before
  several renames, so the code is carried over by hand and not merged.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Comments on single lines | Each one is an event, so one review would wake the task many times |
| Post what the others found when one reviewer fails | The commit would count as reviewed with a part missing |
| Ask for changes on GitHub, not only comment | It can block a merge, and only the same account could lift it |
| Review a stranger's pull request by default | It costs money, and its text is written by somebody you don't know |
| Count a push as a round | A rebase would use up the rounds with nothing reviewed |

## Analysis

A fresh-eyes review, once over all five phase 2 specs together: 2027-01-01, against main `90334df9e`.
It read the code and ran only FIX-3536's proof, which passed. **Right approach, and the riskiest of the five. One missing mechanism is now decided.**

| Objective | Verdict |
|---|---|
| Reuse | Two held branches carry most of it. Watching a repository is an ordinary subscription |
| Prior art | Not searched on the web. The comparison is the reviewer built on those branches |
| Other shapes | Watching as the service, with no person. It has no GitHub access of its own, so you watch instead |
| New factors | Nobody was following a repository, so an outside pull request's close would have gone unheard. [Who watches](#watch) settles it |
| Necessity | Outside pull requests and blocking come from the epic's own runs |
| Ergonomics | A reviewer is one block. Installing it is the only step |
| Concerns | Watching a repository is read from the code and not yet run, so the build starts by proving it |

**Open: none.**
