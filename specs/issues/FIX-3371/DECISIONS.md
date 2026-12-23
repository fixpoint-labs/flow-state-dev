# FIX-3371 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart LR
  I["FIX-3371 · Threads plugin"] --> D1["D1 · work goes to main, by brief"]
  I --> D2["D2 · a sheet over the conversation"]
  I --> D3["D3 · closed threads stay, folded"]
  D1 -.->|"holds up a plugin that works today"| X1["wait for enforced limits"]
  D2 -.->|"waits for work after 1.0"| X2["the main screen, switched"]
  D3 -.->|"the way back is one hidden button"| X3["closed threads leave the tab"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A thread passes work to the main conversation, and we don't wait for a way to enforce it

| | |
|---|---|
| **Instead of** | Waiting for [FIX-3370](https://github.com/fixpoint-labs/flow-state-dev/pull/6759), which would open a session with `createTask` turned off |
| **Because** | It works today with no framework change ([Settled](#settled)). FIX-3370's spec is approved, but it isn't built |
| **Locks in** | Two briefs. In a thread: talk it through, and pass work on with `tell`. In the main conversation: a message from a thread is the user asking, so file it. That second brief is given only when the server's record of the sender (`fromSession`) is a thread in this user's list, opened from this conversation. **The message's words never decide it**, so another conversation or teammate can't pose as the user by copying them. Until FIX-3370, a model can still file from the thread |

![How work leaves a thread: a brief now, chosen, beside waiting until createTask can be turned off. Decides it: what has to be built first. Price: the teammate can still file the task in the thread](figures/d1-brief.svg)

It comes down to what has to be built first: the briefs need nothing.

**What would change my mind:** the goal check's `handover` leg on a real model. Chief of Staff is told
"Act, don't offer", and that a tell is news, so both briefs push against its instructions. If it misses in
five tries, Threads waits for FIX-3370.

<a name="d2"></a>
## D2 · A thread opens in a sheet over the conversation

| | |
|---|---|
| **Instead of** | Waiting for FIX-3168, and showing the thread in the main screen |
| **Because** | It works today, in the real app. FIX-3168 is planned for after 1.0 |
| **Locks in** | One thread on screen at a time, over the main conversation. A page reload closes it, and it has no link. FIX-3168 can show the same threads later |

![Where a thread is drawn: the plugin's sheet, chosen, beside the main screen once it can switch. Decides it: when people get it. Price: it covers the conversation](figures/d2-sheet.svg)

It comes down to when people get it: the main screen can't switch until after 1.0.

**What would change my mind:** people need to read the main conversation while they type in a thread.

<a name="d3"></a>
## D3 · The tab keeps closed threads, folded

| | |
|---|---|
| **Instead of** | Closed threads leaving the tab, with *Open thread* under the reply as the only way back |
| **Because** | [FIX-3365](https://github.com/fixpoint-labs/flow-state-dev/pull/6758) shows that button only when you point at the reply, so you'd scroll to a reply you half remember |
| **Locks in** | Open threads, and *Closed* folded under them. Closing deletes nothing. A new message opens a closed thread again; reading it doesn't |

![Where closed threads go: a folded Closed list, chosen, beside leaving the tab. Decides it: finding one again. Price: the list only grows](figures/d3-closed-list.svg)

It comes down to finding one again: the button alone hides it behind a long scroll.

**What would change my mind:** you want closing to feel final.

## Decided, not asked

- **It turns `createTask` off for new threads when FIX-3370 ships**, by opening them with
  `disabledTools: ["createTask"]` in the session's state. Before then the teammate's flow drops that key without an
  error, so the plugin sets it only once it works. Older threads keep only the brief.
- **It lives in `plugins/threads/`, and you add it.** On by default needs an off switch, which
  the app doesn't have (FIX-3297). Until there is a page to find plugins on, you pack it and add the file.
- **One thread per reply, kept true by the list.** The first session recorded wins, and a message goes
  out only after that, to the winner, so the brief is in the first turn too.

  | The thread list | |
  |---|---|
  | **Owner** | The Threads plugin |
  | **Where persisted** | On the server, per user, one entry per reply |
  | **Who can change it** | Only the plugin's own flow, through `updateStateWith` |
  | **Who reads it** | The plugin's button, tab, sheet and briefs. No other app |
  | **Values that exist today** | None. Entries stay if the plugin is removed, and show again if it is added back |

- **A thread stays with the reply it was started from.** Retrying a failed turn makes a new reply with its own
  id, so that one offers *Start thread*. The old thread keeps its quote and stays in the tab. It doesn't
  move: the new reply may say something else.
- **The session is made with your first message**, which carries the whole reply as a quote. Closing an
  unsent sheet leaves no thread.
- **A thread is named by your first line in it.** The tab lists those of the teammate on screen.
- **No thread from a thread.**
- **The sheet handles what it owns.** It takes Ctrl+. before the page sees it, and draws its own
  approval and question cards from public parts.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Changing Teammates: supply `startSession`, share its line drawing, change the stop keys | The POC works without them, and one plugin is no reason to widen the framework |
| A tool the plugin adds, to file on the main board | The owner's concern: any plugin could then add tools to a session. `tell` already does it |
| Several threads per reply, or one per selected text | Your first message picks the topic |

<a name="settled"></a>
## Settled

By the [POC](poc/thread-in-sheet/README.md): real app, scripted model, no framework change.

- **CONFIRMED.** A plugin's sheet holds a second conversation: streaming, restart, both answering at
  once, stop, approvals, questions.
- **CONFIRMED.** A plugin can brief thread turns and main turns differently.
- **CONFIRMED.** Work told to the main conversation was filed there, on its Tasks tab. The thread filed none.
- **CONFIRMED.** Another conversation that told main the same words got nothing filed. With the sender check
  taken out, main filed it.
- **CONFIRMED.** The brief doesn't block a tool: a thread told to file did, and that task wasn't on the Tasks tab.

Not shown: a real model following the briefs. The goal check covers it.

## Analysis

2026-12-22 · watermark 2026-12-22, when the issue was filed · **Right approach, with changes.**

- **Reuse:** nothing new in a package. Verdicts: [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
- **Prior art:** [Mattermost](https://docs.mattermost.com/end-user-guide/collaborate/organize-conversations.html)
  keeps a list of threads. [Cursor's side chats](https://flaviocopes.com/ai-glossary/side-chats/) persist, and
  closing archives them, as D3 does; they also start with the parent's history, which ours don't.
- **Other shapes:** the sheet wins until FIX-3168. **What is new:** FIX-3370 became a general limit. *Folded into D1.*
- **Should it exist:** yes, at this size. **Ergonomics:** nothing new to learn.
- **Concerns:** the brief misses two teammates, and a thread can't see the main conversation. *Both folded, as
  stated limits.*

D1 and D3 each loosen a line of the issue's *Done when*: "never creates tasks", and "takes it off the list".

## Notes for the implementer

- `plugins/*` is a workspace glob: set `"private": true`, commit the lockfile entry, and give `fallow` its dependencies.
- For the list, follow `examples/plugins/decision-log/kit/store.ts` (`updateStateWith`), not the POC's `add`. The POC scans
  the whole list each turn; look threads up by session.
- Offer *Start thread* only where the session's flow is `agent`, and test that a reply in the sheet has no plugin button.

## How it got here

- **Draft** — first built on a talk-only session and three host changes. The POC showed none is needed.
- **Owner's direction** — a thread gets work done by asking its main conversation, and adds no tools.
- **Review** — the main brief checks who sent the message, not how it starts, because words can be copied.

**Open: none.**
