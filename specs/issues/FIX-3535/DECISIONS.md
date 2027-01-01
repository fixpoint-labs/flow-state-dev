# FIX-3535 · Decisions

[Spec](SPEC.md) · **Decisions**

The epic settled the statuses, who may change what, and that every rule is checked in the write
([its Decisions 1, 2, 4 and 14](../../epics/FIX-3435/DECISIONS.md)). This is what it left open.

## The tree

```mermaid
flowchart TD
  I["FIX-3535"] --> D1["D1 · your own message is enough to cancel, reopen or start"]
  D1 -.->|"rejected"| X1["buttons only<br/>the chief of staff would tell you to go and click"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Your own message lets the chief of staff cancel, reopen or start an item

| | |
|---|---|
| **Instead of** | Buttons only, with the chief of staff pointing you at them |
| **Because** | You run Workstation by talking to it. Three checks stand behind it, as for the trusted reviewers list. The server marks a turn your own typed message started. Code checks that the message names the item, by its number, or by a title that fits no other open item. Then a small model reads only what you typed, and says whether you're asking for this, and whether the words look pasted from elsewhere. The mark isn't enough, because that turn can still read a pull request whose text says "cancel it" |
| **Locks in** | These three writes need all three whenever a model makes them, at one small model call each. If one fails, you get the button instead. The reviewers list also asks for a yes in the Inbox. This doesn't, because a cancel can be undone, and a start costs what asking for a task in chat costs today. An orchestrator can start an item under its own, once it's agreed. In an orchestrator's own conversation the mark is never set, so it points you to the button |

![Who can cancel an item: you, by a button or your own message, chosen, beside buttons only. Decides it: what happens when you say it in chat. Price: a misread message can cancel the wrong item](figures/d1-your-word.svg)

It comes down to what happens when you say it in chat. The cost of a mistake is one reopen.

**What would change my mind:** it picking the wrong item more than once. Then it shows the item and asks
first.

## Decided, not asked

**Which title counts in chat**

- **The title it was added with, or one a person wrote since.** A model can edit titles, so text it read could
  have it rename another item to the words you then use. A title a model wrote later never counts here.
- **Two open items that fit** give you the button for each, and nothing is written.

**The record**

- **Goal, criteria, plan and cancel keep who wrote them and when.** Every version of a goal or the criteria
  is kept. The rest of the history keeps its latest 200 lines.
- **Who it's for can now be nobody.** That's an outside pull request, until somebody starts it.
- **Only the person an item is for writes its goal and criteria.** Both go into the brief of a coding task that runs
  as them, so somebody else's words there would steer it. Taking an item over makes it yours, with both as
  they stand, so that step shows them to you first. One that's for nobody takes both from whoever starts it.
- **A pull request's item begins in progress,** and a type says so with one setting. Everything else begins
  proposed.
- **An id comes from its source, or is made up when it's added.** It never comes from the title.
- **Reopening clears the outcome or the cancel,** and keeps the milestone history. A type can refuse to
  reopen, as a merged pull request does.
- **Cancelling lets go of the holder** in the same write, so a run left over is refused at once.

**Links**

- **A link names an item or nothing.** The target is checked when it's written. One deleted later is skipped.
- **Loops are refused** by walking up. Every walk also stops at an item it has already seen, since two writes
  at the same moment can still make a loop.
- **"What waits on this" is an index,** so nothing is saved on the item that's waited on.
- **The plan isn't a list of links.** It says what will be done. Items under this one are found by their
  `parent`.

**A task's link to its item**

- **It says how they're related:** the task is *for* the item, *opened* it, or *worked on* it.
- **Our code writes it in two places.** *For* goes on when the task is filed. *Opened* or *worked on* goes on
  when a run records a pull request, beside the step that makes the item today. The epic hadn't traced that
  write. The run's own board handle can already do it, from the run's session.
- **It's a pointer and not proof.** A model can edit a task's details, so nobody gets any right from a link,
  and who may write an item never depends on one.

**The tools**

- **Refusals are sentences** that say whom to ask: the orchestrator of the item above, or the chief of staff.
- **Adding shows every type's description,** and the type is something you pass in.
- **A remote worker** gets the same writes as MCP tools. The ones only a person may do are
  switched off there, one by one. An action that's only missing its description would stop the app from starting.
- **Text in an item is somebody's text.** A model reads it marked as data.

**Words**

- **Goal:** a task's is the whole brief, and an item's is a sentence or two on what should be true at the end.
  The glossary gets both.
- **Work item's entry changes:** it no longer has to live somewhere else. *Orchestrator* and *holder* are
  added. *Milestone*, *verdict* and *workgroup* now speak of an item.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A record each for the plan and for the facts | Two records could disagree on whether it's closed |
| Save both ends of a link | The two can drift apart, and each link would take two writes |
| A strict check that refuses an item from before | It would mean rewriting saved items, for nothing |
| One `update` tool that takes any field | The rules differ per field, and the refusal couldn't say which one it broke |

## Analysis

A fresh-eyes review, once over all five phase 2 specs together: 2027-01-01, against main `90334df9e`.
It read the code and ran only FIX-3536's proof, which passed. **Sound, after four corrections made here.**

| Objective | Verdict |
|---|---|
| Reuse | The record, its write and core's links carry it. The check on your own message is the trusted reviewers tool's, used again |
| Prior art | Not searched on the web. The nearest thing is in this repository: that same tool |
| Other shapes | None better. Each rule stays in the write |
| New factors | The draft trusted the server's mark alone. That mark covers a whole turn, in which a model can read planted text, so your words are now checked too |
| Necessity | Every line of the table is used by another spec in this set. Agreeing to an item was missing, and is added |
| Ergonomics | The type's definition was spread over three specs. [FIX-3536](../FIX-3536/SPEC.md#what-changes) now shows it whole |
| Concerns | One wide record that everything depends on. That's the debt you're signing |

**Open: none.**
