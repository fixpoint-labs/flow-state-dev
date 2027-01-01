# FIX-3168 · Several sessions with one teammate: start, name, find and close them

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **gives one teammate two unrelated jobs** | Both go in one endless conversation, and each answer is written with the other job in view | Starts a session for each. A session's history is its own. What the teammate remembers about them still carries over |
| **comes back to a job from last week** | Scrolls | Finds it by name under the teammate, in the composer's menu or with ⌘K |
| **starts a session and says nothing about its name** | — | Sees it named by its topic, such as "Trip Planning", a moment after their first line says one, and can rename it |
| **is done with a job** | Can't put it away | Closes it. It leaves the list, stays findable, and opens again when they write in it |
| **has a session waiting on them that isn't open** | Can't happen: there is one | Sees *you* on that session and its teammate, and picks it to answer |
| **talks to a direct report all day** | One conversation | The same one conversation. Nothing new on screen |
| **closes or renames a thread** ([#6803](https://github.com/fixpoint-labs/flow-state-dev/pull/6803)) | — | Does it in the Threads tab or here, and both show it |
| **follows a link to a task** | Opens it over the teammate's one conversation | Opens it over the session it was filed in, closed or not |

## The goal, and how we'll know it's met

**A person can keep several separate conversations with one teammate, and can start, name, find
and close each one without losing any of them.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Today each teammate is one long-lived session, so everything is forced into it" ([FIX-3168](https://linear.app/fixpoint-labs/issue/FIX-3168)). The epic: "they can start, name, find and close each one" ([FIX-3458](../../epics/FIX-3458/SPEC.md)) |
| **Smaller, and rejected** | A *New session* button and a menu of the latest few. The jobs come apart, but an older one is lost and the list only grows |
| **Bigger, and not this issue's** | Workstreams ([FIX-3279](https://linear.app/fixpoint-labs/issue/FIX-3279)) · searching the words said in sessions · deleting one for good |
| **Not done if** | One session's history is sent with another's, or a session forgets its own · an earlier session can't be found, or closing one loses it · a session you aren't looking at waits on you and nothing says so · a task filed in one session can't be reached from outside it, or its link opens the wrong session · a teammate moved to *Direct Reports* hides the sessions it had · a direct report's screen gets a list it doesn't need |

```mermaid
flowchart LR
  I["one teammate per list · a scripted model that records what it is sent"] --> A["start · write · rename · close · find · reload"]
  A --> R["what the browser draws, and what the model was sent"]
  R -->|"each session has only its own history · every one can be found"| P["PASS · goal met"]
  C["control · open the main session whatever was picked, as today"] -.-> A
  R -.->|"under the control"| F["must FAIL · a:apart"]
```

The check reads the page and the model's input. The dashed path puts back today's one conversation,
and both jobs must then land in it.

| How we verify | |
|---|---|
| **Goal check** | `goals/workstation-lab/keeps-several-sessions-with-a-teammate/` · `run.mts` · a scripted model · headless Chromium · run by the implementer at completion · verdict in the build PR |
| **Signal** | `a:apart` two sessions started with one teammate each draw only their own lines. After a reload, the model's input for each holds its own earlier words and none of the other's or of *Main*'s, except inside the memory block, which one memory made in the first session must reach · `a:switched` the composer's menu starts a session, moves between two, and the line sent next lands in the one it names · `a:named` a session is named by what it is about, not by a greeting; a new name holds after two more lines and a reload · `a:pinned` two sessions of one teammate, pinned to the rail, each open from their own pin after a reload · `a:found` with 12 open sessions the oldest opens from the list and from ⌘K. A closed one leaves the list, still after a reload, opens from ⌘K with its lines there, and is back in the list after the next line · `a:waits` a task that waits on the user, in a session that isn't open and then in a closed one, marks that session and its teammate and no other; picking it shows the task, and answering clears the mark · `a:linked` a task's address, opened in a new window, opens the session that filed it, open or closed · `a:direct` a direct report draws no list and no menu, and one moved there with *Edit* still opens the sessions it had. Starting a thread from a direct report's reply gives it the menu, and closing that thread in the Threads tab closes it there too |
| **Input** | A folder with an `as-needed` worker (*Sessions*) and an `ongoing` one (*Direct Reports*), and words that are different on each run. The scripted model files the waiting task with the teammate's own task tool. A plugin's `as-needed` teammate must pass `a:apart`, `a:named` and `a:found` too |
| **Anti-game** | Goes through the page for each step and never calls the client. "Apart" is read from the model's input, not from which lines are drawn |
| **Controls that must fail** | `GOAL_CONTROL=one-conversation` must fail `a:apart` and `a:switched` · `name-from-latest-line` must fail `a:named` · `pins-the-teammate` must fail `a:pinned` · `latest-few` and `close-deletes` must each fail `a:found` · `watch-only-main` must fail `a:waits` · `link-opens-main` must fail `a:linked` · `sessions-for-everyone` must fail `a:direct` |

## What changes

![Today Sessions lists Researcher and Writer, and each opens its one conversation. After, Researcher's sessions are listed under it: Main, Pricing page and Launch brief, with a plus to start one. The composer names the open session, and its menu switches, starts, renames and closes. Closed sessions stay at the end, under Closed](figures/sessions.svg)

Left is today and right is after. A teammate's sessions sit under its name, and the composer says
which one you are writing in.

What an app writes. The view and the naming call exist:

```diff
 const { value } = useView(workerSessionsViewRef(), { worker });
-// each: id, title, isDefault, running, waiting, updatedAt
+// each: id, title, isDefault, running, updatedAt, closed
 await workforce.startSession(worker);
 await client.sessions.updateMetadata(id, { title: "Pricing page" });
+await workforce.closeSession(id);    // leaves the list, deletes nothing
 await workforce.send(id, "…");       // now also opens a closed one again
```

In Workstation, the open session becomes one value beside the open teammate. The screen, its tabs,
the right panel and the address all read it. Today each of them looks up "the teammate's session".

**Docs:** none in this PR. From the changeset, the release updates the Workforce page that covers a
worker's sessions, and the epic's release issue covers Workstation.

## What stays as it is

- A teammate's memory. What it learned about you, and its notes on past work, are shared by all its
  sessions, as they are today.
- `userSession`, which still never refuses a session.
- The main session: a teammate's messages to `main:` and its routines land there.
- Tasks belong to the session that filed them. The right panel lists the open session's.
- A direct report's screen, unless it already has other sessions.
- What Threads looks like: its button, sheet and tab.
- Artifacts. Its teammate, Maker, gets its list with no change there.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `workerSessionsViewRef()`: your sessions with a worker, live, the main one first. The app reads it today and uses one row | **Extends** with `closed`, and **removes** its `waiting`, which no app reads. No second list. [FIX-2402](https://linear.app/fixpoint-labs/issue/FIX-2402), in the backlog, wants the same from Workforce, and this covers that half |
| `startSession` on Workforce's client | **Builds on.** Workstation is its first screen |
| A session's title, and the call that changes it | **Builds on** |
| Core's `sessionTitleGenerator` | **Extends** with `once`: it names an untitled session, leaves a name you gave, and waits while there is nothing to go on |
| The rail's pins, a list of teammates ([FIX-3460](../FIX-3460/DECISIONS.md)) | **Extends.** A pin can name a session |
| A session's `metadata`, which that same call merges and nothing in the view reads | **Builds on.** It holds the closed mark |
| `inboxViewRef()`: everything that waits on you, by session | **Builds on.** It alone says what waits on you, in every session, open or not: the marks, the count, *Notify me*, whether *Close* is offered, and when a closed session comes back |
| `needsOf` in Workstation, which reads the same from the open conversation and its tasks | **Replaces** its source with `inboxViewRef()`. Two sources would disagree as you switch sessions |
| `?worker=` and `&session=` in the address, where `session` counts only beside a task | **Extends.** Alone, it names the open session. Old links work |
| `sessions: Record<worker, session>` in `App.tsx`, which finds a task's teammate by its one session | **Replaces** |
| The prompt line "Each teammate has one main session, its conversation with the user" | **Amends.** It has a main session, and may have others |
| FIX-3460: a list row is a teammate, "never a list of sessions" | **Amends.** Under *Sessions*, a row can hold its sessions |
| [FIX-3371](../FIX-3371/DECISIONS.md): a thread is a second session the plugin opens. Its open build, [#6803](https://github.com/fixpoint-labs/flow-state-dev/pull/6803), keeps a name and a closed mark in the plugin's own list | **Keeps** the thread, listed like any other, and **replaces** that name and mark with the session's |

| Adds | Existing piece considered | Why it doesn't fit, or how it's composed |
|---|---|---|
| `closeSession` on Workforce's client, and `send` clearing its mark | `sessions.delete` | It removes the words, and the tasks filed there lose their session. **Composed** from the metadata call |
| `metadata` on `ListedSession`, what a view's `sessions.list` answers (`core`, `engine`) | Its `state` and `title`; the HTTP list has `metadata` already | **Extends** it, so the view can answer `closed`. State needs an action on every worker flow |
| The composer's session menu | The notch over the conversation; its ⋯ menu | The notch is about the teammate. **Composed** from the menu parts in the app |
| Sessions in ⌘K | `Switcher`'s groups | **Extends** with one group |

| The debt | |
|---|---|
| **Removes** | The app's rule that a teammate is one conversation · the Threads plugin's own `title` and `closedAt`, before they reach `main` · the sessions view's `waiting`, a second rule for what waits on you, and its read of each session's board |
| **Adds** | None |
| **Leaves** | The view answers a teammate's 100 latest sessions, closed ones included, so the 101st can't be found · a plugin can open a teammate but can't name the session |

**Net: less.** One assumption, a thread's second name and mark, and a second rule for waits go. One call and one
field on two reads come.

## Sequence

A session owns its name and its closed mark, so Threads waits for them.

```mermaid
flowchart LR
  A["1 · Workforce part · closed, closeSession, send reopens, no waiting"] --> T["#6803 · Threads uses them, drops its own"]
  A --> W["2 · Workstation part · the screens"]
  S["the sidebar · #7041"] --> W
```

1. **The Workforce part** is its own pull request: `metadata` on the listing, `closed` in and `waiting` out
   of the view, `closeSession`, and `send`.
2. **[#6803](https://github.com/fixpoint-labs/flow-state-dev/pull/6803) is blocked on it.** It then drops `title` and
   `closedAt` from its store, writes through these calls, and its *Closed* list becomes a filter on the view.
3. **The Workstation part** doesn't wait for #6803. The thread step of `a:direct` lands with whichever of the two merges second.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size.** Sessions keep separate
history, and a teammate's memory stays shared. *If wrong:* someone expects a new session to know
nothing about the others, and it does.

**[The debt](#whats-already-here-and-the-debt), net less,** because Threads (#6803) waits for this
build's first part, so a thread has one name and one closed mark. *If wrong:* Threads ships later than it
could have. Someone with more than 100 sessions with one teammate, closed ones included, also loses the
oldest from view, though not from the server.

1. **[D1](DECISIONS.md#d1) · A teammate's list decides whether it offers sessions.** Under *Sessions*
   it does, and a direct report stays one conversation until you start a thread from it. *If wrong:* someone wants a one-off session
   with Chief of Staff and has to change its list first.
2. **[D2](DECISIONS.md#d2) · Closing hides a session and deletes nothing.** *If wrong:* someone
   thinks closed means gone, and it isn't.
3. **[D3](DECISIONS.md#d3) · Every teammate keeps its main session.** It is first, and can't be
   closed. *If wrong:* a teammate you only use for separate jobs always shows one session you don't use.

**Open: none.** Number 1 is the one to weigh.

Feature · `workstation`, `workforce`, `core` and `engine` (one field) · medium · two pull requests, the second after the sidebar
([FIX-3460](https://linear.app/fixpoint-labs/issue/FIX-3460)) · epic [FIX-3458](https://linear.app/fixpoint-labs/issue/FIX-3458)
