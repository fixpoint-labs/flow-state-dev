# FIX-3349 · A worker says how apps offer it: one ongoing session, one per piece of work, or none

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **opens Teammates** | Sees Plugin Builder in the list, though it takes work only from Plugin Manager | Sees only the workers meant for talking to |
| **writes an app with a worker list** | Leaves out the coder by testing for its flow, and any other background worker by hand | Reads `userSession` on the roster and leaves out `none` |
| **starts a conversation with a coder from their own app** | It opens, then refuses every message: no task has started in it | The same, but the roster says `none`, so an app knows not to offer it |
| **wants one ongoing conversation with a coordinator** | Every app has to decide that for itself | The worker says `ongoing`, and apps open that one. A second one still works when an app or plugin opens it |
| **wants several with a specialist** | Can open them, but no app can tell it is meant | The worker says `as-needed`, or says nothing |
| **gives a background worker a task** | It runs in a session of its own | The same |

## The goal, and how we'll know it's met

**A worker says once how apps offer it to you by default: one ongoing session, a session for each piece
of work, or none. Every app can read that default from the roster. It never stops a session from opening.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Only workers meant for direct conversation appear, with the right session behavior" ([FIX-3349](https://linear.app/fixpoint-labs/issue/FIX-3349)) |
| **Smaller, and rejected** | Hide Plugin Builder in Teammates. The next app would write the same test |
| **Bigger, and not this issue's** | FIX-3349 also asks for temporary workers. They move to [FIX-3361](https://linear.app/fixpoint-labs/issue/FIX-3361) ([D3](DECISIONS.md#d3)). Switching between conversations on screen is [FIX-3168](https://linear.app/fixpoint-labs/issue/FIX-3168) |
| **Not done if** | Teammates lists a `none` worker · any value stops a session from opening, or a message from being answered · a background worker stops taking tasks · Teammates still tests for the coding flow to build its list |

```mermaid
flowchart LR
  I["four workers: ongoing, as-needed, none, a coder"] --> S["a real Teammates server and page"]
  S --> L["the list on the page"]
  S --> R["raw requests to open and to talk"]
  S --> T["a task for the none worker"]
  L -->|"only ongoing and as-needed"| P["PASS"]
  R -->|"every session opens"| P
  T -->|"it ends done"| P
  C1["control: the setting is ignored"] -.->|"list must FAIL"| L
  C2["controls: the server refuses the open, or only the message"] -.->|"requests must FAIL"| R
```

The raw requests are there to prove the setting refuses nothing. The list is where it shows.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/lists-who-you-can-talk-to/` · real server and browser · a real model for the task and the messages · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | The page lists `ongoing` and `as-needed` and neither other. Raw requests open two new sessions with each of the four workers, and the session store holds all eight. A message to each second session is answered, except the coder's: its own flow refuses it, as today. The `none` worker's task ends done |
| **Input** | A fixture folder. Other ids, names and flows must pass too |
| **Anti-game** | Don't assert on the roster's field in place of the page, or go through `startSession`: a client that picks a session for you can hide a server that refuses |
| **Controls that must fail** | `GOAL_CONTROL=ignore-user-session`: the list must FAIL, showing all four. `GOAL_CONTROL=refuse-open`, the server refuses sessions by the setting: the store count must FAIL. `GOAL_CONTROL=refuse-message`, sessions open but `respond` refuses by the setting: the `none` worker's answer must FAIL |

## What changes

![Today one list holds Chief of Staff, Researcher and Plugin Builder, and the coder is left out by a special test. After, the list holds the workers apps offer, marked ongoing or as-needed, and Plugin Builder and the coders sit outside it, reached by tasks](figures/what-changes.svg)

Inside the green line is what an app lists by default. The worker says which side it is on. The line is
about what apps offer: the server opens a session with any of them.

**In a worker's file, or its settings at hire:**

```diff
  name: Plugin Builder
  flow: plugins
+ userSession: none    # ongoing | as-needed | none; as-needed when left out
```

| Value | The use it names | What an app does by default |
|---|---|---|
| `ongoing` | One long-lived session, like Chief of Staff's | Lists it, and opens that one session |
| `as-needed` | A session for each piece of work, like a specialist's | Lists it, and may offer *New conversation* |
| `none` | Work that comes by task, routine or message | Leaves it out of the list |

**In an app that lists workers:**

```diff
- const teammates = workers.filter((w) => w.flow !== "coder");
+ const teammates = workers.filter((w) => w.userSession !== "none");
```

Teammates sets `none` on Plugin Builder and `ongoing` on Chief of Staff. The kitchen-sink team panel offers
*Talk* only on workers that don't say `none`. Coders need no line: their flow
already answers only inside a task, so they read as `none`.

**Docs:** update the workers concept page, the Workforce and `WORKER.md` references, and *Delegating work*.
No new page.

## How it gets there

```mermaid
flowchart LR
  W["the worker's setting"] --> A["one answer: ongoing, as-needed or none"]
  F["its flow: answers only in tasks"] -->|"always none"| A
  A --> R["the roster apps read"]
  R --> L["who an app lists"]
  R --> O["which session it opens"]
```

It ends at the roster. Nothing that opens a session or takes a message reads it.

## What stays as it is

- Who can open a session with a worker, and how many. The server allows what it allows today.
- A coder answers only inside a task. Its flow does that, not this setting.
- How workers reach each other: tasks, `delegates`, workgroups, messages and `askSession`. The setting is
  about you and the worker only.
- A `none` worker can still ask you something from a task. It shows in the Inbox.
- Its routines still run. One opens a session under the worker, which you can read.
- Conversations that already exist stay readable and take your messages.
- Teammates still draws one conversation per teammate until FIX-3168.
- The Hire and Edit forms gain no field.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `hears: "task-sessions"` on the coder's flow ([FIX-2238 D1](../FIX-2238/DECISIONS.md#d1)) | **Builds on.** Closest existing entry: it says other workers' messages reach a coder only inside a task. It is per flow and unseen by apps. A worker on such a flow is always `none` |
| The check on every new worker session (`createCheck`) | **Leaves alone.** It doesn't read the setting |
| `respond`, the one door every worker flow takes your message through | **Leaves alone.** The same |
| `ensureWorkerSession` and `startSession` | **Leaves alone.** They already mean "the one conversation" and "another one" |
| Teammates' `takesTasks`, a test for the coding flow | **Replaces** where it decides who is listed. Words about coding keep it |
| A workstream is a session, not a copied worker (FIX-1883) | **Leaves alone** |
| [FIX-3295](../FIX-3295/SPEC.md) and [FIX-3351](../FIX-3351/SPEC.md), specs merged, not built | **Builds after both.** They change the same list, and FIX-3351 makes one coder into three |

| Adds | Existing piece considered | Why it doesn't fit, or how it is composed |
|---|---|---|
| `userSession`, a worker setting | `hears`, on a flow | Plugin Builder shares its flow with Plugin Manager, which you do talk to. A flow can't tell them apart |
| `userSession` on a roster entry | `settings`, through `showSettings` | It would show only what the worker wrote, not the default or the coder's `none` |

| The debt | |
|---|---|
| **Removes** | The coding-flow test behind Teammates' list |
| **Adds** | Nothing carried for later |
| **Leaves** | Nothing in Teammates' screens shows a `none` worker you hired; Chief of Staff can still list or fire it. Standing rules and a work project are set inside a conversation, so apps offer no way to give a `none` worker either. A raw request can still open a coder's conversation that refuses every message, as today |

**Net: flat.** One setting is added, and one app's private test for the same fact goes.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** how apps offer a worker, without
temporary workers. If wrong: Swarm waits longer for the half it needs.

**[The debt](#whats-already-here-and-the-debt), net flat:** one setting added, one private test
removed. If wrong: `userSession` and `hears` read as two names for one thing.

1. **[D1](DECISIONS.md#d1) · The worker says it, and apps follow it by default.** If wrong: an app that
   ignores it lists background workers, and nothing on the server stops it.
2. **[D2](DECISIONS.md#d2) · Left out, it means `as-needed`.** If wrong: once FIX-3168 is built, every new
   teammate offers *New conversation*, wanted or not.
3. **[D3](DECISIONS.md#d3) · Temporary workers wait for their first real use.** If wrong: workstreams and
   workgroups keep using roster workers until then.

**Open: none.** D1 is the one that changed after merge.

Feature · `workforce`, `teammates`, `kitchen-sink` · medium: 2 packages and 1 app, 1 setting, 1 roster field · no epic
