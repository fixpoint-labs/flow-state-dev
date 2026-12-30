# FIX-3370 · Open a session with some of its tools turned off

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **builds an app or plugin on an agent** | Every session of that agent has every tool it was built with | Opens a session and names the tools it goes without |
| **talks a reply through in a Threads side conversation** | Chief of Staff can file a task there, on that conversation's own list | The plugin turns `createTask` off. Chief of Staff asks its main conversation to file the task, with the `tell` tool it already has |
| **wants a look-but-don't-touch session** with an agent that can write | Builds a second agent with fewer tools | Turns the writing tools off for that session |
| **writes their own flow** | Can't drop a tool a mixin brought | Declares the same state and hands it to its generator |
| **turns nothing off** | Today's behaviour | The same |

## The goal, and how we'll know it's met

**Whoever opens a session with a worker can turn off some of its tools for that session, and the model can't use
them there. Any other flow can offer the same.**

| Is it the right goal? | |
|---|---|
| **The real need** | An agent's tools are fixed where it is defined. One session can't have fewer. Threads met this first ([FIX-3371](https://linear.app/fixpoint-labs/issue/FIX-3371)), and it isn't about threads |
| **Smaller, and rejected** | A line in the prompt that says "don't". The tools stay, so it is a request, not a limit |
| **Bigger, and not this issue's** | An option on every session ([D1](DECISIONS.md#d1)). Overriding instructions or model |
| **Not done if** | The tool is hidden but a call to it still runs · a flow outside Workforce can't do it · another session of the same agent loses the tool too |

```mermaid
flowchart LR
  I["two agents, one of them not a teammate · a real model"] --> A["open a session with one tool off"]
  I --> B["open a session with nothing off"]
  A --> Q["ask for exactly what that tool does"]
  B --> Q
  Q -->|"off: nothing done, another tool still works"| P["PASS"]
  Q -->|"nothing off: it is done"| P
  C["control: the state is left off"] -.->|"must FAIL"| Q
```

The check reads what was written, not what the model says.

| How we verify | |
|---|---|
| **Goal check** | `goals/core/a-session-with-tools-turned-off/` · real model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | With the tool off, nothing it writes exists after the model is asked for it, and a second tool returns a fact drawn for the run. With nothing off, the same ask writes it. Both hold for a Teammates worker and for a plain `defineFlow` agent that declares the state |
| **Input** | The ask and the fact are drawn per run. Other tools and asks must pass too |
| **Anti-game** | Don't assert on the tool list alone, or on a polite refusal |
| **Control that must fail** | `GOAL_CONTROL=ignore-option` leaves the state off when the session opens: *nothing it writes exists* must FAIL |

## What changes

![One agent with four tools. Today both of its sessions have all four. After, a session opened with createTask and hire turned off has the other two, and the other session still has all four](figures/what-changes.svg)

The agent is the same in both. Only the session on the right was opened with something turned off.

```diff
  const session = await client.flow("agent").createSession({
-   state: { workerId: "teammates.chief-of-staff" },
+   state: { workerId: "teammates.chief-of-staff", disabledTools: ["createTask", "hire"] },
  });
```

`disabledTools` is state the worker flow declares, like `workerId`. `createSession` doesn't change. Workforce's
`startSession` takes `disabledTools` and puts it there. It is set when the session opens and doesn't change. A tool
turned off is not offered to the model, and a call to it is refused.

A generator gets one new setting, which the worker flow fills from its state. Another flow does the same:

```diff
  generator({
    uses: [tasks],
+   disabledTools: (_input, ctx) => ctx.session.state.disabledTools ?? [],
  })
```

**Docs:** at release, the Workforce sessions page gains a *Turn tools off for a session* section, and the generator
page gains the setting. Both say that a flow without the state ignores it. No new page.

## How it works

```mermaid
flowchart LR
  O["createSession, with state"] --> S["the worker flow's session state"]
  S -->|"disabledTools"| G["the worker's generator"]
  T["its own tools, mixins and controls"] --> G
  G -->|"minus the named ones"| M["model"]
```

The generator already puts all its tools together in one place. It drops the named ones there, last. The setting is
needed because `createTask` comes from a mixin, and a flow has no way to remove a mixin's tool today.

## What stays as it is

- **Sessions in core**, the client, the engine and the stores. A session knows nothing about tools.
- **What an agent can do.** This only takes tools away. It can't add one.
- **What a person can do.** It limits the model. The app's own buttons and actions still work in that session.
- **Threads.** Which tools it turns off, the prompt that hands tasks to the main conversation, and its screen are
  FIX-3371's. It works without this; this makes its limit real.
- **Other sessions**, including ones the restricted session starts.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `workforce` · the session state worker flows declare, with fields fixed when a session opens | **Extends** with one field |
| `core` · the generator's one list of a turn's tools | **Extends** with a last filter |
| `workforce` · `startSession` | **Extends** with one option |
| A worker's `tools:` line | **Leaves alone.** It is per worker, and by design it can't remove a mixin's controls such as `createTask` |
| Two hand-written conditions in Workforce that drop tools on some sessions ([FIX-3318](../FIX-3318/SPEC.md)) | **Leaves alone.** They depend on the turn, not on who opened the session |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `disabledTools` on a worker's session state | Workforce's `sessionFields`; `metadata` and `tags` | **New field.** An app's session field is written after the open and is copied to the tasks it files. Metadata can be edited later |
| `disabledTools` on a generator | Its `tools` setting; wrapping each mixin | **New setting.** `tools` can't see what a mixin brings, and wrapping would copy core's merging into Workforce |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One generator setting and one state field, both public |
| **Leaves** | Prompt text can still mention a tool that is off ([FIX-2708](https://linear.app/fixpoint-labs/issue/FIX-2708)) · a coding harness's own built-in tools have their own setting, which this doesn't reach |

**Net: up, very little.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** fewer tools for one session with a worker, by a
convention other flows can follow. If wrong: another special case.

**[The debt](#whats-already-here-and-the-debt), up very little:** one setting and one field. If wrong: two public
names to retire.

1. **[D1](DECISIONS.md#d1) · It is the flow's own state, not an option on every session.** If wrong: a flow that
   doesn't follow the convention ignores the list, and someone believes a tool is off when it isn't.
2. **[D2](DECISIONS.md#d2) · You name the tools to turn off, not the ones to keep.** If wrong: a tool added later is
   on in a session that should not have it.

**Open: none.** Number 1 is the owner's direction, written down here.

Feature · `workforce`, one setting in `core` · small · no epic · FIX-3371 can use it, and doesn't wait for it
