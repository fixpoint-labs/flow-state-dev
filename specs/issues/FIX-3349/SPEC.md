# FIX-3349 · A worker says how you work with it: one ongoing session, one per piece of work, or none

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **opens Teammates** | Sees Plugin Builder in the list, though it takes work only from Plugin Manager | Sees only the workers they can talk to |
| **writes an app with a worker list** | Leaves out the coder by testing for its flow, and any other background worker by hand | Reads `userSession` on the roster and leaves out `none` |
| **starts a conversation with a coder from their own app** | It opens, then refuses every message: no task has started in it | Is refused when it opens, and told to give the worker a task |
| **wants one ongoing conversation with a coordinator** | Any client can open a second one | A second one is refused in apps. `fsdev run` may still open one |
| **wants several with a specialist** | Can open them, but no app can tell it is meant | The worker says `as-needed`, or says nothing |
| **gives a background worker a task** | It runs in a session of its own | The same |

## The goal, and how we'll know it's met

**A worker says once how you work with it: one ongoing session, a session for each piece of work, or
none. Every app can list it and open it that way.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Only workers meant for direct conversation appear, with the right session behavior" ([FIX-3349](https://linear.app/fixpoint-labs/issue/FIX-3349)) |
| **Smaller, and rejected** | Hide Plugin Builder in Teammates. The next app would write the same test, and the conversation would still open |
| **Bigger, and not this issue's** | FIX-3349 also asks for temporary workers. They move to [FIX-3361](https://linear.app/fixpoint-labs/issue/FIX-3361) ([D3](DECISIONS.md#d3)). Switching between conversations on screen is [FIX-3168](https://linear.app/fixpoint-labs/issue/FIX-3168) |
| **Not done if** | A worker is hidden but a user can still talk to it · only the client refuses · a background worker stops taking tasks · Teammates still tests for the coding flow to build its list |

```mermaid
flowchart LR
  I["four workers: ongoing, as-needed, none, a coder"] --> S["a real Teammates server and page"]
  S --> L["the list on the page"]
  S --> R["raw requests to open and to talk"]
  S --> T["a task for the none worker"]
  L & R & T -->|"each as its worker says"| P["PASS"]
  C["control: the setting is ignored"] -.-> S
  R -.->|"under the control"| F["must FAIL · let in"]
```

The requests skip our own client, so a check that lives only there can't pass.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/lists-who-you-can-talk-to/` · real server and browser · a real model for the task, none elsewhere · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | The page lists `ongoing` and `as-needed` and neither other. The session store holds one conversation for `ongoing` after an attempt at its own id and one at a new id, two for `as-needed`, and none for `none` and the coder. The `none` worker's task ends done. Then its routine runs and files a task, which ends done too. Another worker messages it. A raw message to the session each of those opened is refused, and starts no model turn |
| **Input** | A fixture folder. Other ids, names and flows must pass too |
| **Anti-game** | Don't assert on the roster's field or go through `startSession`. Both can pass while the server still opens the conversation |
| **Control that must fail** | `GOAL_CONTROL=ignore-user-session`: the list, the store counts and the refused message must all FAIL. On today's `main`, the coder's conversation opens |

## What changes

![Today one list holds Chief of Staff, Researcher and Plugin Builder, and the coder is left out by a special test. After, the list holds the workers you can talk to, marked ongoing or as-needed, and Plugin Builder and the coders sit outside it, reached by tasks](figures/what-changes.svg)

Inside the green line is what an app lists. The worker decides which side it is on, not the app.

**In a worker's file, or its settings at hire:**

```diff
  name: Plugin Builder
  flow: plugins
+ userSession: none    # ongoing | as-needed | none; as-needed when left out
```

| Value | The use it names |
|---|---|
| `ongoing` | One long-lived session, like Chief of Staff's |
| `as-needed` | A session for each piece of work, like a specialist's |
| `none` | You open none. The server still opens its own, for tasks, routines and messages |

**In an app that lists workers:**

```diff
- const teammates = workers.filter((w) => w.flow !== "coder");
+ const teammates = workers.filter((w) => w.userSession !== "none");
```

Teammates sets `none` on Plugin Builder and `ongoing` on Chief of Staff. The kitchen-sink team panel offers
*Talk* only where a conversation can open. Coders need no line: their flow
already answers only inside a task, so they read as `none`.

**Docs:** update the workers concept page, the Workforce and `WORKER.md` references, and *Delegating work*.
No new page.

## How it gets there

```mermaid
flowchart LR
  W["the worker's setting"] --> A["one answer: ongoing, as-needed or none"]
  F["its flow: answers only in tasks"] -->|"always none"| A
  A --> R["the roster apps read"]
  A --> C["the check when a session opens"]
  A --> M["the check when you send a message"]
```

## What stays as it is

- How workers reach each other: tasks, `delegates`, workgroups, messages and `askSession`. The setting is
  about you and the worker only.
- A `none` worker can still ask you something from a task. It shows in the Inbox.
- Its routines still run. One opens a session under the worker, which you can read but not talk in.
- Conversations that already exist stay readable. With an `ongoing` or `as-needed` worker they also take your messages.
- Teammates still draws one conversation per teammate until FIX-3168.
- The Hire and Edit forms gain no field.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `hears: "task-sessions"` on the coder's flow ([FIX-2238 D1](../FIX-2238/DECISIONS.md#d1)) | **Builds on.** Closest existing entry: it says other workers' messages reach a coder only inside a task. It is per flow and unseen by apps. A worker on such a flow is always `none` |
| The check on every new worker session (`createCheck`) | **Extends.** Refuses a conversation you open |
| `respond`, the one door every worker flow takes your message through | **Extends.** Refuses your message to a `none` worker outside a task |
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
| **Leaves** | Nothing in Teammates' screens shows a `none` worker you hired; Chief of Staff can still list or fire it. Standing rules and a work project are set inside a conversation, so a `none` worker has neither |

**Net: flat.** One setting is added, and one app's private test for the same fact goes.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** how you talk to a worker, without
temporary workers. If wrong: Swarm waits longer for the half it needs.

**[The debt](#whats-already-here-and-the-debt), net flat:** one setting added, one private test
removed. If wrong: `userSession` and `hears` read as two names for one thing.

1. **[D1](DECISIONS.md#d1) · The worker says it, and the server holds it.** If wrong: an app with a good
   reason to open a conversation with a `none` worker has to change the worker.
2. **[D2](DECISIONS.md#d2) · Left out, it means `as-needed`.** If wrong: once FIX-3168 is built, every new
   teammate offers *New conversation*, wanted or not.
3. **[D3](DECISIONS.md#d3) · Temporary workers wait for their first real use.** If wrong: workstreams and
   workgroups keep using roster workers until then.

**Open: none.** D3 is the one to weigh.

Feature · `workforce`, `teammates`, `kitchen-sink` · medium: 2 packages and 1 app, 1 setting, 1 roster field · no epic
