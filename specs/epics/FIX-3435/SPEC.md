# FIX-3435 · Work Items: one shared record that holds a piece of work’s status

**Spec** · [Decisions](DECISIONS.md)

Today, cancelling a task ends the work it was doing, because the status lives in a session. Here a piece of work gets one shared record that holds its status, and the work around it can stop, restart or move without losing that status. This replaces the Workstream Kit ([FIX-3307](https://linear.app/fixpoint-labs/issue/FIX-3307/epic-workstream-kit-work-in-milestones-to-a-checked-done-as-a-kit)).

**This is a draft for review, and nothing in it is approved by being here.** No proof of concept was built. Code was read at `e327be9`. Every decision is marked **Jake** (Jake said it), **Decided** (this draft suggested it, and Jake agreed) or **Proposed** (this draft says it, and it isn’t approved yet). “You” in this text is Jake, or the person using the system.

## Who this changes

| Who | Before | After |
| -- | -- | -- |
| Someone whose coding task opened a pull request | Cancelling the task ends the pull request’s workstream | The work item stays open, at its milestone, until the pull request is merged or closed |
| Someone with two coding tasks on one pull request | In separate conversations, each starts its own workstream and its own review | One item, one orchestrator and one review |
| Someone who wants something extra from the work | No way to say it to the workstream | “Get another review” goes to the orchestrator |
| Someone who opens a pull request outside our system | Nothing tracks it | It gets an item like any other. Nobody holds it until someone starts it, and other work can wait on it |
| An app builder adding a kind of work | Every milestone’s judge repeats the check for “already finished” | One acceptance check on the type |
| An app builder linking records | Adding the same link twice stores it twice | The same link is kept once |

## Why now

Today the status lives in a session, and an org entry copies it. When the session ends, the status ends with it. That is why cancelling a task ends the work, and why nothing outside our system can carry work on.

The Workstream Kit is merged, but its closing check ([FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316/closure-a-pull-request-a-coding-task-opens-reaches-a-checked-done-the)) hasn’t run and only Pull Request uses it. Changing the shape costs least now.

## The goal

A pull request’s work item outlives the task that works on it, and closes only when GitHub says merged or closed.

| Is it the right goal? |  |
| -- | -- |
| The real need | Know where a piece of work stands, whoever or whatever is working on it |
| Smaller, and rejected | Only stop ending the workstream when a task is cancelled. The status would still sit in a session nobody is running |
| Bigger, and not this set | Linear sync, remote workers, Projects, the hosted server, and the wider planning types, like Mission, Product, Initiative and Feature, with their versions ([Decision 14](DECISIONS.md#d14)). Taking the rest of the GitHub code out of `harness-manager` is the next set ([choice D](#choice-d)) |
| Not done if | The old progress entry is still in the repo, or a plugin can’t add to a type ([choice G](#choice-g)) |

**How it’s checked.** In Teammates, on one commit of `main`:

1. A coding task opens a pull request. One item appears, held by one orchestrator, and its reviewer is given the default goal.
2. It goes through a review, a fix, a second review and green checks. The orchestrator itself calls no model.
3. You type “get another review”. A new review lands on the same commit.
4. You cancel the orchestrator’s task. The item stays open at its milestone, held by nobody.
5. You start it again. A run left over from before the cancel can no longer write to the item. The new one continues from that milestone, the pull request merges, and the item closes as merged.

The same run on `e327be9`, reading today’s progress entry in place of the item, must fail at step 3. A run that skips step 3 must fail at step 4. A pull request that never merges must never show as merged.

A second run stops after step 4 and merges the pull request while nobody holds the item. The item must still close as merged.

A third run has GitHub report two pull requests: one of ours, before our task records it, and one from a person’s own branch. Ours must end with one item and one orchestrator. The other must wait with nobody holding it.

A fourth run has one of our pull requests blocked by one that a person opened outside our system. Ours must start no review while it waits. When the other one merges, our orchestrator must be told and go on.

A fifth run reaches the end of round three twice. With only a P2 left, the milestone must finish and show that its rounds ran out. With a P1 left, it must run a fourth round. A second reviewer is installed too, and each commit must still get one review with the findings of both, which wakes the coding task once.

A sixth run starts an issue with a goal and two written criteria. It must show as defined once its goal and criteria are agreed, as planned once its plan is ready, and as in progress only after that. Its orchestrator files a coding task to a hired worker, and the pull request that opens takes the issue as its parent. The judge must say “not yet” with a reason at least once, and close the issue only when both criteria are met. An easier version of a criterion must be refused, both an obvious one and a subtle one with a good argument for it. When a changed criterion does pass, the result must say where the work falls short of the version a person wrote. A turn where nothing changed must not call the judge or use up a round.

A seventh run follows a pull request of ours that starts as a draft, and that another item waits on. No review may start until it’s marked ready. It’s then closed and reopened, and the item must open again with its history. The waiting item’s orchestrator must be told both times. A stranger’s pull request must show only under Observed.

An eighth run uses a small test type with two roles, a researcher and a writer, who have to talk to each other. Neither writes code. The orchestrator opens one workgroup, and every message between them must be on that one board. The orchestrator’s task is then cancelled and started again, and the same workgroup must carry on. Once the item is cancelled, a new task and a new message must both be refused, and the history must still open on the item’s page. [FIX-3311](https://linear.app/fixpoint-labs/issue/FIX-3311/workgroups-a-workstreams-members-talk-through-their-own-workstream)’s own check runs again on the same commit.

A ninth run uses a second small test type, whose plan step files two issues under its own item. Both must show as proposed, and neither may become defined by itself while the type says to wait for you. Its orchestrator must be refused when it tries to add an item somewhere else, and the chief of staff must be able to. Another kit adds a field, a planning block, a milestone, and a role with a worker of its own to Issue. All four must work on a new issue, and it must not close before the added milestone is met. When that kit is removed while an issue is at its milestone, the issue must ask where to go on. Two plugins listen for completed items, one for issues only and one for any type. Closing an issue must run both, and merging a pull request only the second. You add a milestone to one issue. That issue must not close before it’s met, its orchestrator must be refused when it tries to remove it, and other issues must not have it. A kit that tries to replace one of Issue’s own milestones must be refused at startup. A criteria change that’s easy to undo must go on and tell you, and one that’s hard to undo must wait for you.

**Folded in from [FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316/closure-a-pull-request-a-coding-task-opens-reaches-a-checked-done-the),** the Workstream Kit’s closing check, on the same commit:

* **Setup:** Teammates is packed and installed outside the workspace, and runs against a scratch GitHub repository.
* **The coding task hears each thing once:** a review’s findings and a failed check, both through GitHub.
* **A second pull request from the same task** gets its own item. A repeated event creates nothing new.
* **A reviewer that always leaves a P1:** you’re asked after round five, also when the orchestrator was stopped and started again on the way, and your answer reaches the coding task once.
* **Another person in the org** can read the item at each milestone, but can’t move a milestone on an item they don’t hold. Someone in another org is refused, the same way as for an item that doesn’t exist.
* **An early finish is refused:** trying to mark the item merged before GitHub says so must fail, for a person too.

[FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316/closure-a-pull-request-a-coding-task-opens-reaches-a-checked-done-the) also re-runs each finished piece’s own check. Here that covers this set’s pieces, plus any Workstream Kit check whose behavior stays.

## How the parts fit

The work item holds the status, and everything else writes to it.

* **Work item:** status, milestone and outcome, who holds it, and links to other items.
* **Orchestrator:** holds the item while it works, plans tasks, judges milestones and takes your words.
* **Work item flow:** Teammates’ screens now, MCP once a server is hosted. The same rules apply to both.
* **Task:** assigned to the orchestrator. Cancelling it lets go of the item, which stays open.
* **Acceptance check:** belongs to the type, and closes the item when met.
* **People and remote workers:** people link, cancel and take over. Remote workers report on items they hold.

The orchestrator, the task and the session can all end. The item doesn’t, until its acceptance check is met, or a person cancels it or closes it where its type allows that.

A type holds everything that’s different about that kind of work, and one shared orchestrator runs every type ([Decision 3](DECISIONS.md#d3)). Names here are working names:

```ts
const pullRequest = defineWorkItemType({
  name: "pull-request",
  description: "A change proposed to a repository. It’s open until GitHub says it’s merged or closed.",
  goal: "Improve the codebase without creating unnecessary complexity",  // the default
  instructions: pullRequestInstructions,  // added after the orchestrator's base ones
  milestones: {
    reviewed: {
      act: review,
      judge: reviewVerdict,
      rounds: 3,
      afterRounds: seriousFindingsOnly,  // or "moveOn", or "ask" (Decision 10)
    },
    checksGreen: { judge: checksVerdict },
  },
  outcomes: ["merged", "closed"],      // "cancelled" is built in
  accept: mergedOrClosedOnGitHub,      // a block: an outcome, or not yet
  tools: [reviewAgain],                // added to the orchestrator's base tools
});
```

`merged` is a milestone today. Here it becomes the acceptance check, because you said acceptance is not a milestone.

## The set

| \# | Piece | Depends on |
| -- | -- | -- |
| 1 | **Edges:** adding the same link twice keeps one. A small change in core | Nothing |
| 2 | **Work items:** types and their fields, the shared record with its status, the links between items, the write functions, the one set of item tools with its limits, and the work item flow (Decisions [2](DECISIONS.md#d2), [3](DECISIONS.md#d3) and [14](DECISIONS.md#d14)) | 1 |
| 3 | **Orchestrator:** the workstream flow, reworked into one flow that runs every type. It holds an item, takes its instructions and its blocks for acceptance, judging and planning from the type, and acts on your words with its tools. It gets its tasks from a small board of its own ([Decision 3](DECISIONS.md#d3)) | 2 |
| 4 | **Issue:** the first type that people plan. It brings written criteria, a model as the judge, checked goals, changing criteria, a plan step, and the block that decides when to involve you (Decisions [6](DECISIONS.md#d6), [8](DECISIONS.md#d8), [9](DECISIONS.md#d9), [12](DECISIONS.md#d12) and [15](DECISIONS.md#d15)). Its work goes out as ordinary tasks through Workforce, so the GitHub code has to leave Workforce first ([Decision 11](DECISIONS.md#d11)) | 3, 5 |
| 5 | **GitHub kit:** the GitHub code in Workforce moves to a kit of its own, which plugs into Workforce through slots. What it does stays the same ([Decision 11](DECISIONS.md#d11)) | Nothing |
| 6 | **Pull Request:** a type in the GitHub kit. Its item starts when a task records the pull request or GitHub reports it ([Decision 7](DECISIONS.md#d7)). It can have several reviewers ([Decision 14](DECISIONS.md#d14)). The old progress entry and the “cancel ends it” call are deleted | 3, 5, and the reviewer plugin ([FIX-3353](https://linear.app/fixpoint-labs/issue/FIX-3353/teammates-turns-the-pull-request-workstream-on-for-the-installed-app)) |
| 7 | **Teammates:** shows items, who holds each one, a way to start an issue, a way to take an item over, and the Observed filter | 4, 6 |
| 8 | **Workgroups:** an item’s workers can talk to each other. It brings roles on a type, picking who fills them, closing a workgroup with its item, and showing its messages on the item’s page ([Decision 13](DECISIONS.md#d13)) | 4, 7 |
| 9 | **Plugins (required):** other kits can add to a type that’s already there: fields, tools, instructions, milestones, planning blocks, and roles with the workers who fill them. It also brings the hook point for completed items, milestones added to one item, and notices that don’t stop the work (Decisions [14](DECISIONS.md#d14) and [15](DECISIONS.md#d15)) | 7 |
| 10 | **Closure (required):** runs the check above, including what [FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316/closure-a-pull-request-a-coding-task-opens-reaches-a-checked-done-the) would have covered | All of them |

**What each piece waits for:**

```mermaid
flowchart LR
  P1["1 · Edges"] --> P2["2 · Work items"] --> P3["3 · Orchestrator"]
  P3 --> P4["4 · Issue"]
  P3 --> P6["6 · Pull Request"]
  P5["5 · GitHub kit"] --> P6
  P5 --> P4
  R["FIX-3353 · reviewer plugin"] -.-> P6
  P4 --> P7["7 · Teammates"]
  P6 --> P7
  P4 --> P8["8 · Workgroups"]
  P7 --> P8
  P7 --> P9["9 · Plugins · required"]
  P8 --> P10["10 · Closure · required"]
  P9 --> P10
```

Closure waits for every piece. The dashed one belongs to another issue. None of the ten is filed yet.

**Issue and Pull Request don’t wait for each other.** Either can be built first, and a pull request’s item never needs an issue. A pull request taking its issue’s goal is added by whichever piece lands second.

**Plugins come late, but the set isn’t done without them.** **Jake:** this doesn’t ship unless plugins can add to it, and building that part near the end is fine ([choice G](#choice-g)). Workgroups and Plugins don’t wait for each other. A role that a plugin adds is built by whichever lands second. Pieces 2 and 3 read a type’s settings in one place, so that plugins can add to them later without rework.

**Second proof, after this set:** a Linear issue worked by Claude Cloud. It needs the hosted server, so it isn’t part of done here.

## What stays as it is

* Tasks, the task board and steers. A work item is not a task.
* A run of the work is one session that runs config of blocks ([FIX-3307](https://linear.app/fixpoint-labs/issue/FIX-3307/epic-workstream-kit-work-in-milestones-to-a-checked-done-as-a-kit) D2).
* Milestones in order, verdicts, judges, loops with a cap, and one way to ask the person.
* GitHub carries reviews and checks to the coding task. The orchestrator forwards nothing.
* MCP itself. Nothing in it needs to change ([Decision 5](DECISIONS.md#d5)).

## What it adds and removes

| Adds | What was considered instead | Why it’s still needed |
| -- | -- | -- |
| Work item record | `workstream-progress`, today’s org entry | That entry belongs to one user’s one session and is a copy, so it can’t outlive either |
| Work item flow | Actions on the orchestrator’s flow | An item with no orchestrator still needs a way in |
| A task board for orchestrators | Listing orchestrators on the roster | The roster is for hired workers. The board is one use of the task board we already have |
| GitHub kit | Leaving GitHub in Workforce | Work items would otherwise need GitHub code to be installed at all |
| Fields on a type, and a slot to add to one | A new type for each variation | A bug and an enhancement go through the same steps, and other kits need to add details, milestones and workers of their own |
| A block that decides when to involve you | One rule for every type, or always asking | How much you’re needed differs by type, and always asking holds up the work |

**Removes:** `workstream-progress`, `rollupWorkstreams` (nothing outside its package calls it), `endTaskWorkstreams`, `defineWorkstream` (`defineWorkItemType` takes its place), and the `merged` milestone.

**Net:** one package more than today. `packages/workstreams` becomes `packages/work-items`, holding types, items, the orchestrator and Issue. `packages/github` is new, but it starts as about 2,700 lines moved out of Workforce. Core changes in one small place.

## Jake’s choices, all settled

<a id="choice-a"></a>

### A. Settled: what a pull request does after its third review

**Jake:** it gets more rounds only for a P0 or P1. With only P2s or lower left, it moves on. If a P0 or P1 is still there after round five, you’re asked.

The reviewer has already set the priorities, so this block is plain code and calls no model. A real problem that the reviewer marked P2 can go through without another review, but it’s still listed on the item and on GitHub.

<a id="choice-b"></a>

### B. Settled: the Workstream Kit’s closing check (FIX-3316) is folded in

**Jake:** fold it in. Its cases are now part of this set’s closing check ([The goal](#the-goal)), and it doesn’t run on its own first.

A fault in today’s review loop could show up later, inside the bigger change. [FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316/closure-a-pull-request-a-coding-task-opens-reaches-a-checked-done-the) is still open in Linear, and can close once this set is filed.

<a id="choice-c"></a>

### C. Settled: Issue is built in this set

**Jake:** build it now, next to Pull Request. Pull requests are the odd type, because they mostly react, so Issue is what shows that planned work fits. The rest of Decisions [6](DECISIONS.md#d6), [8](DECISIONS.md#d8) and [9](DECISIONS.md#d9) comes with it.

The set grows by two pieces, Issue and the GitHub kit. Neither one holds up Pull Request’s design, and Issue and Pull Request can be built side by side.

<a id="choice-d"></a>

### D. Settled: the rest of GitHub leaves harness-manager in the next set

**Jake:** the next set. This one moves Workforce’s GitHub code into the new kit. `harness-manager` still knows how a coding task waits on a pull request and lands work as one, until the set right after this.

**Why it waits:** once pull requests are work items, a coding task can wait for an item to close, whatever its type. Much of that code can then be deleted instead of moved.

<a id="choice-e"></a>

### E. Settled: each version is its own work item

**Jake:** one item per version, and not one item with a counter. A shipped version stays closed, and more work goes under the next one ([Decision 14](DECISIONS.md#d14)).

Seeing a feature across all its versions means following the links between them. A block gives each version its number, and counting up is the default. Several can be planned at once, but one starts only when the ones before it are done or cancelled. Nothing in this set builds versions. They come with Product and Feature.

<a id="choice-f"></a>

### F. Settled: nine more picks

**Jake** agreed to these on Dec 27, after changing the first, fifth and ninth.

1. **Statuses:** proposed, defined, planned, in progress, then done or cancelled ([Decision 2](DECISIONS.md#d2)).
2. **Who can agree to an item:** you or the chief of staff, and the orchestrator of the item above when it’s easy to undo ([Decision 14](DECISIONS.md#d14)).
3. **Bug, enhancement and addition:** a field on Issue, not sub-types ([Decision 14](DECISIONS.md#d14)).
4. **An orchestrator’s limit:** code stops it from adding items anywhere but directly under its own ([Decision 3](DECISIONS.md#d3)). On Dec 28, Jake also let it move those items to later versions of its own item.
5. **What other kits can add to a type:** fields, tools, instructions, milestones, planning blocks and roles ([Decision 14](DECISIONS.md#d14)).
6. **When you’re asked:** steps that are hard to undo wait for you. Easy ones go on, and you’re told if they matter ([Decision 15](DECISIONS.md#d15)).
7. **When rounds run out:** the item waits for you, unless its type says otherwise ([Decision 10](DECISIONS.md#d10)).
8. **Outside pull requests:** they sit under Observed until someone starts them, and drafts get no automatic review ([Decision 7](DECISIONS.md#d7)).
9. **Workgroups:** roles filled from workers you already have or that a plugin ships, with no hiring in this set ([Decision 13](DECISIONS.md#d13)).

<a id="choice-g"></a>

### G. Settled: plugins are part of this set

**Jake:** the feature doesn’t ship if plugins can’t add to it. That part can be built near the end, and so can workgroups, the hook point for completed items, milestones added to one item, and notices.

So Plugins is a piece of its own, after Teammates, and the closing check needs it ([Decision 14](DECISIONS.md#d14)). The reviews of this draft suggested moving all of these to a later set. They stay, because without them only our own code could extend a type.

## Related work

| Work | State on Dec 27 | What this does to it |
| -- | -- | -- |
| [FIX-3311](https://linear.app/fixpoint-labs/issue/FIX-3311/workgroups-a-workstreams-members-talk-through-their-own-workstream), workgroups | Done | Keeps the board, fixed members and questions between workers (D1). Changes D2: it belongs to the item, not the workstream, and it can close ([Decision 13](DECISIONS.md#d13)) |
| [FIX-3307](https://linear.app/fixpoint-labs/issue/FIX-3307/epic-workstream-kit-work-in-milestones-to-a-checked-done-as-a-kit), Workstream Kit | Spec approved | Keeps its flow, milestones, verdicts and judges. Replaces its per-session progress entry (ER-5) and one per session rule (ER-6). Changes ER-3: a cancelled or failed task lets go of the item |
| [FIX-3353](https://linear.app/fixpoint-labs/issue/FIX-3353/teammates-turns-the-pull-request-workstream-on-for-the-installed-app), reviewer plugin | Spec (6797) and build (6914) both still in pull requests | This set adds the goal going in, as an optional field ([Decision 10](DECISIONS.md#d10)). Both already have a priority on each finding ([Decision 10](DECISIONS.md#d10)) and several reviewers ([Decision 14](DECISIONS.md#d14)) |
| [FIX-3279](https://linear.app/fixpoint-labs/issue/FIX-3279/teammates-a-workstreams-tab-with-its-own-pins-once-workers-have), Workstreams tab | Backlog | Becomes the list of work items, by type. It may no longer need to wait for worker classes |
| [FIX-3361](https://linear.app/fixpoint-labs/issue/FIX-3361/workforce-temporary-workers-that-belong-to-a-workstream-or-workgroup), temporary workers | Backlog | “Ends with its workstream” becomes “ends when the item closes”. [Decision 13](DECISIONS.md#d13) answers its question about when a workgroup closes, and leaves hiring for one item to it |
| [FIX-3383](https://linear.app/fixpoint-labs/issue/FIX-3383/my-work-plugin-was-the-office-the-work-you-hand-your-team-in-one-place), My Work plugin | In review | No change. It shows tasks and can show their item later |
| [FIX-3406](https://linear.app/fixpoint-labs/issue/FIX-3406/runbooks-plugin-a-repeated-process-that-runs-in-order-waits-for), Runbooks plugin | In review | Stays separate: an ordered list written by people, with no judges |
| [FIX-3312](https://linear.app/fixpoint-labs/issue/FIX-3312/decide-whether-projects-leave-workforce-or-go-away), Projects | Done | Not a dependency. An item has no project field until Projects is reworked |

## To settle in the pieces’ own specs

* **How a type’s tools get their storage (piece 3).** The shared flow picks a type’s tools when a turn runs, but storage is declared when the flow is built. So the flow has to collect it first, from every installed type and from whatever other kits add to one.
* **What the orchestrator hears when the coding task fails (piece 6).** The item stays open, but nobody is left to push fixes, so it should ask you.
* **How an orchestrator hears that a hired worker’s task has ended (piece 4).** Today the ending reaches only the conversation that filed the task. Issue’s orchestrator needs to hear it too. Piece 8 needs the same for tasks in a workgroup.
* **How the GitHub kit plugs into the harness kit (piece 5).** `harness-manager` has the two options it needs, but I haven’t traced how one kit fills them for the other. The named list of Workforce’s shared helpers, and the two new slots in Workforce, are settled there too ([Decision 11](DECISIONS.md#d11)).
* **How Teammates reads the orchestrators’ board (piece 7).** Questions from it have to reach the Inbox too. I haven’t traced that part fully.
* **How a notice or a flag reaches you without stopping the work (piece 9).** Teammates’ Inbox lists only things that wait on you, and today’s way to ask you makes the workstream wait. Both need another place, such as a line in the orchestrator’s conversation.
* **The word “goal” (piece 2).** A task already has a `goal` field that holds its whole brief. A work item’s goal is a sentence or two, so the glossary should tell them apart.
* **How an orchestrator messages another one, or the chief of staff (piece 3).** I haven’t traced how such a message reaches the other’s next turn.
* **How an item’s priority orders its tasks (piece 4).** A task already has a priority of its own, as a number where the highest goes first. P0 to P3 has to map onto that.
* **How a kit’s own worker gets its tasks (piece 9).** The orchestrator hands out work through the worker you picked, who can only give tasks to workers it already delegates to. A worker that a plugin ships isn’t on that list by itself.
* **Words (piece 2).** Add Work item and Orchestrator to the glossary, and retire Workstream. Workgroup’s entry changes too, since it’s defined by the workstream’s session today. You said people may never need that word.

Epic · [FIX-3435](https://linear.app/fixpoint-labs/issue/FIX-3435) · ten pieces, none filed yet
