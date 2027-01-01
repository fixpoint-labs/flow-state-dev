# FIX-3435 · Work Items: one shared record that holds a piece of work’s status

**Spec** · [Decisions](DECISIONS.md)

Today, cancelling a task ends the work it was doing, because the status lives in a session. Here a piece of work gets one shared record that holds its status, and the work around it can stop, restart or move without losing that status. This replaces the Workstream Kit ([FIX-3307](https://linear.app/fixpoint-labs/issue/FIX-3307/epic-workstream-kit-work-in-milestones-to-a-checked-done-as-a-kit)). It’s one epic in three phases, and the first is a small core ([The set](#the-set)).

**Jake approved this spec on December 29, 2026.** It was first merged in [pull request 6974](https://github.com/fixpoint-labs/flow-state-dev/pull/6974). Building any piece still waits for his word. Eight security comments on 6974 are still open, and their answers may change a few decisions. No proof of concept was built. Code was read at `e327be9`. Every decision is marked **Jake** (Jake said it) or **Decided** (this spec suggested it, and Jake approved it). “You” in this text is Jake, or the person using the system.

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

The Workstream Kit is merged, and its closing check ([FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316/closure-a-pull-request-a-coding-task-opens-reaches-a-checked-done-the)) passed twice on real GitHub on December 23. But only Pull Request uses the kit, and the installed app doesn’t turn it on. Changing the shape costs least now.

## The goal

A pull request’s work item outlives the task that works on it, and closes only when GitHub says merged or closed.

| Is it the right goal? |  |
| -- | -- |
| The real need | Know where a piece of work stands, whoever or whatever is working on it |
| Smaller, and rejected | Only stop ending the workstream when a task is cancelled. The status would still sit in a session nobody is running |
| Bigger, and not this set | Linear sync, remote workers, Projects, the hosted server, and the wider planning types, like Mission, Product, Initiative and Feature, with their versions ([Decision 14](DECISIONS.md#d14)). Taking the rest of the GitHub code out of `harness-manager` is the next set ([choice D](#choice-d)) |
| Not done if | The old progress entry is still in the repo, or a plugin can’t use the three slots ([choice G](#choice-g)) |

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

A ninth run uses a second small test type, whose plan step files two issues under its own item. Both must show as proposed, and neither may become defined by itself while the type says to wait for you. Its orchestrator must be refused when it tries to add an item somewhere else, and the chief of staff must be able to. Another kit adds a line of instructions and a milestone to Issue. Both must work on a new issue, and it must not close before the added milestone is met. When that kit is removed while an issue is at its milestone, the issue must ask where to go on. Two plugins listen for completed items, one for issues only and one for any type. Closing an issue must run both, and merging a pull request only the second. A kit that tries to replace one of Issue’s own milestones must be refused at startup. A criteria change that’s easy to undo must go on and tell you, and one that’s hard to undo must wait for you.

**Decided, a change you ask for on an open pull request:** its rounds have run out when you ask the chief of staff for a change that alters the goal. The coding task must hear it once and push, while the old goal still counts. When you confirm the new goal, the item must hold exactly the text you saw, the count of rounds must start again, and the latest commit must be reviewed against it. The old goal must stay when you say no, when the chief of staff or the orchestrator tries to write a goal without your yes, when someone else in the org answers for you, and when the goal changed while the new one waited. A run that calls the app as you is left to [FIX-3096](https://linear.app/fixpoint-labs/issue/FIX-3096/a-coding-runs-sandbox-cant-reach-its-host-apps-own-port), so this check doesn’t cover it.

**Folded in from [FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316/closure-a-pull-request-a-coding-task-opens-reaches-a-checked-done-the),** the Workstream Kit’s closing check. It passed with the old code and a scripted reviewer, so the same cases have to pass again here, on the same commit:

* **Setup:** Teammates is packed and installed outside the workspace, and runs against a scratch GitHub repository. It passes twice, the second time on another repository, with a different finding and a different note from you.
* **The coding task hears each thing once:** a review’s findings and a failed check, both through GitHub.
* **A second pull request from the same task** gets its own item. A repeated event creates nothing new.
* **A reviewer that always leaves a P1:** you’re asked after round five, also when the orchestrator was stopped and started again on the way, and your answer reaches the coding task once. You can allow one more round, or stop the reviews, which leaves the item open. Nobody else can answer for you.
* **Nobody is asked to accept the work** while its pull request is open.
* **Another person in the org** can read the item at each milestone, but can’t move a milestone on an item they don’t hold. Someone in another org is refused, the same way as for an item that doesn’t exist.
* **An early finish is refused:** trying to mark the item merged before GitHub says so must fail, for a person too. With the code changed so that it does go through, the check itself must fail.

**Decided, phase 2 runs these cases first,** because that’s when reviews and rounds arrive. Piece 10 runs them again at the end. The old check was never merged. It’s on the branch `fix-3316-closure`, on top of the reviewer plugin’s build, so piece 6 adapts it to items and adds it to `goals/`.

**Taken over from [FIX-3353](https://linear.app/fixpoint-labs/issue/FIX-3353/teammates-turns-the-pull-request-workstream-on-for-the-installed-app),** the reviewer plugin’s own check, with one GitHub account and no list of trusted reviewers. It has passed with a real model on a scripted GitHub, but not yet on real GitHub:

* **A real review:** a planted defect in the first commit is named with its file, line and priority. The coding task fixes it, and the next commit gets a review of its own.
* **Text in the change is only data:** a planted line that tells the reviewer to approve changes nothing.
* **A review that can’t run:** with the model key removed, nothing is posted, the commit doesn’t count as reviewed, and you’re asked with the reason.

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
| 2 | **Work items:** types and their fields, the shared record with its status, the links between items, the write functions, the one set of item tools with its limits, and the work item flow (Decisions [2](DECISIONS.md#d2), [3](DECISIONS.md#d3) and [14](DECISIONS.md#d14)) | Its phase 1 part: nothing. The rest: 1 |
| 3 | **Orchestrator:** the workstream flow, reworked into one flow that runs every type. It holds an item, takes its instructions and its blocks for acceptance, judging and planning from the type, and acts on your words with its tools. It gets its tasks from a small board of its own ([Decision 3](DECISIONS.md#d3)). The old progress entry is deleted here | 2 |
| 4 | **Issue:** the first type that people plan. It brings written criteria, a model as the judge, checked goals, changing criteria, a plan step, and the block that decides when to involve you (Decisions [6](DECISIONS.md#d6), [8](DECISIONS.md#d8), [9](DECISIONS.md#d9), [12](DECISIONS.md#d12) and [15](DECISIONS.md#d15)). Its work goes out as ordinary tasks through Workforce, so the GitHub code has to leave Workforce first ([Decision 11](DECISIONS.md#d11)) | 3, 5 |
| 5 | **GitHub kit:** the GitHub code in Workforce moves to a kit of its own, which plugs into Workforce through a slot it already has. What it does stays the same ([Decision 11](DECISIONS.md#d11)). The old Pull Request workstream isn’t moved. It’s deleted, along with the “cancel ends it” call | Nothing in this set |
| 6 | **Pull Request:** a type in the GitHub kit. Its item starts when a task records the pull request or GitHub reports it ([Decision 7](DECISIONS.md#d7)). It takes over the reviewer plugin’s work ([FIX-3353](https://linear.app/fixpoint-labs/issue/FIX-3353/teammates-turns-the-pull-request-workstream-on-for-the-installed-app)): it reads the diff, asks each reviewer and posts one review ([Decision 14](DECISIONS.md#d14)) | Its phase 1 part: 5, and 2’s phase 1 part. The rest: 3 |
| 7 | **Teammates:** shows items, who holds each one, a way to start an issue, a way to take an item over, and the Observed filter | Its phase 1 part: 6’s phase 1 part. The rest: 4 and 6 |
| 8 | **Workgroups:** an item’s workers can talk to each other. It brings roles on a type, picking who fills them, closing a workgroup with its item, and showing its messages on the item’s page ([Decision 13](DECISIONS.md#d13)) | 4, 7 |
| 9 | **Plugins (required):** three slots for other kits: acting when an item completes, adding instructions to a type, and adding a milestone to a type. It also brings notices that don’t stop the work (Decisions [14](DECISIONS.md#d14) and [15](DECISIONS.md#d15)) | 7 |
| 10 | **Closure (required):** runs the check above, including what [FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316/closure-a-pull-request-a-coding-task-opens-reaches-a-checked-done-the) would have covered | All of them |

**What each piece waits for:**

```mermaid
flowchart LR
  subgraph one["Phase 1 · Core"]
    P2a["2 · Shared record"] --> P6a["6 · One item per pull request"]
    P5["5 · GitHub kit"] --> P6a
    P6a --> P7a["7 · Task screen"]
  end
  subgraph two["Phase 2 · Planned work"]
    P1["1 · Edges"] --> P2b["2 · The rest"]
    P2b --> P3["3 · Orchestrator"]
    P3 --> P4["4 · Issue"]
    P3 --> P6b["6 · The rest"]
    P4 --> P7b["7 · The rest"]
    P6b --> P7b
  end
  subgraph three["Phase 3 · Plugins and workgroups"]
    P8["8 · Workgroups"] --> P10["10 · Closure · required"]
    P9["9 · Plugins · required"] --> P10
  end
  one --> two --> three
```

Closure waits for every piece. Phase 1’s parts are filed and have specs: [FIX-3481](../../issues/FIX-3481/SPEC.md) (2’s part), [FIX-3482](../../issues/FIX-3482/SPEC.md) (5), [FIX-3483](../../issues/FIX-3483/SPEC.md) (6’s part) and [FIX-3484](../../issues/FIX-3484/SPEC.md) (7’s part). Phase 2’s are too: FIX-3534 (1, a small fix with no spec of its own), [FIX-3535](../../issues/FIX-3535/SPEC.md) (the rest of 2), [FIX-3536](../../issues/FIX-3536/SPEC.md) (3), [FIX-3537](../../issues/FIX-3537/SPEC.md) (4), [FIX-3538](../../issues/FIX-3538/SPEC.md) (the rest of 6) and [FIX-3539](../../issues/FIX-3539/SPEC.md) (the rest of 7). Phase 3’s aren’t filed.

**Issue and Pull Request don’t wait for each other.** Either can be built first, and a pull request’s item never needs an issue. A pull request taking its issue’s goal is added by whichever piece lands second.

**The set is one epic, built in three phases.** **Jake:** the core is phase 1, and it’s finished before anything else starts. The epic keeps every phase in view. **Decided:** what each phase holds.

| Phase | What it gives you | Pieces | Done when |
| -- | -- | -- | -- |
| **1. Core** | The task screen shows a pull request’s item, and the item outlives the task. It goes out with the Teammates release, which waits for it | 2, 6 and 7 in part, and all of 5 | The core’s own check below passes |
| **2. Planned work** | An orchestrator runs each item. Issues can be planned, and pull requests get their reviews | 1, 3 and 4, and the rest of 2, 6 and 7 | The goal’s first seven runs pass, with a goal change you confirm, what’s folded in from the Workstream Kit’s closing check and taken over from the reviewer plugin |
| **3. Plugins and workgroups** | Plugins can add to a type, and an item’s workers can talk to each other | 8, 9 and 10 | Everything under The goal passes on one commit, which is piece 10 |

Three pieces are split between phases 1 and 2:

| Piece | Phase 1 | Phase 2 |
| -- | -- | -- |
| 2. Work items | The type, and the record with its status, its outcome and who it’s for. What GitHub last said about the pull request: title, state, checks and reviews. The write functions, and a small work item flow | Each task’s link to its item. Goals, criteria, milestones and rounds, a holder, planning statuses, links between items, custom fields, and the item tools |
| 6. Pull Request | One item for each pull request that a task records. It outlives the task, and closes when GitHub says merged or closed. A task that delivers to a local branch gets none | Reviews that start by themselves, the reviewer slot, and pull requests that none of our tasks recorded |
| 7. Teammates | The badge and the pull request panel on the task screen | The list of items, starting an issue, taking an item over, and the Observed filter |

### Phase 1, the core

**Why the core needs no orchestrator:** the acceptance check belongs to the type, and the flow runs it when nobody holds the item ([Decision 6](DECISIONS.md#d6)). In the core, nobody ever does. I checked this by reading `661f656`, and ran nothing.

* **Making the item:** a coding run already calls the app once for each new pull request it records, and again when a later run of the same session starts. The GitHub kit makes or finds the item there. One that was already merged or closed when it was recorded gets its item too, closed from the start. Today’s code skips those.
* **What it saves as the status:** only “in progress”. Whether an item is done follows from its outcome, merged or closed, and opening it again clears that. Cancelled has a field of its own, which nothing in phase 1 sets. So phase 2 can add its statuses without rewriting an item that’s already saved.
* **Hearing about it:** the item has a follow of its own that names no task, so cancelling a task doesn’t touch it. A follow has to name a session that listens and a person whose GitHub access it uses. So the flow keeps one small session for each item, and the item keeps who it’s for. That session only listens. It never holds a conversation, and no screen in Teammates lists it. In phase 2 the orchestrator doesn’t reuse it ([Decision 3](DECISIONS.md#d3)).
* **Looking again:** one step reads GitHub, saves what it says, and runs the acceptance check. It runs when GitHub reports something, when you press Refresh, and when you open the panel. That last one also catches a closed pull request that was opened again. Following ends at the close, so nothing else would notice.
* **What the panel reads:** a view on the work item flow. It finds the item from the repository and the number, so it doesn’t need the list of items. Two tasks on one pull request then show the same item. Today each run session keeps its own copy, a cancelled task shows no badge, and no checks or reviews are shown. The *Pull Requests* tab and the cards keep reading those copies until phase 2 brings the list ([FIX-3484, D3](../../issues/FIX-3484/DECISIONS.md#d3)).
* **A second task counts** once it has work of its own on the pull request, because that’s when its run records it.
* **A task that delivers to a local branch** gets no item and no badge, because there’s no pull request to follow. If a run records one for that branch later, the item is made then.
* **Review comments don’t change.** Coding tasks keep getting them on their own pull requests, as they do today.

**The old workstream code in phase 1:** the shipped app never turns it on, so no old progress entries are written and there’s nothing to move over. But Workforce installs the old package, so publishing Workforce would publish that too. If the GitHub kit took the old Pull Request workstream along, it would do the same. So piece 5 deletes that part, with Teammates’ setting for it, and keeps only the code that reads checks. The old package stays in the repo until piece 3 has taken what it needs. Nothing keeps it off npm today, because a release publishes every package that isn’t marked private. So piece 5 does the first two of these in one change, and the third in the release’s docs pass, because the repo’s checks keep public docs out of code changes:

* **Marks the old package private,** and adds it to the list of packages that the release check keeps off npm.
* **Removes it from what Workforce and Teammates depend on.** A published package can’t be installed if it needs one that isn’t published.
* **Takes its page out of the public docs,** along with the links to it, because nobody could install what the page describes.

**The core is done when all of these work in Teammates:**

1. A task opens a pull request. Its item shows on the task screen, with its checks and reviews.
2. A second task, in another session, works on the same pull request. Both tasks show the same item.
3. You cancel both tasks. The item stays open, and a new check result still reaches it.
4. You merge on GitHub, and the item closes as merged. A second pull request, closed without merging, closes as closed, and opens again when it’s reopened on GitHub.

Steps 1 to 3 must fail on `661f656`. Step 4’s merge partly works there already, because a cancelled task’s follow still hears the merge or the close.

**The order inside phase 1:**

| When | What |
| -- | -- |
| Once Jake approves this spec | 2’s part |
| Once the release’s work on where coding tasks land is in, and its package rename too | 5, then 6’s part. Piece 5 changes files in the package that gets renamed |
| With the release’s new task screen | 7’s part. If the core is late, the badge opens GitHub until the panel is ready |

Where phase 1 and the release’s other work touch the same code, the other work goes first.

### Phases 2 and 3

Neither starts before phase 1 is done.

* **Phase 2:** 1, then the rest of 2, then 3. After that, 4 and the rest of 6 in either order, and then the rest of 7.
* **Phase 3:** 8 and 9 don’t wait for each other. 10 comes last.

**Plugins come late, but the epic isn’t done without them.** **Jake:** the core ships first, before plugins can add anything to a work item. Plugins stay in phase 3, and the epic isn’t done until they work ([choice G](#choice-g)). Pieces 2 and 3 read a type’s settings in one place, so that plugins can add to them later without rework.

**Second proof, after this epic:** a Linear issue worked by Claude Cloud. It needs the hosted server, so it isn’t part of done here.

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
| A reviewer slot on Pull Request | Merging the reviewer plugin ([FIX-3353](https://linear.app/fixpoint-labs/issue/FIX-3353/teammates-turns-the-pull-request-workstream-on-for-the-installed-app)) first | It would switch on the Workstream Kit, which this set replaces |
| Fields on a type, and a slot to add to one | A new type for each variation | A bug and an enhancement go through the same steps, and other kits need to add instructions and milestones of their own |
| A block that decides when to involve you | One rule for every type, or always asking | How much you’re needed differs by type, and always asking holds up the work |

**Removes:** `workstream-progress`, `rollupWorkstreams` (nothing outside its package calls it), `endTaskWorkstreams`, `defineWorkstream` (`defineWorkItemType` takes its place), and the `merged` milestone.

**Net:** one package more than today. `packages/workstreams` becomes `packages/work-items`, holding types, items, the orchestrator and Issue. It takes two steps: phase 1 adds the new package, and piece 3 deletes the old one. `packages/github` is new, but it starts as about 2,700 lines moved out of Workforce. Core changes in one small place.

## Jake’s choices, all settled

<a id="choice-a"></a>

### A. Settled: what a pull request does after its third review

**Jake:** it gets more rounds only for a P0 or P1. With only P2s or lower left, it moves on. If a P0 or P1 is still there after round five, you’re asked.

The reviewer has already set the priorities, so this block is plain code and calls no model. A real problem that the reviewer marked P2 can go through without another review, but it’s still listed on the item and on GitHub.

<a id="choice-b"></a>

### B. Settled: the Workstream Kit’s closing check (FIX-3316) is folded in

**Jake:** fold it in. He said so on Dec 27, and again on Dec 29 when the Workstream Kit’s epic closed. Its cases are now part of this set’s closing check ([The goal](#the-goal)).

It had already passed twice on real GitHub, on December 23, so [FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316/closure-a-pull-request-a-coding-task-opens-reaches-a-checked-done-the) is done. Those runs prove the old review loop, not the new one. A real reviewer on real GitHub hasn’t passed yet, and that part comes from [FIX-3353](https://linear.app/fixpoint-labs/issue/FIX-3353/teammates-turns-the-pull-request-workstream-on-for-the-installed-app).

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
5. **What other kits can add to a type:** instructions and milestones. On Dec 28, Jake moved fields, tools, planning blocks and roles to a later set ([Decision 14](DECISIONS.md#d14)).
6. **When you’re asked:** steps that are hard to undo wait for you. Easy ones go on, and you’re told if they matter ([Decision 15](DECISIONS.md#d15)).
7. **When rounds run out:** the item waits for you, unless its type says otherwise ([Decision 10](DECISIONS.md#d10)).
8. **Outside pull requests:** they sit under Observed until someone starts them, and drafts get no automatic review ([Decision 7](DECISIONS.md#d7)).
9. **Workgroups:** roles filled from workers you already have, with no hiring in this set. On Dec 28, Jake moved workers that a plugin ships to a later set ([Decision 13](DECISIONS.md#d13)).

<a id="choice-g"></a>

### G. Settled: plugins are part of this set

**Jake:** the feature doesn’t ship if plugins can’t add to it. That part can be built near the end, and so can workgroups and notices. On Dec 28, he also cut what plugins get to three slots: when an item completes, instructions, and milestones. On Dec 29, he settled that the core ships first: plugins hold up the end of the epic, not phase 1.

So Plugins is a piece of its own, in phase 3, and the closing check needs it ([Decision 14](DECISIONS.md#d14)). The reviews of this draft suggested moving all of it to a later set. The three slots stay, because without them only our own code could extend a type.

## Related work

| Work | State on Dec 29 | What this does to it |
| -- | -- | -- |
| [FIX-3311](https://linear.app/fixpoint-labs/issue/FIX-3311/workgroups-a-workstreams-members-talk-through-their-own-workstream), workgroups | Done | Keeps the board, fixed members and questions between workers (D1). Changes D2: it belongs to the item, not the workstream, and it can close ([Decision 13](DECISIONS.md#d13)) |
| [FIX-3307](https://linear.app/fixpoint-labs/issue/FIX-3307/epic-workstream-kit-work-in-milestones-to-a-checked-done-as-a-kit), Workstream Kit | Done | Isn’t adopted by itself, and nothing new is built on it. **Decided:** the orchestrator reuses its code for milestones, verdicts and judges (piece 3), and the kit is then deleted. Its per-session progress entry (ER-5) and one per session rule (ER-6) are replaced. Changes ER-3: a cancelled or failed task lets go of the item |
| [FIX-3353](https://linear.app/fixpoint-labs/issue/FIX-3353/teammates-turns-the-pull-request-workstream-on-for-the-installed-app), reviewer plugin | On hold, and part of this epic since Dec 29 | Pull Request takes its work over (piece 6, [Decision 14](DECISIONS.md#d14)). Its spec (6797) and build (6914) don’t merge |
| [FIX-3279](https://linear.app/fixpoint-labs/issue/FIX-3279/teammates-a-workstreams-tab-with-its-own-pins-once-workers-have), Workstreams tab | Backlog | Becomes the list of work items, by type. It may no longer need to wait for worker classes |
| [FIX-3361](https://linear.app/fixpoint-labs/issue/FIX-3361/workforce-temporary-workers-that-belong-to-a-workstream-or-workgroup), temporary workers | Backlog | “Ends with its workstream” becomes “ends when the item closes”. [Decision 13](DECISIONS.md#d13) answers its question about when a workgroup closes, and leaves hiring for one item to it |
| [FIX-3383](https://linear.app/fixpoint-labs/issue/FIX-3383/my-work-plugin-was-the-office-the-work-you-hand-your-team-in-one-place), My Work plugin | In review | No change, and the *Work* screen doesn’t replace it. It lists what you asked for, and shows an item’s question under *Needs you* ([FIX-3539, D3](../../issues/FIX-3539/DECISIONS.md#d3)) |
| [FIX-3406](https://linear.app/fixpoint-labs/issue/FIX-3406/runbooks-plugin-a-repeated-process-that-runs-in-order-waits-for), Runbooks plugin | In review | Stays separate: an ordered list written by people, with no judges |
| [FIX-3312](https://linear.app/fixpoint-labs/issue/FIX-3312/decide-whether-projects-leave-workforce-or-go-away), Projects | Done | Not a dependency. An item has no project field until Projects is reworked |

## To settle in the pieces’ own specs

**Phase 2’s are settled,** in the decisions of [FIX-3535](../../issues/FIX-3535/DECISIONS.md) (a task’s link, the words), [FIX-3536](../../issues/FIX-3536/DECISIONS.md) (a type’s tools, hearing that a task ended, messaging another orchestrator), [FIX-3537](../../issues/FIX-3537/DECISIONS.md) (confirming a goal, priority) and [FIX-3538](../../issues/FIX-3538/DECISIONS.md) (what moves over, a failed coding task). The Inbox reads questions from the items and not from the board ([FIX-3539, D1](../../issues/FIX-3539/DECISIONS.md#d1)). Notices are still piece 9’s.

* **How a type’s tools get their storage (piece 3).** The shared flow picks a type’s tools when a turn runs, but storage is declared when the flow is built. So the flow has to collect it first, from every installed type.
* **Which code moves over from the reviewer’s build (piece 6).** Reading the diff, combining the findings, posting the review and recognizing our own reviews look reusable. I read that code but didn’t run it.
* **What the orchestrator hears when the coding task fails (piece 6).** The item stays open, but nobody is left to push fixes, so it should ask you.
* **How an orchestrator hears that a hired worker’s task has ended (piece 4).** Today the ending reaches only the conversation that filed the task. Issue’s orchestrator needs to hear it too. Piece 8 needs the same for tasks in a workgroup.
* **How a run writes the item’s link on its task (piece 2).** The task sits on the conversation’s board, and the run has a session of its own. I haven’t traced that write. The screen doesn’t need it, because it finds the item from the pull request.
* **What the panel says about reviews (piece 6). Settled:** what each reviewer last said, and whether it was about the latest commit ([FIX-3483, D1](../../issues/FIX-3483/DECISIONS.md#d1)).
* **How the GitHub kit plugs into the harness kit (piece 5). Settled:** it doesn’t. The app passes GitHub’s parts to the two options, as it does today ([FIX-3482, D2](../../issues/FIX-3482/DECISIONS.md#d2)). Workforce needs no new slot, and its shared helpers are named there.
* **How Teammates reads the orchestrators’ board (piece 7).** Questions from it have to reach the Inbox too. I haven’t traced that part fully.
* **How a notice or a flag reaches you without stopping the work (piece 9).** Teammates’ Inbox lists only things that wait on you, and today’s way to ask you makes the workstream wait. Both need another place, such as a line in the orchestrator’s conversation.
* **The word “goal” (piece 2).** A task already has a `goal` field that holds its whole brief. A work item’s goal is a sentence or two, so the glossary should tell them apart.
* **How an orchestrator messages another one, or the chief of staff (piece 3).** I haven’t traced how such a message reaches the other’s next turn.
* **How you confirm a goal (piece 4).** The engine can already ask a person for a yes and wait, and it refuses an answer from another user. The tool that changes the trusted GitHub reviewers asks for an exact change that way. Piece 4 needs only part of it: show the exact change, write it after your yes, and refuse it if the goal has moved. The gap that [Decision 9](DECISIONS.md#d9) names stays until [FIX-3096](https://linear.app/fixpoint-labs/issue/FIX-3096/a-coding-runs-sandbox-cant-reach-its-host-apps-own-port) is built, and piece 4 doesn’t close it. An orchestrator can’t stop for your answer either, because reviews go on meanwhile. I haven’t traced how the question works from its session.
* **How an item’s priority orders its tasks (piece 4).** A task already has a priority of its own, as a number where the highest goes first. P0 to P3 has to map onto that.
* **Words (piece 2).** Add Work item and Orchestrator to the glossary, and retire Workstream. Workgroup’s entry changes too, since it’s defined by the workstream’s session today. You said people may never need that word.

Epic · [FIX-3435](https://linear.app/fixpoint-labs/issue/FIX-3435) · ten pieces, phases 1 and 2 filed
