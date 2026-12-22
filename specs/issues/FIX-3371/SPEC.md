# FIX-3371 · Threads plugin: take one topic from a reply into a side conversation

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **wants to follow up on one of two topics in a reply** | Asks in the main conversation, and the other topic is buried | Presses *Start thread* under the reply. A side conversation opens with that reply quoted |
| **comes back to a reply they threaded** | (no such thing) | Its button reads *Open thread*, on any browser and after a restart |
| **has several threads** | (no such thing) | Finds them in a *Threads* tab, each saying if it is answering or needs them. Closed ones fold away |
| **decides in a thread that something should be done** | (no such thing) | The thread asks the main conversation, which files the task and tracks it. The thread tracks none |
| **stops, or approves something, in a thread** | (no such thing) | Acts on the thread, never on the main conversation |
| **hasn't added the plugin, or removes it** | Replies have Copy | The same |

## The goal, and how we'll know it's met

**You can take one topic from a teammate's reply into a side conversation, find it again whenever
you want, and the main conversation carries on untouched.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Following up on one buries the other, and there is no way to take a topic aside" ([FIX-3371](https://linear.app/fixpoint-labs/issue/FIX-3371)) |
| **Smaller, and rejected** | A button that quotes the reply into the main composer. The other topic is still buried |
| **Bigger, and not this issue's** | Switching the main screen between conversations (FIX-3168) · limiting what a session can do (FIX-3370) |
| **Not done if** | Thread text shows in the main conversation · a reply gets two threads · the list lives in one browser · a thread waits on you with no way to answer · work asked for in a thread is lost, or tracked in the thread · Teammates' code names Threads |

```mermaid
flowchart LR
  I["packed plugin · real Teammates · two finished replies"] --> A["start on one · talk · close · restart · new browser"]
  A --> R["what Chromium draws, what the model got, what was stored"]
  R -->|"quote arrived · one thread · task on the main board only"| P["PASS"]
  C["controls · browser list · no quote · no handover"] -.-> A
  R -.->|"under a control"| F["must FAIL"]
```

A thread that only looks separate fails.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/a-thread-from-a-reply/` · headless Chromium, scripted model, one leg on a real model · run by the implementer at completion, verdict in that PR |
| **Signal** | `quoted` the same teammate answers, and its first turn has that reply's text, not the other's · `apart` two answered thread turns add nothing to the main conversation · `one` *Start* in two windows, a message from each: one thread holds both · `label` only that reply reads *Open*, also once closed · `list` closing folds it away; *Open thread* shows every message; a new one brings it back · `kept` the same after a restart, in a new browser profile · `keys` Ctrl+. stops the thread's answer, not the main one · `answer` an approval and a question are answered there · `handover` real model: in 5 of 5 tries, work asked for in a thread becomes one task on the main board and none on the thread's · `trusted` the same words told by a conversation that isn't a thread get no brief · `private` a second user naming the thread, reply or list is answered as for an id that never existed · `gone` plugin removed: replies look as if never installed, and Teammates' code never names Threads |
| **Input** | Reply text and the work asked for are drawn per run. Two replies, started on the older |
| **Anti-game** | Don't assert on the plugin's own records. Read the model's input, the boards and the drawn page |
| **Controls that must fail** | `browser-list` must fail `kept` · `no-quote` must fail `quoted` · `no-handover` (both briefs off) must fail `handover` · `any-sender` (brief on every message) must fail `trusted` · `newest-only` must fail `label` |

## What changes

![Teammates with the plugin: a reply with Open thread beside Copy, the thread in a sheet with the reply quoted at its top and its own composer, and the Threads tab with open threads and a folded Closed list](figures/what-changes.svg)

Green is the plugin's. It already runs in the real app, as a [POC](poc/thread-in-sheet/README.md):

![Teammates with a thread open in a plugin's sheet, and the Threads tab beside it](assets/thread-poc.png)

**The code is one new folder. Teammates and the packages don't change:**

```diff
+ plugins/threads/
+   package.json   name, version, description, and "private": true
+   icon.svg       named in package.json once FIX-3368 lands
+   README.md
+   kit/           fills replyButtons, panelTabs, sheets and workforce.uses · the flow that keeps the list
+   ui/            thread-button.tsx, the tab, the thread
```

**Docs:** at release, the Teammates starter page gains a *Threads* section. No new page.

## How it works

```mermaid
flowchart LR
  B["Start thread"] -->|"reply and its text"| S["the sheet, quote on top"]
  S -->|"first message"| T["a second session, same teammate"]
  S -->|"reply, session"| L["the plugin's list, on the server"]
  L -.->|"brief · talk, and pass work on"| T
  L -.->|"brief · that's the user asking"| M["the main conversation"]
  T -->|"tell · the work"| M
  M --> K["task, on the main board"]
```

A brief is a line or two added to a teammate's turn. Teammates have `tell` today, so the plugin adds no tool.

## What stays as it is

- The main conversation sees nothing of a thread but the work passed on.
- The teammate keeps its instructions, tools and memory.

Two limits. **A thread knows the quoted reply, not the
conversation around it.** Chief of Staff can look that up; others ask you.
Plugin Manager and Plugin Builder get no *Start thread*: a plugin's brief can't reach them.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| [FIX-3365](https://github.com/fixpoint-labs/flow-state-dev/pull/6758): plugin buttons under a reply | **Builds on.** The one thing it waits for |
| `app-ui-slots` · `panelTabs` and `sheets`, as [FIX-3319 D2](../FIX-3319/DECISIONS.md#d2) and [D4](../FIX-3319/DECISIONS.md#d4) settled them | **Builds on** |
| `workforce.uses`: a plugin adds to a teammate's turn | **Builds on**, for the two briefs |
| `tell`, to `{ session }`: a teammate can message its own other conversation | **Builds on**, for work passed on |
| `@flow-state-dev/react`: feed, drafts, stop keys, approval and question cards | **Builds on** |
| [FIX-3349 D1](../FIX-3349/DECISIONS.md#d1): a second session is allowed | **Builds on** |

| Adds | Existing piece considered | Why it doesn't fit |
|---|---|---|
| `plugins/threads` | `examples/plugins/decision-log` | Same shape, another job. Nothing is added to a package |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | The plugin opens its session through the plain client, repeating two lines of Workforce's `startSession`, which plugins can't reach. It also reads who sent a message by two of Workforce's field names, since plugins can't import Workforce; the `handover` leg fails if they change |
| **Leaves** | Nothing stops a thread from filing a task itself until [FIX-3370](https://linear.app/fixpoint-labs/issue/FIX-3370) · the sidebar says *Idle* while a thread waits on you; the tab shows it: [FIX-3278](https://linear.app/fixpoint-labs/issue/FIX-3278) |

**Net: level.** One plugin, no new framework surface.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size.** If wrong: a second place to talk
that nobody goes back to.

**[The debt](#whats-already-here-and-the-debt), level.** If wrong: two repeated lines and two field names to update.

1. **[D1](DECISIONS.md#d1) · A thread passes work to the main conversation, and we don't wait for a way
   to enforce it.** If wrong: a task tracked in a thread, off your Tasks tab.
2. **[D2](DECISIONS.md#d2) · A thread opens in a sheet over the conversation.** If wrong: people who
   want both side by side don't use it.
3. **[D3](DECISIONS.md#d3) · The tab keeps closed threads, folded.** If wrong: a list that only grows.

**Open: none.** D1 is the one to weigh.

Feature · `plugins/threads` · medium · no epic · blocked by FIX-3365
