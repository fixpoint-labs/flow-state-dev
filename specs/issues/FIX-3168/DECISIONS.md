# FIX-3168 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart LR
  I["FIX-3168 · several sessions"] --> D1["D1 · the teammate's list decides"]
  I --> D2["D2 · close hides, deletes nothing"]
  I --> D3["D3 · a main session, always"]
  D1 -.->|"a second setting for one question"| X1["a switch per app or per person"]
  D2 -.->|"a task loses the session it was filed in"| X2["close deletes"]
  D3 -.->|"nowhere for a teammate's message to land"| X3["only the sessions you start"]
```

The epic settled that several sessions with a teammate are in, that the sidebar owns who is listed,
and that this issue owns a session's name, start and close
([ER-3 and the seams](../../epics/FIX-3458/DECISIONS.md#who-owns-what)).

<a name="d1"></a>
## D1 · A teammate's list decides whether it offers sessions

| | |
|---|---|
| **Instead of** | *New session* on every teammate, or a switch for the whole app or for each person |
| **Because** | `userSession` already says it. `ongoing` is one long-lived session and `as-needed` is a session for each piece of work. The person sets it with the **List** field. A second switch would answer the same question twice, and the two could disagree |
| **Locks in** | Under *Sessions*, a teammate offers *New session*. Under *Direct Reports* it doesn't. A direct report that already has other sessions shows the composer's menu, so none is lost: you moved it, or you started a thread from one of its replies. One thread with Chief of Staff is enough. It is still only what the screen offers: the server opens any session ([FIX-3349 D1](../FIX-3349/DECISIONS.md#d1)) |

**What would change my mind:** people move Chief of Staff to *Sessions* only to get a side session.

![D1 trade-off: the teammate's list decides, chosen, beside New session on every teammate. Decided by a direct report you talk to all day; the price is that a one-off side session needs a change of list](figures/d1-who.svg)

It comes down to a direct report you talk to all day: one conversation has nothing to pick, so its
screen has nothing to manage.

<a name="d2"></a>
## D2 · Closing hides a session and deletes nothing

| | |
|---|---|
| **Instead of** | Closing deletes the session |
| **Because** | The epic is not done if "a teammate's earlier session can't be found". Tasks also link to the session that filed them and answer there. A deleted one leaves them with nowhere to go |
| **Locks in** | A closed session leaves the list and sits under *Closed*, at its end. ⌘K finds it. Writing in it through Workforce's `send`, as Workstation and Threads do, opens it again; a teammate's message to it doesn't. Its tasks go on. A session that is answering or waits on you can't be closed. If a closed one waits on you later, it is back in the list until you answer. There is no delete here |

**What would change my mind:** people ask to remove a session's words for good. That is a delete, with
its own warning, and not a meaning of *Close*.

![D2 trade-off: close hides, chosen, beside close deletes. Decided by a task filed in the session; the price is that closed sessions pile up](figures/d2-close.svg)

It comes down to a task filed in the session: its question and its answer both need that session.

| Question | Answer |
|---|---|
| **Who owns the mark?** | The person whose session it is |
| **Where is it kept?** | On the session, on the server, so each window and app agrees |
| **Who can change it?** | That person, through the call that renames a session today. No teammate is given a tool that does. That is a convention, not a guard: a block that runs in the session could |
| **Which apps read it?** | Any app or plugin that reads the worker sessions view. Threads keeps no name or mark of its own ([Sequence](SPEC.md#sequence)) |
| **What happens to today's values?** | A session with no mark is open |

<a name="d3"></a>
## D3 · Every teammate keeps its main session

| | |
|---|---|
| **Instead of** | Only the sessions you start, for a teammate under *Sessions* |
| **Because** | Another teammate's message to you through it (`main:`) and its routines go to the main session. Without one, each would have to guess a session, or open a new one every time |
| **Locks in** | Today's conversation becomes *Main*: first in the list, never closed or renamed. A teammate with only that session looks as it does today, plus a way to start another |

**What would change my mind:** people under *Sessions* never write in *Main*. Then it shows only once
something lands in it.

![D3 trade-off: a main session always, chosen, beside only the sessions you start. Decided by a message or a routine that arrives on its own; the price is one session you may not use](figures/d3-main.svg)

It comes down to a message that arrives on its own: it needs one known place that you will see.

## Decided, not asked

- **A small model names a session by its topic,** in a few words ("Trip Planning"), from the first line that says one ("Hi" doesn't). It
  runs beside the answer, on the model Settings has for small helper jobs, until the session has a name:
  one call for most sessions. A name you gave stands, also one given meanwhile. Renaming to nothing keeps the old name.
- **A session can be pinned to the rail,** several of one teammate's beside its own pin. *Pin* over the
  conversation pins the open session, or the teammate on *Main*; the list pins one without opening it. A pin
  shows its session's initials and marks what waits on you there. A closed session is off the rail until it is written in.
- **Picking a teammate opens the session you last had open with it** since the page loaded, else *Main*. Nothing is saved.
- **An empty new session is reused.** *New session* pressed twice doesn't make two.
- **The list under a teammate** shows *Main* and the five latest, then *Show all*, then *Closed*.
- **A session that isn't open says two things:** that it is answering, and that it waits on you. *Main*
  keeps its unread count. The view has no time for the last answer, only for the last change, and a
  rename or a task moves that.
- **Workforce's `send` reopens,** so each app that writes gets it. It clears the mark first, so a failed send
  leaves the session open and never loses it. There is no separate call to reopen: nothing would use it.
  Workstation gives the name.
- **What waits on you has one source,** `inboxViewRef()`, for each session, open or not. The feed gives the words and
  the unread count. The sessions view's `waiting` goes: it also counted failed tasks, and it read a board per session.
- **Memory stays shared.** It is what the teammate knows about the person, and D1's one long
  conversation has the same. A session without it is another setting, and nobody has asked for it.
- **The page keeps a live feed** for each main session, as today, and for the open one. The rest are
  read from the two views, so 50 sessions don't open 50 feeds. The tab's title and *Notify me* count all of them.
- **"Which session" has one owner.** The open teammate and session are one value in the app. Every
  reader takes the session from it: the conversation, content tabs, the right panel, the address,
  Back, follow-ups and *New routine*.
- **A teammate's status** is its busiest or most pressing session's, not only *Main*'s.

## Considered and dropped

| Alternative | Why it lost |
|---|---|
| Threads merges first with its own mark, and this build moves it over | A thread closed in one place would show open in the other until then, and saved threads would need the move |
| A record of sessions in Workstation | The epic: no second list. The view already answers it |
| The closed mark as a workforce session field | Those are written once and by an action each worker flow must have. An app's own flow has none |
| Closed worked out from the time it was closed and your last turn since | The browser's clock would write one and the server's the other, so a slow clock could make *Close* do nothing. It also needs a rule for which kinds of turn are yours |
| A closed session that waits on you is marked open for good | Something must write that, with no person there. Reading it from the two views needs no write |
| Threads left out of the list and menu | One that waits on you would have no mark there, and ⌘K couldn't find it |
| The closed mark kept in the browser | Another window would still show it, and FIX-3286 shows how such choices get lost |
| The list only in the composer | With the sidebar open, you couldn't see which session waits on you |
| The list only in the sidebar | It folds away, and *Direct Reports* doesn't have one |

## Analysis

2026-12-30, by a reader who didn't write this. **Right approach, with changes.** Reuse: extends the
metadata call, the sessions view, the app's menus and `Switcher`. Prior art: [Mastra](https://mastra.ai/docs/memory/threads-and-resources)
keeps a title and metadata on a thread, and [Codex](https://developers.openai.com/codex/app-server)
archives a thread and restores it, deleting nothing. New since: FIX-2402 wants the same two things.
Necessity: yes. Ergonomics: two calls and one field; naming stays on the plain client.

- **Folded:** history is separate and memory is shared, now said and checked · no dot for "something
  new", since nothing on the server says it · one rule for "waits on you" · `send` reopens · threads'
  second name and mark are named as debt · closed sessions count toward the 100.
- **The goal,** checked by a reader who saw only the goal: the check now proves that a session keeps its
  own words, uses the composer's menu, and has a control for each leg.

## Notes from review

For the implementer, from the analysis:

- Dropping `waiting` from the sessions view also drops its board reads, one per listed session. It is a published type, so it needs a changeset.
- `needsOf`'s keys drive *Notify me*. When it moves to the inbox, a wait already seen must not notify again.
- `taskIn` in `App.tsx` drops a task link whose session isn't a main one. Each row's notifications read one session.
- The metadata call merges, so reopening writes a value. Leaving the key out changes nothing.
- Alt+↑ and Alt+↓ still step by teammate.

From review, for #6803:

- Its sheet sends with the plain client, which doesn't reopen. It needs Workforce's `send`, which a plugin's
  screen can import from `@flow-state-dev/workforce/browser`.
- Its tab would then list from the teammate's 100 latest sessions, not from its whole store.
- Its *Needs you* comes from a `suspended` turn. It should read `inboxViewRef()`, as `needsOf` will, so the tab and
  the teammate's mark agree.

## How it got here

- **Jake, on trying it, 2026-12-30** — the first line made a poor name ("just kind of titling it what I typed"),
  so a model writes it. A single session can be pinned.
- **Second review, 2026-12-30** — one source for what waits on you, no `waiting` on the view, no `reopenSession`,
  and nothing saved about the last open session.
- **Review, 2026-12-30** — the draft let Threads keep its own name and mark and called the gap debt. Now the
  session owns both, and #6803 waits for the Workforce part.
- **Draft** — one conversation per teammate is an assumption in the app, not on the server. The
  sessions, their titles and a live view of them exist; this makes the open session one value, adds a
  closed mark, and lets the teammate's list decide who offers it.
