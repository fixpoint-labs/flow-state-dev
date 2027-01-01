# FIX-3516 · Artifacts: apps keep what the user enters across reloads and sessions

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **logs an update in the Release Tracker, then reloads** | The entry is gone. Only Markdown or JSON copied out first survives | The entry is there when the app starts again |
| **opens the tracker next week, or after the desktop app relaunches** | Starts empty | Their entries are there. The record is theirs, not the window's |
| **asks Maker for a change to the tracker** | Would start empty, and nothing carries over anyway | Version 2 opens onto the entries version 1 kept |
| **compares versions, opens an older version, edits a draft, or sees a gallery picture of an app** | The apps run and forget | Those apps run on a read-only copy (pictures on none). Only the artifact's own page, on its newest version, saves |
| **fills an app's storage** | Not possible: memory only | The app's own save fails the way a full browser storage fails. The page says so in words. What was saved stays |
| **deletes the artifact, or presses *Start fresh*** | Nothing to delete | The saved data goes with the artifact, or on its own for *Start fresh*. The app starts empty and the versions stay |

The user in the task that raised this wants to track release progress in one app over time. The
workaround, copying entries out as Markdown or JSON, asks them to be the database.

## The goal, and how we'll know it's met

**Someone who saves something in an Artifacts app finds it there the next time they open that app, after a reload, a new session, or the desktop app relaunching.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Track release progress in it over time" (task `task_6aac430b8a044807a41d`, artifact `a-593e1621-2442`). Over time means past one window |
| **Smaller, and rejected** | "Data survives a reload in the same window." Shippable with the browser's own storage, and it fails the named user: the desktop app gets a new address on each launch, so that storage starts empty ([FIX-3286](https://linear.app/fixpoint-labs/issue/FIX-3286)) |
| **Bigger, and not this issue's** | Apps that share data with each other or with other people, and Maker reading an app's data to answer questions about it. Neither is asked for. Named, not built |
| **Not done if** | The check reloads one window and never opens a new session · the entry is put in by the test, not written by the app · a preview or a comparison wrote over the real data · the server record exists but the app still starts empty · a second entry replaces the first, or a removed entry comes back · two artifacts using the same key names see each other's data · a write followed at once by a reload is lost · a long entry comes back cut · a change by Maker wipes the data |

```mermaid
flowchart LR
  I["a fixture app · a second app with other keys"] --> A["the app's own button writes an entry · in a real browser"]
  A --> R["reload · restart the server · open in a fresh browser at a new address"]
  R --> T["what the app draws in its box"]
  T -->|"shows the entry every time"| P["PASS · goal met"]
  C["control · memory-only, as today"] -.-> A
  T -.->|"under the control"| F["must FAIL · entry missing after reload"]
```

The check reads what the app draws, not the server record. A record nobody reads back is not a kept entry.

| How we verify | |
|---|---|
| **Goal check** | `goals/artifact-app-data/keeps-what-an-app-saves/` · no model · run by the implementer at completion, in a real browser (handed to `fsd-qa` only if it can't) · verdict in the implementation PR. The implementer also runs the real Release Tracker once by hand and says so: its source was not read for this spec |
| **Signal** | A per-run random entry, written by the app's own *Log update* button, is drawn after a reload, after a server restart on the same data folder, and in a fresh browser at a new address, cumulatively: three of three. A second entry, a removed entry and a 150,000-character entry come back as written |
| **Input** | A fixture app in the production frame (same sandbox and policy) that logs entries under its own key names. A second app with the same key names must not see the first's entries. A second app with other keys must pass too. A new version saved between two reloads keeps the entries |
| **Anti-game** | Don't assert on the record, the shim alone, or text in the fixture's HTML. Don't write through the test's own storage calls. Reload straight after the click, with no wait |
| **Control that must fail** | `GOAL_CONTROL=memory-only`, today's frame from the #6876 branch, must FAIL on *entry drawn after a reload*. `GOAL_CONTROL=browser-only` (the page's own storage, D1's loser) must FAIL on *entry drawn in a fresh browser at a new address*. The PR shows both before the PASS |

## What changes

<img src="figures/keeps.svg" width="940" alt="Where an app's saved data lives, today and after: memory inside the closed box, against a copy on the server that the page puts back at the next start" />

Read each row left to right. Today the box holds everything and the page and server know nothing.
After, the box still answers reads at once, and the page carries each change to one record per
artifact on the server and puts it back at the next start. The box stays closed: no network, no
page origin, data only by message.

**What Maker is told about apps** (`about` of the app kind):

```diff
- … alert, confirm, prompt and downloads don't work: ask and answer in the page. localStorage works but is forgotten when the page reloads.
+ … alert, confirm, prompt and downloads don't work: ask and answer in the page. localStorage is kept for this artifact, as text, up to 200,000 characters, and a new version opens onto what an older one saved: read it defensively and keep old key names working.
```

**Docs:** update the Artifacts plugin README (on #6876) with a short *What an app keeps* section
(where it lives, that versions share it, the limit, *Start fresh*). No `apps/docs` page: the
plugin isn't a framework surface.

## How it reaches the server

```mermaid
flowchart LR
  B["app in the closed box"] -->|"set, remove, clear"| P["page · knows the artifact"]
  P -->|"one change at a time"| S["save action"]
  S --> R["record per artifact"]
  R -->|"read before start"| P
  P -->|"fills localStorage"| B
```

The page takes the artifact from what it is showing, never from the message. Everything the box
sends is untrusted, since app code can post to the page directly. The prelude knows the limit and
the running size, so an app's own save fails at once, as a full browser storage does. The page
keeps changes in order, sends them and flushes on hide or unload. The server checks again where
the record is written, and never creates one for an artifact that is gone.

## What stays as it is

- The closed box: policy, sandbox and the limits in `ui/frame.ts` (PR #6876). No network, no page origin.
- `sessionStorage` stays in memory: it means "this session" by definition.
- The page's own browser storage (running marks, Maker orders, hidden tasks) is the page's, not the app's.
- Exports, templates and `makeFromTemplate` carry no saved data. An exported app starts empty.
- Version content, the 300/30/200,000 limits, and Maker's tools. Maker gets no tool for app data.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The prelude's in-memory `localStorage` shim, `ui/frame.ts` on #6876. The job "keep what an app's user enters" has this one entry | **Extends.** It keeps its synchronous reads and gains a fill at start and a message on each change. This would be the **first** durable way to do the job. Searched `localStorage` across `packages/` and `apps/` on `main`, and `artifact-data` and `appData` across `plugins/` on #6876, #7100 and #7131: the hits are the page's own settings |
| `artifact-content/*`, a lazy user-scoped collection keeping version text (`collection`, `resource`; `kit/store.ts`) | **Builds on.** Same kind of record, same scope, same flow |
| `change()` and `dropped()`, the one step that saves the list and deletes the content no version holds (`kit/store.ts`, `ui/rules.ts`) | **Extends.** `dropped()` returns content keys only, so `change()` also diffs artifact ids before and after, and deletes the data of each id that left: `remove`, `moveInto`, `clearSample` and the sample's clean-up all pass there |
| #7100's `changeTalk`, `dropTalk`, `joinTalk` (`kit/comments.ts`, open, not on #6876): a second per-artifact record with its own drop and join | **Composes.** One per-artifact record helper serves both, so data and comments don't get two copies of create-on-first, retry and drop. They differ on `moveInto` (comments join, data keeps the target's), so the build rebases on whichever lands second |
| `heard()`, the one check of what the box says (`ui/frame.ts`) | **Extends.** One more thing it can hear |
| #6876, FIX-3411: "localStorage works but is forgotten", in the app instruction | **Amends** that line and the prelude comment. Nothing else in it changes |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| A collection `artifact-data/*`, one record per artifact, and a named `LIMITS.data` | `collection` · `artifactContent`, `changeTalk`; and the `artifacts` library record | **Extends** the per-artifact record helper above. `artifactContent` has no read-modify-write and its records never change. The library record would put every app's data on every list read |
| An action to change the data and one to clear it | `flow` · `rename`, `remove` | **Extends** their `handler` and `answering` shape. The collection joins `contentResources`, so every handler that calls `change()` declares it |
| A view to read the data | `view` · `content`, `useContent` | **New.** `content` caches forever and a version never changes, which is wrong for mutable data |

| The debt | |
|---|---|
| **Removes** | The prelude's "forgotten on reload" behaviour and its comment |
| **Adds** | One more record kind to delete with an artifact, and a fill-and-message protocol in the prelude. Permanent by design: the box must stay closed |
| **Leaves** | Two open windows of one app don't see each other's changes live: changes merge per key on save, so nothing is lost, and the other window sees it at its next start. Not filed: no user has asked. The library's 300-artifact limit now also bounds data, up to 60 million characters per user in the worst case |

**Net: up, slightly.** One record kind and one message are added and nothing is removed but a
stub. The job had one entry and still has one. A per-artifact helper shared with comments keeps it from being up by a third copy.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** an entry survives a reload, a restart and a new address. If wrong: we ship persistence in one window and the desktop user still loses their tracker.

**[The debt](#whats-already-here-and-the-debt), net up slightly:** one record kind and one message added, nothing removed but a stub. If wrong: a second store for app data someone has to keep in step.

1. **[D1](DECISIONS.md#d1) · What an app saves lives on the server, beside the user's artifacts.** If wrong: an app's data is counted and removed with artifacts, and a user who never relaunches pays a read at each start for nothing.
2. **[D2](DECISIONS.md#d2) · The data belongs to the artifact: every version opens onto it.** If wrong: a changed app meets data in an old shape, and the user's way out is *Start fresh*.
3. **[D3](DECISIONS.md#d3) · One artifact's app saves 200,000 characters at most.** If wrong: a long log is refused sooner than the user expects. Raising it later is cheap.

**Open: none.** Number 2 is the one to weigh. Build dependency: the code this changes is the
Artifacts plugin in [PR #6876](https://github.com/fixpoint-labs/flow-state-dev/pull/6876), not yet on
`main`. This spec was read against that branch at `b01919648c`, and **the build cannot start until
#6876 merges**. The spec itself can merge first.

Improvement · `plugins/artifacts` · medium · no epic (child of FIX-3411)
