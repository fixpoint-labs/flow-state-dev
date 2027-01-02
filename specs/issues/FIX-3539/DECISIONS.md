# FIX-3539 · Decisions

[Spec](SPEC.md) · **Decisions**

The epic settled what the list opens on, the *Observed* filter, and that tasks are grouped by item
([its Decisions 3 and 7](../../epics/FIX-3435/DECISIONS.md)).

## The tree

```mermaid
flowchart TD
  I["FIX-3539"] --> D1["D1 · a question is in the Inbox and on the page"]
  D1 -.->|"rejected"| X1["only on the page<br/>you'd have to go and look"]
  I --> D2["D2 · an orchestrator's task has no card"]
  D2 -.->|"rejected"| X2["a card beside the coding task<br/>two cards for one piece of work"]
  I --> D3["D3 · Work and My Work stay two screens"]
  D3 -.->|"rejected"| X3["Work replaces My Work<br/>what you asked for in chat has no item"]
  D3 -.->|"rejected"| X4["the list goes inside My Work<br/>the app would need an optional plugin"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · An item's question is in the Inbox and on its page, and either one answers it

| | |
|---|---|
| **Instead of** | Only on the item's page, with a dot on the tab |
| **Because** | The Inbox is where you look for what waits on you. A question that isn't there isn't seen. On the page you also want it, next to what it's about |
| **Locks in** | Both read the item, so there's one question and one answer. The Inbox has a second source from now on, and its count adds the two |

![Where an item's question shows: in the Inbox and on its page, chosen, beside the page only. Decides it: whether you see it without looking for it. Price: it's in two places](figures/d1-inbox.svg)

It comes down to whether you see it without looking for it.

**What would change my mind:** questions from orchestrators crowding out the ones from your teammates.

<a name="d2"></a>
## D2 · An orchestrator's own task never has a card

| | |
|---|---|
| **Instead of** | A card beside the coding task, as for any other task |
| **Because** | It isn't work that somebody hands back. It's the item being run, and the item already says who has it and where it is. The epic had a second task beside each coding task, grouped under the item. This shows the group and leaves the second task out. After 20 messages it's a new task ([FIX-3536, D2](../FIX-3536/DECISIONS.md#d2)), which would read as the work starting over |
| **Locks in** | *Stop* on the item is how you cancel it. Its conversation opens from the item's page |

![How an orchestrator's task shows: as the heading its item's tasks sit under, chosen, beside a card of its own. Decides it: how many things one pull request looks like. Price: you can't find that task in the list](figures/d2-no-card.svg)

It comes down to how many things one pull request looks like: one, or three by the end of a long review.

**What would change my mind:** people asking where the task went after they pressed *Start*.

<a name="d3"></a>
## D3 · Work and My Work stay two screens, and an item's question shows in both

My Work is a plugin, still in review ([#6811](https://github.com/fixpoint-labs/flow-state-dev/pull/6811), with its
History view in [#7107](https://github.com/fixpoint-labs/flow-state-dev/pull/7107)). It lists what you asked for in
chat, with the answers that came back. *Work* lists items: an issue or a pull request, whoever has it.

| | |
|---|---|
| **Instead of** | *Work* replacing My Work, or the list of items going inside My Work |
| **Because** | They list different things. Most of what you ask for in chat never becomes an item, so *Work* can't replace My Work. My Work is optional and covers one person's past week, so the only screen that starts, stops and takes over an item can't live in it |
| **Locks in** | *Work* is built in and doesn't know about My Work. Its tab counts with a view named `needsYouCount`, and the view `needsYou` beside it lists the items that wait on you. My Work already reads that pair from any tab, so each question shows once under its *Needs you*, and *Open* goes to the item's page. Neither pull request changes |

![How Work and My Work fit together: as two screens that share what needs you, chosen, beside one screen for both. Decides it: whether everything you asked for has a place. Price: two tabs with close names](figures/d3-my-work.svg)

It comes down to whether everything you asked for has a place.

**What would change my mind:** My Work becoming part of the app. Then one tab with both lists is better than two.

## Decided, not asked

**The list**

- **The tab is called *Work*.** *Work items* is our word, and *Issues* leaves out pull requests.
- **Grouped by type,** open ones first. Within a group, what waits on you comes first, then priority, then the
  latest change. Done and cancelled ones are folded.
- **It opens on items that are for somebody.** *Observed* is a fold at the bottom with its count, and not
  another tab.
- **Open ones that are for somebody all load,** since the server's index can't sort by priority. Done and
  *Observed* come fifty at a time, in the order they're stored, and *Observed* counts up to "50+".
- **The dot on the tab** counts only what waits on you.

**An item's page**

- **Everything shown comes from the record.** An item whose type is no longer installed shows its title and
  history, and no buttons.
- **The server decides who may press what.** A button that's refused anyway says why, in the server's words.
- **Its conversation** opens like a task's does, and you can write in it. When nobody runs the item, the box
  says so and offers *Start*.
- ***Agree*** shows on a proposed item, and makes it *defined* without starting it.
- **Take over asks first,** naming whose work it stops, and showing the goal and criteria you'd take on. *Cancel* asks too. *Stop* doesn't.
- **Editing in place** covers the title, goal, criteria, priority and links. On somebody else's item, a new goal
  is sent to them as a proposal, and the criteria can't be edited.

**New issue**

- **Title, goal and coder are asked for.** Criteria, priority and kind are there and can be left empty.
- **The coder you picked last** is filled in.
- ***Start now* is ticked.** Without it, the issue is added and waits.

**Tasks**

- **A group needs at least two tasks,** or an item that waits on you. One task alone stays a plain card with the
  item's name on it.

**Pull requests from before**

- **Opening the *Pull Requests* tab makes the missing items** for those still open. One that was closed
  before the upgrade keeps its last saved line, which can't change any more.

**What the build changed**

- **The Inbox is the chief of staff's conversation.** Workstation has no Inbox screen yet (FIX-3273). What
  tasks wait on you for is shown as cards at the end of that conversation, so the items' questions are cards
  there too, and count with them. D1 holds: the same question, in the place where the others are.
- **A coder has no panel of its own.** A coder's tasks are in the conversation they were filed in, the chief of
  staff's for an item's, so that panel is where they're grouped.
- ***Refresh* on the *Pull Requests* tab stays,** as a look at each open one's shared record. What went is the
  pass over every run's own copy, and the one the page made at each start.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A board with a column for each status | Most items are in progress, so it would be one full column |
| Put the list in each teammate's panel | An item is for a person, and can pass through several teammates |
| Take the *Pull Requests* tab away | It answers what this teammate opened, which the list doesn't |
| A popup for an item | It has a conversation, tasks and history, and needs an address you can send |

## Analysis

A fresh-eyes review, once over all five phase 2 specs together: 2027-01-01, against main `90334df9e`.
It read the code and ran only FIX-3536's proof, which passed. **Sound, after one correction made here.**

| Objective | Verdict |
|---|---|
| Reuse | Workstation's own slots for pages and sidebars, and views on the item flow |
| Prior art | Not searched on the web |
| Other shapes | The Workstreams tab of FIX-3279, which this replaces |
| New factors | The server's index can't sort by priority, so open items load at once and only the folded lists come in pages |
| Necessity | Without it, a question from an orchestrator is never seen |
| Ergonomics | One new word on the rail, and one form |
| Concerns | A very long list of open items loads whole. That's fine for one person's work, and not for a whole company's |

**Open: none.**
