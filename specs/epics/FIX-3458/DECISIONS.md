# FIX-3458 · Decisions

[Spec](SPEC.md) · **Decisions**

The calls above any one issue: what was chosen, what lost, and what each one fixes in place.
**Jake** marks a call the owner made. **Proposed** marks one that merging this would approve. This
is a draft for review, and nothing in it is approved by being here.

## The tree

```mermaid
flowchart TD
  E["FIX-3458"] --> D1["D1 · ten asks in a row"]
  D1 -.->|"rejected"| X1["ship when the features are merged"]
  E --> D2["D2 · the first phase of Work Items"]
  D2 -.->|"rejected"| X2["none of it · or all of it"]
  E --> D3["D3 · the place, chosen when filed"]
  D3 -.->|"rejected"| X3["chosen when it finishes"]
  E --> D4["D4 · the worker's own setting"]
  D4 -.->|"rejected"| X4["a role field · the app guesses"]
```

<a name="d1"></a>
## D1 · The release is ready when ten asks in a row work

| | |
|---|---|
| **Instead of** | Releasing when the features built so far are merged |
| **Because** | **Jake:** asking for something to be built has to work, and the work has to be good. Most of the parts exist and pass their own checks, and daily use still needed rescues. A count of merged features would have called that ready |
| **Locks in** | **Jake:** the core comes before breadth, and two plugins ship, Artifacts and Security Review. **Proposed:** the ten asks and how they split. One rescue restarts the count. Security Review doesn't hold the release: if everything else is ready first, it ships right after |

**What would change my mind:** ten asks pass on the first try. Then the bar measures too little, and
it should grow to a week of real use.

![D1 trade-off: ten asks in a row, chosen, beside shipping when the features are merged; decided by what happens to an ask that goes wrong; the price is that no date can be promised](figures/d1-ten-asks.svg)

It comes down to an ask that goes wrong: this way it holds the release, the other way it ships.

<a name="d2"></a>
## D2 · The release waits for the first phase of Work Items, and none of the rest

| | |
|---|---|
| **Instead of** | None of it, with a badge that opens GitHub. Or all of it, reviewer included |
| **Because** | Today each run keeps its own copy of a pull request, so its status can be wrong once the task ends, and only the newest task shows the badge. Phase 1 keeps one record until GitHub says merged or closed. **Jake:** the core has to be complete enough for the task screen, and the advanced parts can come after the release |
| **Locks in** | The closure is blocked by phase 1. The task screen isn't: it starts after #6993, and its badge opens GitHub until the panel is ready. FIX-3435 owns the record and builds the panel; this epic leaves the place for it |

**What would change my mind:** phase 1 is the only thing left when everything else passes. Then the
owner chooses again, with ten working asks in hand. Shipping with a badge that only opens GitHub is
the other choice.

![D2 trade-off: the first phase of Work Items, chosen, beside none of it; decided by whether a pull request's status stays true after its task ends; the price is waiting on another epic](figures/d2-core-of-work-items.svg)

It comes down to the status after the task ends: one record keeps it true, a copy per run doesn't.

<a name="d3"></a>
## D3 · A coding task learns where its work goes when you file it

| | |
|---|---|
| **Instead of** | Choosing on the finished task, as today |
| **Because** | **Jake** settled it. A run chooses its branch at the start, so it has to know then. Today it knows only if someone named an open pull request. Everything else waits on a branch for a press, and work nobody comes back to never arrives |
| **Locks in** | Each task names a place: an open pull request, a new one, or a local branch. It also names where it works: a worktree of its own, or your current branch. Each repository keeps a default for both, and a teammate can't go wider than it without your yes (ER-1). The finished task doesn't ask where its work goes. It asks again only when the place refuses the work (ER-9) |

The price is real. With the defaults, a new pull request opens on GitHub before you've read the work.
You review it there, or on the task beside it. Choosing a local branch keeps it private.

**What would change my mind:** people often change the place once they've seen the work. Then the
finished screen needs the choice back.

![D3 trade-off: chosen when filed, chosen, beside when it finishes; decided by work you walk away from; the price is that a new pull request opens before you've looked](figures/d3-place-when-filed.svg)

It comes down to work you walk away from: it arrives by itself only if the task knew where from the start.

<a name="d4"></a>
## D4 · A worker's own setting decides where it shows

| | |
|---|---|
| **Instead of** | A `role` field, such as manager or advisor. Or the app's guess, which made the *Experts* section |
| **Because** | What the sidebar needs to know is how you talk to a worker, and `userSession` already says it: `ongoing`, `as-needed` or `none`. **Jake:** direct reports and sessions are separate places, and coordinator and advisor aren't needed. **Proposed:** no `role` field at all |
| **Locks in** | `ongoing` shows under *Direct Reports*. `as-needed` shows under *Sessions*. `none` never shows, and you meet that worker through its work. Every worker we ship states its value, and so does every plugin's. A worker that leaves it out is `as-needed`, as on `main` today. **Proposed:** *Hire* and *Edit* set it, so a teammate you hire can be a direct report. One you hired before this shows under *Sessions* until you change it. Chief of Staff is always pinned |

**What would change my mind:** a second screen has to group workers by job. Then a field for the job
earns its place.

![D4 trade-off: the setting a worker already has, chosen, beside a new role field; decided by how you talk to a worker; the price is that the sidebar can't group workers by job](figures/d4-one-setting.svg)

It comes down to how you talk to a worker: the setting says that, and a title doesn't.

## Who owns what

![Who owns what: nine rules by ten issues, each rule with one owner](figures/ownership.svg)

Read a row: the *owns* cell is where the rule is decided and built. A *uses* cell follows it. A
*checks* cell is where the closure proves it. FIX-3259 and FIX-3286 own no rule.

| # | Rule every issue obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | **The place is chosen when the task is filed**, by you or by the teammate who files it, and kept on the task. No other screen asks for it. **Proposed:** a teammate may file to the repository's default place, or to a more private one. Anything wider waits for your yes before it starts: your current branch, a pull request when the default is a local branch, or a pull request someone else opened. The server holds it, not the teammate's instructions | FIX-3110 · task screen uses | The closure's scripted check, which also files each wider place as a teammate and expects it to wait |
| ER-2 | **One button on a finished task.** With the box empty, it says *Accept* for work on a branch. **Jake:** it says *View PR* while a pull request is open and the task waits only for GitHub, and merging is how you accept it. It says *Ask for changes* once you type, and *Try again* when the run failed. *Stop* is there whenever something runs. *Accept* never merges: the task ends, and the branch stays as it is. The task stays with the pull request until GitHub says merged or closed, as today. Research and writing end when they're written, with nothing to accept. The task screen's spec has [the reasons](../../issues/FIX-3461/DECISIONS.md#d1) and [the full table](../../issues/FIX-3461/SPEC.md#what-changes) | Task screen · FIX-3110 uses | The ten asks |
| ER-3 | **`userSession` sorts every worker.** No screen decides where a worker goes from its tools, its delegates or its name | Sidebar · FIX-3168, FIX-3411, FIX-3410 use | The closure, with one worker of each kind |
| ER-4 | **A pull request's status has one source**, the record in phase 1 of FIX-3435, which also builds the panel that shows it. Until it's in, the badge opens GitHub and claims no status. A task on a local branch gets no record and no badge, only the branch's name. Nothing in the set turns on the Workstream Kit | Task screen | FIX-3435's four checks, on the task screen |
| ER-5 | **A plugin reaches the task screen through one slot.** It never replaces the ask, the result or the button. **Jake** asked for the area to be open to plugins. Neither shipped plugin fills it, and phase 1's panel is built into the app, so a small test plugin proves it | Task screen | The task screen's spec |
| ER-6 | **Outside text never widens what a turn can do.** A turn woken by a comment gets the limited tools. So does every task it files and every worker it wakes. **Proposed:** the limit covers Workforce's tools, such as hiring, filing, messaging and publishing. A coding agent keeps its files and shell, because it needs them to fix a review. There, the limit is whose comments it listens to | FIX-2686 · FIX-3110 uses | The closure sends a hostile comment from someone the app listens to, and follows it into the task that turn files and the next worker it wakes. It sends another from someone the app doesn't listen to, and expects no coding task to start or change |
| ER-7 | **Nothing past the set is switched on** in the released app. Artifacts is in it, and so is Security Review unless it shipped after ([D1](#d1)) | Release · FIX-3265 uses | The packed app's plugin list |
| ER-8 | **npm waits for the GitHub kit, and `latest` waits for the closure.** Nothing is published until phase 1 of FIX-3435 has taken the workstreams package out of what Workforce installs. The closure then installs a `canary`. `latest` moves only after the closure passes | Release | The installed app's dependencies |
| ER-9 | **A place that refuses says so.** A failed push, a branch that moved, a pull request it can't push to: the task says why, and offers *Try again* or another place. It never lands anywhere else by itself | FIX-3110 · task screen uses | One of the ten asks |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| The task screen's files | #6993, the task screen, and phase 1's panel | #6993 merges first, then the new screen, then FIX-3435 adds its panel |
| Any file this epic and FIX-3435 both change | The two epics | This epic goes first, as FIX-3435's own spec says |
| The Sessions list | The sidebar and FIX-3168 | The sidebar owns the rail item and who's listed. FIX-3168 owns what a session is: its name, starting it and closing it |
| Pins and order | FIX-3286 and the sidebar | FIX-3286 decides where a choice is kept. The sidebar stores nothing of its own |
| The Plugins page and kits | FIX-3265 and FIX-3297 | Linear has FIX-3297 blocking the page. FIX-3265's spec says whether the page can ship without switching kits off. If it can, the block goes |
| Artifacts' own teammate | FIX-3411 and FIX-3168 | Artifacts merges without waiting. Its teammate gets a session list when FIX-3168 lands |
| Versions on npm | The release issue and [#6924](https://github.com/fixpoint-labs/flow-state-dev/pull/6924) | #6924 stays held until the closure passes. The closure installs a `canary`, so it doesn't wait on that release. npm's latest Workforce is 2.0.0 and `main` is at 0.6.0, so the release issue must say how a plain install gets the right one |
| The demo | FIX-3259 and the release issue | FIX-3259 proves it from a prepared checkout. The release issue makes it run from the installed package |
| A task that waits for your yes | FIX-3110 and the task board | The board can already hold a filing until the user answers. FIX-3110 uses that, and adds no second way to ask |
| The two plugins | FIX-3411, FIX-3410 and the release issue | Each plugin proves itself packed. The release issue puts both in the installed app. The rest of FIX-3399 waits |
| Reviews on a coding task | FIX-2686 and FIX-3110 | The limited tools must still let a coding task fix what a trusted reviewer asked for |

## Decided while drafting, recorded so no issue reopens them

- **Jake:** the first release is for one person on their own computer. Server mode stays and is
  described as early. **Proposed:** [FIX-3247](https://linear.app/fixpoint-labs/issue/FIX-3247),
  which only affects a server with several tenants, waits until after the release.
- **Jake:** several sessions with a teammate are in. This reverses the note on FIX-3168 that left
  them out.
- **Jake:** images in a resource are in, on the local disk. That has merged.
- **Jake:** the pull request reviewer waits for Work Items.
- **Jake:** implementation pull requests stack on this spec's branch once reviewers' feedback is
  applied. They merge after it does.
- **Not decided, and not needed here:** the word for a repository's home. "Space" is one candidate.
  No issue in this set uses it on a screen.

## What the end-state POC showed

None was built. The parts run on `main` or in open pull requests, and the risk is in how they fit
together, which the closure tests. The task screen's own spec should start with a clickable one.

## Analysis

- **Is every issue needed?** Cutting the task screen leaves work that lands and can't be read easily.
  Cutting sessions leaves Artifacts' teammate with one endless conversation. Cutting the fence leaves
  an app whose workers act on comments with every tool they have. Security Review is
  the only one the ten asks don't touch, so it's planned for the release and doesn't hold it.
- **What a check against the code changed.** A second reader compared the draft with `main` and #6993
  before it was pushed. A task can already name an open pull request, so D3 and the control now rest on
  the new pull request instead. The check also added ER-9, the `canary` in ER-8, what *Accept* does, and
  an owner for putting the two plugins in the installed app.
- **What the first reviews changed.** A security reader found that a teammate's own filing could reach
  past the repository's default, and that the fence stopped at the turn and not at the work it starts.
  Both are now rules (ER-1, ER-6), and the closure checks them. Architecture asked for a local branch
  to show no badge, and for the Pull Request Manager to be named as outside the set. A reader for
  simplicity found D1 and ER-7 disagreeing on Security Review, and pointed the tool limit at FIX-3370.
- **What the next review changed.** It found that a teammate you hire could never be a direct report,
  that the limited tools don't reach a coding agent, that no shipped plugin fills the task screen's
  slot, and that the app already has a live view of a worker's sessions. It also asked to move the
  Plugins page after the release. The page stays, because the owner asked for it.
- **For the specs under this one.**
  - FIX-3110's and the task screen's each list the ways a place can refuse as cases to test: a failed
    push, a branch that moved, a pull request it can't push to.
  - The sidebar's replaces `sidebarGroups` with one function of `userSession`, and doesn't add a
    second rule beside it.
  - The task screen's moves what other screens import from `TaskReview.tsx` into its own module, and
    makes the one button a function that can be tested without the screen.
  - FIX-2686's reads where the words came from off the delivery, which already says so, and not in
    the GitHub code.
  - FIX-3168's makes "which session" one explicit input, and drops the app's assumption of one
    conversation for each worker.
- **Is the set too big?** It has eleven issues, and three are already in review. The task screen
  and the sidebar are the largest new pieces, and neither has a spec yet.
- **Where could the check pass and the goal fail?** Ten asks by the person who built the app. The new
  person covers getting in, not ten asks. That gap is accepted for a 0.x release.
- **Untried:** Codex, Claude Code, and any real coder in the current branch with #6993. The ten asks
  cover the first two. The task screen's spec shouldn't assume the third.

## How it got here

- **2026-12-28** · The owner's notes from a week of daily use, sorted into a plan.
- **2026-12-29** · The owner settled the first phase of Work Items, the place chosen when filed,
  Direct Reports and Sessions, the session list, images, and the rename to Workstation, which merged.
- **2026-12-30** · One person on their own computer settled. This epic written from the plan.
- **2026-12-30** · The owner chose *View PR* over *Accept* for an open pull request, from the task
  screen's spec (FIX-3461). ER-2 and the closure's signal changed to match.

**Open:** none that blocks the set.
