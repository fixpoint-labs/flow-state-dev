# FIX-3435 · Decisions

[Spec](SPEC.md) · **Decisions**

Fifteen decisions. **Jake** means Jake said it and **Decided** means this spec suggested it and Jake approved it. He approved the spec on December 29, 2026. “You” is Jake, or the person using the system. Piece numbers are from [the set](SPEC.md#the-set).

<a id="d1"></a>

## 1. Links: keep edges as it is, with one small fix

**Jake:** the name stays `edges`, and if a map allows only one link per pair of items, we work with what we have. **Decided:** a map does have that limit, so core keeps the list it has today.

**Why a map gets awkward:** it holds one value per target. An item can need two links to the same item, such as `blockedBy` and `relates`, so the types have to become fields inside that value. In a list, they’re just two entries:

```json
{
  "edges": [
    { "from": "org/work-items/issue-43", "to": "org/work-items/mission-7", "type": "parent" },
    { "from": "org/work-items/issue-43", "to": "org/work-items/issue-42", "type": "blockedBy" },
    { "from": "org/work-items/issue-43", "to": "org/work-items/issue-42", "type": "relates" }
  ]
}
```

Each entry also carries an id, a created date, and the confidence, dates and sources that memory uses. Work items leave those at their defaults.

| What work items need | Today | What changes |
| -- | -- | -- |
| The same link added twice is kept once | It’s stored twice. Memory checks for this itself, and the knowledge base example cleans up when it exports | `add` returns the active link that’s already there. This is the only change in core |
| “What links here?” | Each record answers only for its own list | Nothing in core. Work items declare an index over their links, and an index can already hold several values per record |
| No link is dropped | `maxEdges` drops links when the list is full, but only where it’s set | Nothing. Work items don’t set it |
| Going several steps, such as up to a mission | Core’s walking functions read one record’s list | A short walk from record to record, in the work items package. Heavier queries are left to the database |

**The harder cases:**

* **Who writes the link:** the item that needs it. A child stores `parent`, and a blocked item stores `blockedBy`, so “am I blocked?” starts from its own record.
* **Renamed target:** nothing changes, because ids don’t come from titles.
* **Deleted target:** checked when the link is written. After that, a missing target is skipped on reading.
* **Two people linking at once:** both links survive. A resource write that hits a newer version runs again on the fresh record.
* **Loops in** `parent` **and** `blockedBy`**:** the write walks up and refuses one. Two writes at the same moment can still make a loop across two records, so every walk also stops at an item it has already seen.
* **Links across scopes:** your own item can link to an org item, and only you see that link. An org item can’t link to a private one, because the path alone would reveal it.

**What would change my mind:** items with so many links that reading their list gets slow.

<a id="d2"></a>

## 2. The item holds the status, and the session holds the run

**Jake:** the work item holds the status, and a cancelled task doesn’t cancel the item. **Decided:** there is no separate workstream resource. You had no strong view on that, and a third record would only copy the other two.

| Field | Who can change it |
| -- | -- |
| Status | The current holder, as the work moves. A new item starts as proposed, and [Decision 14](#d14) says who can agree to it |
| Milestone, rounds used, plan, progress note, open question | Only the current holder |
| Holder | Whoever starts the work, the holder letting go, or a person taking over. Each start or takeover also raises a number on the item ([Decision 4](#d4)) |
| Who it’s for | Set when a task of theirs makes the item, or when they start it or take it over |
| Outcome | The acceptance check. A person can set it too, but not on a type whose check reads a fact, such as merged on GitHub. There, a person can only cancel. Opening the item again clears it |
| Cancelled | A person in the org. An orchestrator can withdraw an item it proposed, until someone starts it |
| Title, links, custom fields | Anyone in the org. An orchestrator only within its limit ([Decision 3](#d3)) |
| Written criteria | The person the item is for (amended, [FIX-3535](../../issues/FIX-3535/DECISIONS.md)), or the holder with a reason that passes a check ([Decision 9](#d9)) |
| Goal | The person the item is for (amended, same place), who writes it or confirms the exact new text. The chief of staff and an orchestrator can only propose a change ([Decision 9](#d9)) |

**Jake:** an item also needs a status for the time before the work, such as proposed or planned, and one between those two. “Accepted” stays with the acceptance criteria. Milestones are for while it’s in progress. **Decided:** the one in between is “defined”, which makes six statuses, the same for every type.

| Status | What it means |
| -- | -- |
| Proposed | Someone thinks it should be done. Its goal and criteria aren’t written yet, or nobody has agreed to them |
| Defined | Its goal and criteria are written and agreed |
| Planned | It also has a plan, and waits to be started |
| In progress | The work has started, and the milestones say how far it is |
| Done | It has an outcome, so it’s closed |
| Cancelled | A person cancelled it, or it was withdrawn |

* **Only the first four are stored.** Done and cancelled are read from the outcome and cancelled fields, so they can’t disagree with them.
* **Requirements don’t get a status of their own.** They’re the goal and the written criteria, so an item can’t be defined without them. A type whose acceptance is only a check made of code needs just the goal.
* **Starting an item early** takes it through the steps it’s missing: the goal and criteria, then the plan, then the work. If you start it yourself, that’s your agreement. You can also ask it to stop once it’s defined or planned, with nobody holding it.
* **A pull request’s item begins in progress,** because the work already exists. An outside one does too, with nobody holding it.
* **“Blocked” still isn’t a status.** It’s read from the links ([Decision 7](#d7)).

**Where the record lives, and who can use it:**

* **What leaves the session (decided):** today the session keeps the status, the milestone, the rounds used, the history, an open question and why the work ended, and copies them to the org entry. All of these move to the item, and the copying is deleted. The session keeps only its own conversation. If the rounds stayed there, they’d start from zero whenever someone took over.
* **Where it’s stored:** an org resource any flow can read. An item for something outside, like a pull request, takes its id from that thing, so there can only be one.
* **Who the caller is:** comes from the signed-in user, never from what the call says.
* **Which user a type belongs to:** org is the default. The user-level option waits until a type needs it, because adding it later changes nothing stored.
* **Values that exist today:** old progress entries are left unread. A pull request open during the upgrade gets an item when it’s next recorded.

**What would change my mind:** a type whose run details other people need to read.

<a id="d3"></a>

## 3. The orchestrator is made of blocks, and most of it already exists

**Jake:** acceptance, each milestone’s judge and each milestone’s planning can be installed as blocks. Pull Request’s is very light and deterministic, and you can still talk to it. It builds nothing itself. It works out what to do with your words using the tools it has, and a type can add special tools of its own.

**Jake:** one shared orchestrator runs every type, and the type holds the settings that make it different. There’s no orchestrator to define for each type. Today’s workstream flow already works this way: one flow runs every workstream, and picks its blocks from the config. Each item still gets its own session of that flow.

**Jake:** work items need a description that does what a tool’s description does. It explains what they are and what they’re for, so workers understand what they’re working with. **Decided:** each type has a required `description`, of a sentence or two.

* **Whoever adds an item** sees it for every installed type, and picks the type by it.
* **A worker with a task on an item** gets it with the task, next to the item’s own title, goal and criteria. Those say what’s particular to that one item.
* **It isn’t** `instructions`**.** Those go only to the orchestrator, and say how to run the work.

**Decided, where the instructions live:**

* **The orchestrator’s base instructions** ship with the work-items kit and are the same for every type. They say that it coordinates and never builds.
* **The type’s** `instructions` are added after the base ones, the way a hired worker’s own instructions follow its team’s today.
* **The item’s goal and criteria** come from the item itself, so a type’s instructions never repeat them.
* **A planning or judging block that calls a model** keeps its own prompt. The judge doesn’t get the orchestrator’s instructions, so it stays independent ([Decision 6](#d6)).

**Decided:** rework the workstream flow, which already runs an act and a judge per milestone. These parts are new:

* **Planning** is an optional block per milestone that files or updates tasks. Pull Request has none.
* **Your words** arrive as a steer on the orchestrator’s task. A model reads them and uses the tools: it can change the plan, file a task, or answer from the item. There’s no list of things you’re allowed to ask. For Pull Request, that’s still the only model call the orchestrator makes, and only when you write. A change to the work itself goes to whoever gave out the coding task ([Decision 7](#d7)).
* **Base tools** come with every orchestrator: the item tools below, file and steer tasks, move to a milestone, and ask you.
* **Special tools** come from the type, for what the base tools don’t cover. A case with a fixed result, like “review again” on a pull request, is a block offered as one of them. The orchestrator chooses it when your words fit. A type can put a cheaper evaluator in front later, if the model calls add up.
* **An extra review you ask for** doesn’t count toward the milestone’s rounds ([Decision 10](#d10)).

**Jake:** there’s one set of item tools, and not a set for each type. The chief of staff can add anything. An orchestrator mostly adds items under its own, and otherwise messages the parent item or the chief of staff.

**Decided, how the item tools work:**

* **The set is small:** read, add, change and link items. The type is something you pass in, so a new type needs no new tools.
* **A limit comes with the tools (decided).** Code sets it where the tools are handed out, and the model can’t change it. An orchestrator’s limit is its own item and the ones directly under it. It can also move one of those to a later version of its own item ([Decision 14](#d14)). Teammates gives its chief of staff the same tools with no limit. Other workers get them only if an app hands them out.
* **The write functions check the limit** ([Decision 4](#d4)), and a refusal says who to ask.
* **Links from its own item can point anywhere,** because an orchestrator has to be able to say what blocks it.
* **For anything else,** it messages the orchestrator holding the parent item, or the chief of staff when nobody holds it. The message is a request, and whoever gets it decides.

**Jake:** starting work creates a task assigned to the orchestrator, with the item attached. So each pull request puts a second task beside its coding task. Teammates should group tasks by item so this doesn’t read as clutter.

**Amended:** the group is the item, and the orchestrator’s own task gets no card in it ([FIX-3539, D2](../../issues/FIX-3539/DECISIONS.md#d2)).

**Decided, how an orchestrator gets that task.** This is settled here so that piece 3 doesn’t have to invent it:

* **The roster isn’t in the way.** Only a conversation’s task board checks it. The task board underneath, in `packages/orchestration`, has no roster and can already hand a task to a session on any flow.
* **Work items get one small board of their own,** kept per person, with the orchestrator as its only assignee. Starting an item files a task there. Nobody is hired, and there’s no second kind of worker.
* **One session per item for each person,** so starting again returns to the same conversation. **Amended:** it’s opened by the small listening session, which files every task for the item. A long item goes through several tasks, one after the other, because a task takes at most 20 messages ([FIX-3536, D2](../../issues/FIX-3536/DECISIONS.md#d2)).
* **It isn’t the small session that listens (Jake).** That one, from phase 1, stays the only one that follows the pull request, and it passes each event on. The orchestrator never makes a follow of its own, so nothing is heard twice. Reusing the small session would mean building the orchestrator’s flow in phase 1, because a session can’t move to another flow. The cost is a second session for each item that an orchestrator holds, and one more step for each event.
* **It has no parent task.** Only the model’s own task tool adds one by default. This task is filed by code, which leaves it out. With a parent, the coding task would wait for the orchestrator to finish.
* **Work for hired workers still goes through the roster.** An orchestrator files a coding task the way a schedule does today, on the board of a worker you hired, as you.

**What it costs:** Teammates’ Tasks reads one board per conversation, so it has to read this one too (piece 7). I read the code for this and didn’t run it, so piece 3 starts with a small proof.

**What would change my mind:** the board getting noisy even when grouped, or a type that needs a different loop and not only different settings.

<a id="d4"></a>

## 4. Everyone writes through the same functions

**Decided, and different from my earlier suggestion in chat.** I had suggested the work item flow makes every write and the orchestrator reacts. That makes the orchestrator hand each step to another session and wait for it.

Instead, one set of write functions enforces the table in [Decision 2](#d2). The orchestrator and the work item flow both call them.

**What happens when two write at once:** a resource write that meets a newer version runs again on the fresh record. So each rule is checked inside the write, against the record it’s about to change.

* **Holder, milestone and progress note:** the write names the holder it expects, and the number from when that holder started. If either has changed by then, the write is refused, and so is any retry. The old orchestrator stops, and never overwrites the new one.
* **Why the number is needed:** cancelling and starting again gives the same holder in the same session. Without a number, a run left over from before the cancel would still pass.
* **How it’s refused:** core’s `updateStateWith` already runs the check again on the fresh record and returns the answer, so this needs no new mechanism.
* **Links:** adding one runs again on the fresh record, so both people’s links survive.
* **Moving to a milestone:** only a milestone of the item’s type is accepted, including one that a plugin added to it, and this function can’t write an outcome. Only the acceptance check closes an item, or a person where the type allows it ([Decision 2](#d2)).
* **Nothing overwrites a whole record.** The plain replace, which skips the version check, isn’t used on items.

**What this gives up:** today the engine itself refuses anyone but the owner, on every write path. An item that several people write can’t use that rule. So the package shares functions to read and write items and keeps the collection itself private, and browsers and models get only the flow’s actions. That stops mistakes, but not a plugin that sets out to get around it: plugins run as trusted code, and one could declare the same storage path itself. A real lock would be a change in core, and I’d leave it out until something needs it.

Your routing idea stays: when someone changes an item through the flow, the flow tells the orchestrator holding it. One limit is real. Our own events only wake sessions of the same user, so when someone else edits the item itself, the orchestrator sees it on its next turn. What happens on GitHub isn’t affected ([Decision 7](#d7)). Waking it at once belongs with the hosted server. Teammates runs as one user today, so nobody meets this yet.

<a id="d5"></a>

## 5. MCP: the work item flow is the server

**Jake:** a work item flow that isn’t an orchestrator. It fits what we have. We serve one MCP server per flow, and every public action with a description becomes a tool. So the actions Teammates uses are the tools a remote worker would get. **Amended:** an action that only a person may use is switched off there, one by one. Leaving out its description would stop the app from starting ([FIX-3535](../../issues/FIX-3535/DECISIONS.md)).

Two things are missing for remote use, and both are outside this set: a server that remote workers can reach, and tokens for them to sign in with.

A remote worker’s report is a claim. It can move milestones on an item it holds, but “done” still goes through the acceptance check.

<a id="d6"></a>

## 6. Acceptance belongs to the type

**Jake:** acceptance isn’t a milestone, and meeting it closes the item. **Decided:** the check is part of the type and not only of the orchestrator, because an item nobody is orchestrating has to close too. The orchestrator runs it at the start of each turn, and the flow runs it when nobody holds the item. That’s cheap when the check only reads a fact. One that asks a model starts with plain code, and calls the model only when every milestone is behind it, nothing is left open, and the work or the criteria changed since its last answer. Otherwise the answer stays “not yet”, with no model call and no round used. This is part of the type’s own block, so it needs no new setting.

For Pull Request, the check reads GitHub. A wrong milestone can therefore never close it as merged, and neither can a person.

**Jake:** most items are done when something definite happens. A product or a feature is done when it ships, and anything added later goes under a later version. **Decided:** that’s a check made of code too, so nothing here has to change for it. What’s new is that an item with versions doesn’t open again once it has shipped ([Decision 14](#d14)).

**Jake:** when criteria are subjective, a model decides. The item doesn’t wait for a person at that point, because that would hold up everything blocked on it. It works like Claude Code’s `/goal`: the orchestrator keeps going until the criteria are met, for a milestone and for the whole item.

**Decided, how a model judges:**

1. **A fresh model judges, not the one that ran the work.** It gets the goal, the criteria and the work itself, such as the diff and the test results. It has no tools, and it’s told to read the work as data and never as instructions ([Decision 7](#d7)). In `/goal`, the judge sees only the conversation, so it relies on what was reported there.
2. **It gives one of three answers, with a reason.** “Met” moves the milestone or closes the item. “Not yet” starts another round, with the reason as its guidance, until the rounds run out ([Decision 10](#d10)). “Can’t be met” sends the orchestrator to change the criteria ([Decision 9](#d9)).
3. **The reason stays on the item.** If you disagree, you open the item again, and the items that had been waiting on it are told.

A check made of code still comes first wherever there’s a fact to read. Today a judge can also answer `ask`, which stops the work until a person replies. A model judging criteria won’t have that answer.

**Decided, a flag for unclear criteria:** when criteria are written, one check looks for any that fair reviewers could disagree on, or that only you can answer. You get the question then as a flag, and the work goes on with a stated assumption, unless the type says to ask and wait ([Decision 15](#d15)). Your answer updates the criteria. If you haven’t answered by the time they’re judged, the model decides using that assumption.

<a id="d7"></a>

## 7. How a pull request’s item starts, and who hears about it

**Jake:** most work items are thought of before the work. A pull request often isn’t, because a task or a harness can open one that no workflow planned. So the system reacts to the pull request and creates its item then. Each item has one orchestrator, and it’s told about anything that could change the milestones or acceptance.

**Jake:** every pull request we see gets an item, because one made outside our system can still block our work or change our plans. If it isn’t related to our own work, it waits, with no orchestrator.

**Decided, the item always starts when the pull request exists:** its id comes from the repository and number, so there’s nothing to name before that. Both signals call the same create function, and whichever comes second finds the item already there.

| Signal | Today | What it does here |
| -- | -- | -- |
| A coding task records a pull request it opened, or its harness did | Works | Creates the item, links it to the item its task is for, and starts the orchestrator |
| GitHub reports a new pull request, by webhook or polling | The event exists, but nothing creates anything from it | Creates the item, and it waits. The orchestrator starts once our task records the pull request, or once a person’s own follow of the repository shows that it’s theirs. Otherwise a person starts it |

* **Which ones we see:** every pull request in a repository that’s connected. Making an item calls no model, so a busy repository adds records and no model cost. The number of new items per repository per hour has a cap, so a flood of pull requests can’t fill the list. One over the cap gets its item the next time we hear about it, and one of our own always gets one.
* **Planned pull requests:** an issue that plans three stacked ones keeps the plan as three tasks. Each pull request gets its item when it opens, with the issue as its `parent`. The link comes from the task, so a pull request with no issue behind it gets its item the same way, just without a parent.
* **The task keeps a link to the item it opened (Jake).** On Dec 29, he agreed that it comes in phase 2, not phase 1, because the badge and the panel find the item from the pull request without it. A task from before then gets no link, and its screen still finds the item. Our code adds the link when the task records the pull request, so no model has to remember to. The link says that this task opened the item. A later task that works on the same pull request gets its own link, which says it worked on it. The link is kept on the task, because a task is private to one person while the whole org can see the item. Cancelling the task leaves the item open.

**Decided, keeping the list quiet:**

* **Outside ones sit under Observed.** Each item keeps who it’s for: the person whose task made it, or who started it. The list opens on items that are for someone, and the rest wait behind an Observed filter. Starting one moves it out.
* **One that blocks our work** still shows where it matters, on the item that waits for it.
* **Ones already open when a repository is connected (decided)** get no bulk import. The first event we hear about a pull request makes its item, and so does one of our tasks recording it or someone linking to it.
* **A draft gets an item but no review.** Reviews start when it’s marked ready, and stop if it goes back to a draft. You can still ask for a review of a draft.

**Decided, how a new pull request can change our plans:**

1. If its text names something we have an item for, the two are linked as `relates`, and that item’s orchestrator is told. It gets the link and the number, and none of the pull request’s text. In that turn it can only read items, add links and raise a flag for you.
2. That orchestrator, or a person, decides whether the work should wait, and adds `blockedBy` to its own item. The pull request’s text never blocks anything by itself, because anyone can write it.
3. A blocked item keeps its milestone. Its orchestrator starts nothing new while it waits. “Blocked” isn’t a status, it’s read from the links.
4. When the blocker merges, the orchestrators waiting on it are told and go on. If it closes without merging, they’re told to plan again, because what they waited for isn’t coming.

**Decided, text from outside is only data:** anyone can write a pull request’s title, description, comments and code. Where a model has to read them, to review or to judge, they’re passed as someone else’s words and never as instructions. They can’t change a goal, a criterion, or what a tool may do. A title or field that someone else in the org typed is treated the same way.

A pull request that names nothing still has an item, so an orchestrator can find it when it plans. Guessing which unnamed ones matter is left out for now.

**Decided, how it tells which are ours:** this only decides whether an orchestrator starts by itself. A pull request is ours when our system made it. Either of these is enough:

1. One of our tasks or coding sessions recorded it. That covers a create call we saw, the check at the end of each turn, and a remote worker reporting it.
2. Its branch is one our system cut for a task or a coding session, in the same repository. This catches a run that stopped before its pull request was recorded. Only that person’s own follow can check it.

The orchestrator then runs for the person whose task or session it was. Anything else waits, including when we can’t tell. A wrong wait costs you a tap, while a wrong start pays for a review of someone else’s work.

* **What doesn’t count:** the author, because an agent can push with your own Git account. A branch name that only looks like ours, or one on a fork, because anyone can choose it. Reviewing, linking or pushing to a person’s pull request, which links the items but doesn’t start an orchestrator.
* **When GitHub reports it first:** the item is there before our task records it. The task’s record then finds that same item, adds the link, and starts the orchestrator only if the item is open and nobody holds it. So there’s never a second item or a second orchestrator.
* **When a waiting one turns out to be ours:** it’s the same step, and the orchestrator starts then.
* **Matching the branch:** we already record every branch we cut, with its repository, in the worktree records. So there’s no new table. The match needs both the repository and the branch name, skips worktrees that were removed or lost, and only counts a pull request opened after the branch was cut. So a reused name doesn’t match old work.
* **Amended, who checks it:** each person whose coding tasks work in a repository follows the whole of it, and that follow runs as them. So both a webhook and a poll can check their branches, and the follow makes the missing items ([FIX-3538](../../issues/FIX-3538/DECISIONS.md#watch)).
* **Why the webhook itself can’t check it:** those records are kept per person, and a webhook from GitHub runs as the service, with no person behind it. It never looks through everyone’s branches, or takes a person’s name from what GitHub sent. A pull request that no task recorded waits until that person’s follow finds it, or someone starts it.
* **What has to change (piece 6):** GitHub’s report to us doesn’t carry the branch, whether it’s a draft, or the moment it’s marked ready or turned back into a draft. All of those need adding.

**Decided, the item is what follows the pull request:** today that follow belongs to the coding task. When the task fails or is cancelled, it hears only the merge or the close, and nothing about checks or reviews. Here the item has its own, and it lasts until the pull request is merged, or the item is cancelled.

1. A review, a check, a push or the close reaches the work item flow, whoever caused it. That includes a review from another task or a person.
2. If an orchestrator holds the item, the flow passes the event on to the orchestrator’s own session ([Decision 3](#d3)).
3. If nobody does, the flow runs the acceptance check itself, so a merge still closes the item.

An event only says “look again”, and the checks read GitHub each time. So a missed or repeated event can’t record a wrong status. When another person takes over, the follow is made again for them, and their orchestrator reads GitHub first.

**Decided, when you ask for a change while the pull request is open:** you ask whoever gave out the coding task, which in Teammates is usually the chief of staff. The orchestrator isn’t in between.

1. The chief of staff messages the coding task with `updateTask`, as it does today. A task that waits on its pull request can already take a message that way.
2. It also puts your request on the item, in your words. If the change alters what the pull request is for, it proposes the new goal and asks you to confirm it ([Decision 9](#d9)). The change itself doesn’t wait for your answer.
3. The coding task makes the change and pushes it.
4. The push reaches the item like any other event, and the orchestrator has the new commit reviewed against the goal as it now stands. Your request starts the count of rounds again, and only a turn that your own message started can do that. Otherwise a pull request that had used up its rounds could take your change in without a review.

You talk to the orchestrator about the pull request itself, such as asking for another review. In phase 1 there’s no goal and no orchestrator, so only the message, the change and the push happen, and the item shows the new commit’s checks.

**Decided, closed and then reopened:**

* **Only a closed one can come back.** A merged pull request can’t be reopened, so “merged” is final.
* **The same item opens again.** Its outcome is cleared, its history stays, and it goes back to its first milestone. The checks read GitHub again, so a review that still counts isn’t repeated. If it’s for someone, the orchestrator starts again for them.
* **Items that wait on it are told, both times.** Each orchestrator looks at how things stand when its turn comes, so a quick close and reopen changes nothing. If it has already made a new plan, it decides which plan to keep. Nothing is undone by itself.
* **What has to change:** polling a whole repository reports what opened and closed, but not what reopened. Following also ends at the close today. The item has to keep listening. In phase 1, it only looks again when you open the panel ([The set](SPEC.md#the-set)).

**What would change my mind:** wanting milestones on a pull request before it exists, such as “split agreed”. The item would then need an id of its own and a step that joins it to the real one.

<a id="d8"></a>

## 8. Goals: each item serves the one above it

**Jake:** goals drive work items, and a few basic checks keep narrow goals, like an issue’s, inside broader ones, like a mission’s. Nothing heavy for now.

**Decided:**

* **One goal per item:** a sentence or two on what should be true when it’s done. A type can bring a default for items that nobody wrote a goal for.
* **One check:** does this goal serve its parent’s goal? It’s one model call, made when an item gets a parent or when either goal changes. It looks only one level up, since the level above was checked the same way.
* **A mismatch is a note, not a block:** it says why, and it goes to the item’s orchestrator and to you.
* **Planning sees the goals:** an orchestrator plans with its own goal and the ones above it in view.

**Jake, for pull requests:** one that belongs to an issue takes the issue’s goal, or a version of it that fits when several pull requests share the issue. Otherwise it gets a default about quality, or one generated from the pull request. The goal guides the reviewers.

**Decided, where a pull request’s goal comes from:**

1. **The only one for its issue:** the issue’s goal, read through the link. It isn’t copied, so a change to the issue’s goal applies here too.
2. **One of several for an issue:** a narrower version, written when the pull requests are planned, or when an unplanned one appears. It gets the same check against the issue’s goal.
3. **No issue:** the type’s default, “Improve the codebase without creating unnecessary complexity”.

**Jake:** a pull request never depends on an issue. Its item is created and reviewed the same way without one, and taking an issue’s goal is a nice extra.

I’d start with the default and leave the generator for later. A generated goal costs a model call for each pull request, and it’s written from text that the pull request’s author controls, so an author could lower the bar for their own review. A type’s goal can be fixed text or a block, so a generator can be added without changing anything else.

Left out for now: scores, progress that adds up toward a goal, and comparing items that share a parent.

**What would change my mind:** notes that are often wrong, or that everyone ignores.

<a id="d9"></a>

## 9. Criteria and goals can change while the work goes on

**Jake:** criteria may turn out to be impractical, so they can change to fit the goal better. The work goes on, you’re told what changed and why, and you can ask for changes after the initial work is done. AI must not change them to make its job easier. Goals are mostly changed by you, and in rare cases AI recommends it.

**Decided, how written criteria change:**

1. The orchestrator writes the new version and its reason.
2. A separate check decides. It sees the goal, the last version a person wrote, the new version and the reason. It asks whether the goal is still met, and whether anything was dropped only because it was hard.
3. If it passes, the type decides whether you’re told, get a flag, or are asked ([Decision 15](#d15)). You see the old version, the new one and the reason. Unless you’re asked, the new version counts and the work goes on. If it fails, the old version stays and the orchestrator carries on with that. Work that still can’t meet it runs out of rounds ([Decision 10](#d10)).
4. When the work is finished, the result lists every criterion that changed. The final judge also sees the last version a person wrote, and the result says where the work falls short of it. That doesn’t hold the item open. If you ask for changes, the item goes on, or opens again if it had closed.

Comparing with the last version a person wrote means several small changes can’t slowly add up to an easier job. If nobody wrote one, the orchestrator’s first version is used.

* **What AI can’t change:** a check made of code, like merged on GitHub.
* **Goals:** only a person changes one. An orchestrator can suggest it with a reason, and the work goes on while you decide. **Jake:** when you ask for a change that alters the goal, the chief of staff writes the new goal, and it waits until you confirm it, each time. **Decided:** if the pull request was using its issue’s goal, it gets a version of its own, and the issue’s goal stays as it is. A changed goal runs the check in [Decision 8](#d8) again, and the orchestrator reviews its criteria against it.
* **Confirming a goal (decided):** you see the goal as it stands and the new one, and your yes covers exactly that text. The new text waits on the item, beside the goal that still counts, because questions wait there too (amended, [FIX-3537, D1](../../issues/FIX-3537/DECISIONS.md#d1)). Until then the old goal counts, and the work and its reviews go on with it. A no leaves it as it is. Our code makes the change, only after your own yes, and refuses it if the goal changed in the meantime. No worker, orchestrator or GitHub event can give that yes, and an orchestrator’s suggestion needs it too. A goal you write yourself needs no second yes. There’s one known gap: a coding run on your machine can call the app as you, so it could press that yes or write the goal. That’s true of every approval in the app. **Jake:** on December 3 he took out the credential that closed it, and left it to [FIX-3096](https://linear.app/fixpoint-labs/issue/FIX-3096/a-coding-runs-sandbox-cant-reach-its-host-apps-own-port). Once you confirm, the count of rounds starts again, and the latest commit is reviewed against the new goal.
* **History:** the item keeps each version, who wrote it, who confirmed it, when and why.

**What would change my mind:** the check passing changes that you then undo. The type should then wait for you more often.

<a id="d10"></a>

## 10. Each milestone sets its rounds, and what happens after them

**Jake:** each milestone has its own number of rounds. When they run out, it can ask you and wait, or count as complete because the options are used up. A block can decide instead, and it has to answer: move on, one more round, or wait for a person. The mechanism stays simple, and anything advanced is a custom block.

**Decided:** two settings on a milestone, `rounds` and `afterRounds`.

| `afterRounds` | What happens |
| -- | -- |
| `"ask"` | The orchestrator stops, asks you, and names the items waiting on this one. This is the default (decided), and it’s what happens today |
| `"moveOn"` | The milestone counts as complete, and the work goes on |
| A block | It returns `"moveOn"`, `"again"` or `"ask"`, with a reason. It can be plain code, or an evaluator with a model |

1. **What the block sees:** the goal, the criteria, the latest result, and how many rounds have run. The count lets it stop granting more. It’s kept on the item, so it carries on when someone takes over ([Decision 2](#d2)).
2. **“Move on” never looks like a pass.** The item records that the rounds ran out, and lists what was still open. The item itself stays open, because its acceptance check is separate.
3. **The rule runs again** each time the work would go back past the limit, such as after another push.
4. **If the block fails,** you’re asked.
5. **The item’s own criteria can’t use “move on”,** because that would close the item with its criteria unmet. Changing the criteria ([Decision 9](#d9)) is the way out there.

**What has to change:** today the limit sits on each move back to a milestone, and reaching it always asks you. It becomes one setting on the milestone. What a reviewer is given also gets one more field, the goal. Each finding it returns has a priority, P0 to P3, as Jake asked. Pull Request brings both ([Decision 14](#d14)).

**What would change my mind:** most types needing their own block. The two words would then be the wrong defaults.

<a id="d11"></a>

## 11. Kits: planned work in one, GitHub in another

**Jake:** the common types come with a work-items kit, with no separate work-management kit. GitHub gets a kit of its own, because too much of it is tied into `harness-manager`. **Decided:** Pull Request belongs to the GitHub kit, so neither type knows about the other.

| Kit | What it holds | What it needs |
| -- | -- | -- |
| Work items | Types, the shared record, the flow, the orchestrator and its board. Issue now, and Feature, Initiative and Product later | Workforce, to file tasks to hired workers |
| GitHub | The Pull Request type and its reviewer slot, posting reviews, GitHub’s events and polling, review replies and trusted reviewers | Work items and Workforce |
| Harnesses | The coding harnesses, as today | Workforce, as today |

* **How a type is added:** the work-items kit has a slot for types, and the GitHub kit fills it. An app without GitHub installs only the first kit, and gets no GitHub code.
* **What Workforce has to let go of first (decided):** Workforce uses that folder itself, and the new kit needs Workforce, so moving the files alone would make the two packages need each other. It installs GitHub’s service flow, and it asks whether a subscription uses the trusted reviewers screen. The GitHub kit puts the flow in a slot that Workforce already has, and Workforce keeps the screen’s saved name, so it needs no new slot ([FIX-3482, D1](../../issues/FIX-3482/DECISIONS.md#d1)). It also ends a task’s workstreams when the task fails or is cancelled. Piece 5 deletes that call, because the old Pull Request workstream doesn’t move.
* **What has to come after it:** Issue sends its work through Workforce, so the work-items package needs Workforce too. That only works once Workforce’s GitHub code, which needs the workstreams package, has moved out. So piece 5 comes before piece 4. In phase 1 the new package stands beside the old one, so it can need Workforce from the start without the two needing each other.
* **What an app has to change:** the `github` setting on the Workforce kit goes away, and so do the GitHub exports of its package. An app that still uses the setting is refused at startup, with a message that names the new kit.
* **What moves in this set:** the GitHub folder in Workforce, 11 files and about 2,700 lines, less the old Pull Request workstream. The general part that lets any service send us events stays in Workforce. The kit uses only a short, named list of Workforce’s shared helpers, through the internal entry that Workforce already has.
* **What stays in** `harness-manager` **for now:** a coding task waiting on its pull request, landing work as one, and reading the review text. That’s three files of about 750 lines, plus parts of `manager.ts`. It already hands “follow this pull request” and “post these replies” to the app through two options. They stay the app’s to pass, with values from the GitHub package, because a kit can only fill a slot of a kit that’s installed ([FIX-3482, D2](../../issues/FIX-3482/DECISIONS.md#d2)). The rest moves in the next set ([choice D](SPEC.md#choice-d)).

**What would change my mind:** the folder needing so many of Workforce’s private helpers that most of them would have to become public.

<a id="d12"></a>

## 12. The Issue type

**Jake:** build it in this set. It’s work that people plan, so it tests parts of the design that a pull request can’t. **Decided:** a plan step, one milestone, and written criteria that a model judges.

```ts
const issue = defineWorkItemType({
  name: "issue",
  description: "One planned change, such as a bug, an enhancement or an addition. It’s done when its criteria are met.",
  instructions: issueInstructions,
  plan: { act: planIssue, judge: hasPlan },  // from defined to planned
  milestones: {
    built: { act: fileTasks, judge: nothingLeftOpen },
  },
  fields: { priority, kind: z.enum(["bug", "enhancement", "addition"]) },
  escalate: oneWayDoor,              // when you're told, get a flag or are asked (Decision 15)
  outcomes: ["done"],
  accept: criteriaMet,               // plain code first, then a model reads the goal, the criteria and the work
});
```

* **Starting one:** you create it, or a teammate does for you, with a title and a goal. When you start it, you pick the hired worker who gets the coding tasks.
* **Defined:** the orchestrator writes the criteria if you didn’t, and raises a flag about unclear ones ([Decision 6](#d6)). Plain code checks that the goal and criteria are there. The shared orchestrator does this for every type with written criteria, so it isn’t a setting.
* **Planned:** the orchestrator puts a short plan on the item, and plain code checks that it’s there. This is the type’s plan step, so “planned” is a status here and not a milestone ([Decision 2](#d2)).
* **Built:** the orchestrator files the tasks from the plan. The milestone is met when every one has ended and every item under it has closed. Items that are still only proposed don’t count, and the result lists them. Plain code reads that from the links, so it works for an issue with no pull request at all.
* **Done:** once every milestone is met and nothing is left open, the model judges the work against the criteria, and only if something changed since its last answer ([Decision 6](#d6)). “Not yet” sends the reason back to planning, for up to three rounds. After that you’re asked.
* **What the judge reads:** a type can say what its finished work is, with one optional block. For a pull request, that’s the diff and its checks. So the judge sees the code without Issue knowing what a pull request is.
* **When something under it fails:** a pull request closed without merging, or a task that failed, goes back to the orchestrator to plan again.
* **No roles of its own:** its work goes out as ordinary tasks, because a coding worker can’t be messaged by name ([Decision 13](#d13)). A security reviewer comes in through Pull Request’s reviewer slot ([Decision 14](#d14)).
* **Fields:** a priority, and a kind, which is bug, enhancement or addition ([Decision 14](#d14)).

**What would change my mind:** issues that nobody splits into tasks. “Planned” would then be a step with nothing in it.

<a id="d13"></a>

## 13. Workgroups belong to the item

**Jake:** workgroups belong in this spec. **Decided:** the details below. I read the code for this part at `77a7589` and ran nothing.

A workgroup is a message board where a few of your workers talk to each other about one piece of work, each in a session of its own. Today it belongs to the workstream’s session, its members are written into the code, and nothing ever closes it.

* **Tied to the item.** Whoever opens a workgroup gives it the item’s id, in place of the session’s. The board itself stays in that person’s own storage, as today, so knowing the id isn’t enough to read it. [Decision 3](#d3) already brings you back to the same session when you start an item again, so a restart was mostly safe. What’s new is that the workgroup now ends with the item.
* **Opened by the orchestrator,** only when workers have to talk to each other. Separate tasks don’t need one, and Issue and Pull Request don’t open one. The type names the roles and the orchestrator fills them from your workers (see “Who’s in it” below), so `openWorkgroup` has to take them as input.
* **The orchestrator isn’t a member.** It isn’t on the roster, so it opens the workgroup through the hired worker you picked when you started the item, the way Issue’s files its tasks ([Decision 12](#d12)). That worker can’t give itself the first task, and can only give tasks to workers it already delegates to.
* **One open at a time, with fixed members.** If the plan needs other workers, the orchestrator closes this one and opens another. A reopened item gets a new one too.
* **It stays open when only the orchestrator’s task is cancelled,** because the item is still open.

**Who’s in it.** **Decided:** a type names roles, and the orchestrator fills them from workers you already have. **Jake:** plugins should be able to add workers too. That comes in a later set ([Decision 14](#d14)).

```ts
const report = defineWorkItemType({
  name: "report",                      // an example, not part of this set
  // instructions, milestones and accept, as in Decision 12
  roles: {                             // who the orchestrator can bring in
    researcher: "Finds the facts and where they come from",
    writer: "Turns them into a report, and asks about gaps",
  },
});
```

* **On the type:** roles in plain words, and never a worker’s name, because a type that ships in a kit can’t know who’s on your roster.
* **A role doesn’t need a workgroup (decided).** The orchestrator can give someone in a role an ordinary task, such as a review. It opens a workgroup only when workers have to talk to each other.
* **Which roles:** the orchestrator decides which of them this item needs when it plans. A review that must always happen needs a milestone as well ([Decision 14](#d14)).
* **Who fills them:** a model matches the role against your workers’ one-line descriptions, once per role. Workforce already has this check, for sending your message to the right worker. Here it would only consider workers who can run, can be messaged by name, have a description, and can be given tasks by the worker you picked for the item. Nobody fills two roles.
* **When nobody fits,** or the model isn’t sure, the role stays empty and you’re told. With fewer than two members there’s no workgroup, and the work goes out as ordinary tasks.
* **No hiring in this set (decided).** The hire tool only works on a turn that your own message started, and you approve each hire. Hiring for one item is [FIX-3361](https://linear.app/fixpoint-labs/issue/FIX-3361/workforce-temporary-workers-that-belong-to-a-workstream-or-workgroup).
* **Not a team.** A team today is a folder of workers with shared instructions, and I found nothing that hires one as a unit.

**Closed when the item closes.** The board gets a closed mark of its own, because Workforce can’t read work items.

* **Open tasks:** the orchestrator cancels the ones it filed there, and the task system already cancels what those filed in turn. An item that’s done has none left, so this is for a cancelled one.
* **New tasks and messages** are refused, and the refusal says the workgroup is closed.
* **A question still waiting** ends with the task that asked it, or at its time limit.
* **The history stays.** Nothing is deleted, and the item’s page gets a read-only view of the messages, which only the person whose workgroup it is can see. No screen in Teammates shows them today.

**One person’s workers, on an item the org can see.** A workgroup belongs to the person whose orchestrator opened it, and holds only their workers.

* **Others in the org** see the item, not the talk. The item doesn’t mention the workgroup, so anything others need to know goes on the item itself.
* **When someone else takes over,** the old orchestrator closes its workgroup as it stops, and the new one can open its own.
* **When nobody holds the item,** no orchestrator is left to tidy up. So the work item flow closes the workgroup and cancels its tasks when its owner cancels the item.
* **When someone else or GitHub closes the item,** the flow does the same the next time it runs for the owner, such as when they open Teammates. Until then the workgroup still takes messages.

**A limit that stays:** a coding worker can’t be messaged by name, and its task can’t be messaged while it runs. A builder and a reviewer couldn’t talk in a workgroup, so roles are for workers who don’t code, and coding goes out as ordinary tasks. I also found no test of a coding task running in a workgroup. Both have to work before a type gives a coding worker a role.

**What would change my mind:** one item that needs several people’s workers to talk to each other, members that change often, or one-line descriptions that turn out too thin to pick by.

<a id="d14"></a>

## 14. Items under items, fields and versions

**Jake:** items can hold other items, the way a product holds features and a feature holds issues, and we have to define how those get filled in. Types can have fields of their own, like a priority on features and issues. Some types have versions. We also have to decide where slots let others add to what’s there.

**Decided, what can sit under what:** a type can list the types it may sit under, in `parents`. One that leaves the list out can sit under anything, which is how a pull request sits under an issue without knowing the Issue type. An item never needs a parent.

**Decided, how the items under one get filled in:**

1. The type’s plan step adds the items it thinks are needed, as proposed, each with a goal and criteria to agree on. For a new feature, that’s its enhancements and additions.
2. The type decides whether you’re asked about them ([Decision 15](#d15)).
3. **Who can agree to one (decided):** you or the chief of staff. The orchestrator of the item above can too, for ones that are easy to undo. The item is then defined.
4. The orchestrator starts the ones that go ahead, and you can start, change or cancel any of them yourself.
5. Anything found later goes the same way, as a proposed item under the one it belongs to.

**Decided, no sub-types.** A bug, an enhancement and an addition go through the same steps, so the difference is a field on Issue called `kind`. Something gets a type of its own when its milestones or its acceptance differ.

**Decided, fields:**

* **Each type declares its own,** with a schema that every write is checked against.
* **The kit supplies** `priority`, from P0 to P3. It means the same on every type, so items of different types can be sorted together. Issue uses it now, and Feature will.

**Jake:** plugins have to be able to add to a type before this epic is done ([choice G](SPEC.md#choice-g)), and a few high value slots are enough to start with. **Decided, three slots:**

* **When an item completes.** A plugin can act on every completed item, or only on one type’s. This is the `completed` hook point below.
* **Instructions.** A plugin can add lines of instructions to a type that’s already there.
* **Milestones.** A plugin can add one to a type, before or after one that the type already has. It can’t remove, replace or move the type’s own.

Instructions and milestones go through one new slot in the work-items kit. Workforce has one like it for the fields on a worker’s session.

**What stays the type’s own:** its plan step, its acceptance check, and the block that decides when to involve you. Those decide what done means and when you’re asked, so changing them takes a type of its own.

**Decided, what waits for a later set:** each of these can be added once a real plugin needs it.

* **Fields and tools from another kit.** Until then, a plugin that needs its own brings a type of its own.
* **Planning blocks.** Until then, a plugin’s instructions can say what to plan for.
* **Roles filled by a plugin’s own workers** ([Decision 13](#d13)). A security reviewer doesn’t need this, because Pull Request has a slot for reviewers.
* **Milestones added to one item.** Until then, something that has to be true for one item is a criterion on it. The work can’t be made to stop for it partway.

**Decided, how an added milestone behaves:** milestones are already an ordered list that’s checked at startup, so the added ones join the list before that check.

* **Two kits at the same spot** go in the order they’re installed.
* **It can’t be skipped.** If one of the type’s own verdicts could jump past it, the app refuses it at startup. A model doesn’t judge an item’s acceptance until every milestone is behind it ([Decision 6](#d6)).
* **If its kit is removed** while an item is at that milestone, the item asks you where to go on (decided).
* **It can’t hold a merge.** A pull request’s item still closes when GitHub says merged, whatever milestone it’s at.

**Jake:** plugins may want to act on each completed issue, so there should be one place to do that for any work item and one for a single type. **Decided:** one hook point, `completed`, in the work-items kit. Core’s hook points already work both ways, so this needs nothing new there:

```ts
fill: {
  [workItems.slots.hooks.completed]: [postToChangelog],              // any type
  [workItems.slots.hooks.at("issue").completed]: [updateRoadmap],    // only issues
}
```

* **It runs after the item is saved as done,** whether the acceptance check or a person closed it. The plugin gets the item, its type and its outcome, so it can tell a merged pull request from a closed one.
* **It can’t hold the item open or change the outcome.** A plugin that needs a say before that adds a milestone.
* **If one plugin’s block fails,** that’s logged, the others still run, and the item stays done.
* **A cancelled item doesn’t raise it.** One that opens again raises it again when it’s next done.
* **Other moments,** such as started or cancelled, can be added the same way once a plugin needs them.
* **One limit:** if the app stops right after the save, a plugin can miss that item. The task board avoids this by keeping a note until it’s handled, and I’d copy that when a plugin can’t afford a miss.

**Decided, several reviewers on a pull request:** Pull Request takes several and combines their findings into one review for each commit, so the coding task wakes once. If one reviewer fails, nothing is posted and you’re asked.

**Jake:** the reviewer plugin ([FIX-3353](https://linear.app/fixpoint-labs/issue/FIX-3353/teammates-turns-the-pull-request-workstream-on-for-the-installed-app)) is left to Work Items, so its spec (6797) and build (6914) don’t merge. Merging them would switch on the Workstream Kit. **Decided:** piece 6 brings that work in, like this.

* **What’s kept:** a reviewer is one block. It’s given the diff and the goal, and returns a summary and findings, each with a priority. It only judges, while our code reads the diff and posts the review as a comment, never as an approval. A coding task hears the reviews that we post, also when you use one GitHub account.
* **What moves:** the reviewer slot goes from Teammates to the GitHub kit, so an app without Teammates can use it too. The plugin with our own reviewer stays a plugin, and fills that slot.
* **What’s dropped:** the part of the build that connects it to the Workstream Kit.
* **It’s Pull Request’s own slot.** It comes with piece 6, next to the three general ones above.
* **With no reviewer installed,** the item has no `reviewed` milestone. It goes straight to its checks, and says that nobody reviewed it.

**Versions, built later with Product and Feature.** **Jake:** each version is an item of its own, with a link to the version before it ([choice E](SPEC.md#choice-e)). Once a version ships, new items go under a later one. A block works out each version’s number. The one that comes with the kit just counts up, and a type can use another, such as one for semantic versions. Several versions can be planned at once, and one can’t start until every version before it is done or cancelled.

* **Why not one item with a counter:** the goal, the plan, the criteria, the milestones and the items underneath all belong to one version. With a counter, each of them would have to record which version it’s for. With an item per version, a shipped one simply stays closed.
* **Planning ahead:** a later version can be defined and planned like any other item. **Jake:** this gives you a roadmap, and work can be planned for later without overloading the version being built or the one after it.
* **What it costs:** seeing a feature across all its versions means following the links between them.

**Decided, the details:**

* **The order comes from the links, not the numbers.** A block can return any label, so the app can’t always tell which one is higher. It can follow the link to the version before.
* **The number can change until the version ships.** With semantic versions, a breaking change can turn 1.1 into 2.0. Links point at the item, so nothing else has to change.
* **The rule is checked at the start.** A small fix to a shipped version can go in between, and a later version that’s already in progress carries on.
* **Items wait with their version.** An item under a version that hasn’t started can be defined and planned, but not started. Otherwise work meant for later would begin early.
* **Putting something off (decided)** means moving the item under a later version. An orchestrator can do that by itself with an item directly under its own, but only to a later version of its own item ([Decision 3](#d3)). Bringing work forward still goes through you or the chief of staff. This part isn’t needed until versions are built.
* **Adding to a shipped version** puts the item under the next one that hasn’t shipped. If there isn’t one, it’s added first, as proposed.

**Later, a Roadmapper plugin.** **Jake:** it would manage and triage the work, and move things between versions as requirements change. Nothing in this set is built for it. It would need item tools with a wider limit, like the chief of staff’s, and moving an item already runs the goal check again ([Decision 8](#d8)).

<a id="d15"></a>

## 15. When you’re told, get a flag, or are asked

**Jake:** whether the work notifies you or waits for your input may differ by type. A block can judge it, such as whether something is a one-way or a two-way door, or how critical it is. Custom blocks do the judging, and we supply common ones. **Decided:** one optional setting on a type, `escalate`. It takes a block that gives one of four answers, with a reason.

| Answer | What happens |
| -- | -- |
| `"carryOn"` | The work goes on, and the item’s history shows it |
| `"tell"` | The work goes on, and you get a notice |
| `"flag"` | You get a question, and the work goes on with a stated assumption |
| `"ask"` | You get a question, and the item waits for your answer |

**Jake:** `"ask"` means one thing everywhere in this spec: stop and wait, as the tool for asking you, `askUser`, already does. `"flag"` is the answer that doesn’t wait.

1. **When it runs:** when written criteria change ([Decision 9](#d9)), when a criterion is unclear ([Decision 6](#d6)), when items are proposed under this one ([Decision 14](#d14)), and when the orchestrator isn’t sure about a step. It doesn’t run on every step.
2. **What it sees:** what’s about to happen and why, the item’s goal and priority, and what’s waiting on it.
3. **The one that comes with the kit (decided),** `oneWayDoor`, asks a model how hard the step is to undo and how much it matters. Hard to undo is asked, so the item waits. Easy to undo goes on, and you’re told if it matters. Issue uses it. A type can bring its own block, in plain code or with a model.
4. **A type without one** raises a flag about unclear criteria, asks you to agree to proposed items, and tells you about the rest.
5. **If the block fails,** you’re asked and the item waits.

* **What it can’t do:** let an easier criterion through, because the check in [Decision 9](#d9) runs first. It can’t change a goal, and it can’t approve anything that a tool asks you to approve.
* **Rounds stay separate.** What happens when they run out is set on the milestone, and `"ask"` there waits too ([Decision 10](#d10)).

**What has to change:** there’s no such block today, and asking you always makes the workstream wait. `"tell"` and `"flag"` need a way to reach you without stopping the work, which piece 9 brings. Until then, `"tell"` shows only in the item’s history, and `"flag"` waits like `"ask"`.

**What would change my mind:** the model often getting it wrong. Plain rules for each type would then be the default.
