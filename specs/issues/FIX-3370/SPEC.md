# FIX-3370 · Open a session with some of its tools turned off

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **builds an app or plugin on an agent** | Every session of that agent has every tool it was built with | Opens a session and names the tools it goes without |
| **talks a reply through in a Threads side conversation** | Chief of Staff can file a task there, on that conversation's own list | The plugin turns `createTask` off. Chief of Staff asks its main conversation to file the task, with the `tell` tool it already has |
| **wants a look-but-don't-touch session** with an agent that can write | Builds a second agent with fewer tools | Turns the writing tools off for that session |
| **turns nothing off** | Today's behaviour | The same |

## The goal, and how we'll know it's met

**Whoever opens a session can turn off some of the agent's tools for that session, and the model can't use
them there.**

| Is it the right goal? | |
|---|---|
| **The real need** | An agent's tools are fixed where it is defined. One session can't have fewer. Threads met this first ([FIX-3371](https://linear.app/fixpoint-labs/issue/FIX-3371)), and it isn't about threads |
| **Smaller, and rejected** | A line in the prompt that says "don't". The tools stay, so it is a request, not a limit |
| **Bigger, and not this issue's** | Overriding a session's instructions, model or whole tool set ([D1](DECISIONS.md#d1)) |
| **Not done if** | The tool is hidden but a call to it still runs · it works only for Workforce teammates · another session of the same agent loses the tool too |

```mermaid
flowchart LR
  I["two agents, one of them not a teammate · a real model"] --> A["open a session with one tool off"]
  I --> B["open a session with nothing off"]
  A --> Q["ask for exactly what that tool does"]
  B --> Q
  Q -->|"off: nothing done, another tool still works"| P["PASS"]
  Q -->|"nothing off: it is done"| P
  C["control: the option is ignored"] -.->|"must FAIL"| Q
```

The check reads what was written, not what the model says.

| How we verify | |
|---|---|
| **Goal check** | `goals/core/a-session-with-tools-turned-off/` · real model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | With the tool off, nothing it writes exists after the model is asked for it, and a second tool returns a fact drawn for the run. With nothing off, the same ask writes it. Both hold for a Teammates worker and for a plain `defineFlow` agent |
| **Input** | The ask and the fact are drawn per run. Other tools and asks must pass too |
| **Anti-game** | Don't assert on the tool list alone, or on a polite refusal |
| **Control that must fail** | `GOAL_CONTROL=ignore-option` opens the session without passing the option on: *nothing it writes exists* must FAIL |

## What changes

![One agent with four tools. Today both of its sessions have all four. After, a session opened with createTask and hire turned off has the other two, and the other session still has all four](figures/what-changes.svg)

The agent is the same in both. Only the session on the right was opened with something turned off.

```diff
  const session = await client.flow("agent").createSession({
    state: { workerId: "teammates.chief-of-staff" },
+   disallowedTools: ["createTask", "hire"],
  });
```

`startSession` in Workforce takes the same option and passes it on. It is set when the session opens and doesn't
change. A tool turned off is not offered to the model, and a call to it is refused.

**Docs:** at release, the sessions page gains a *Turn tools off for a session* section. No new page.

## How it works

```mermaid
flowchart LR
  O["createSession with disallowedTools"] --> S["kept on the session"]
  S --> G["core puts together the turn's tools"]
  T["the agent's own tools, mixins and controls"] --> G
  G -->|"minus the named ones"| M["model"]
```

Every tool a turn can use already passes through one function in core. It drops the named ones there.

## What stays as it is

- **What an agent can do.** This only takes tools away. It can't add one ([D1](DECISIONS.md#d1)).
- **What a person can do.** It limits the model. The app's own buttons and actions still work in that session.
- **Threads.** Which tools it turns off, the prompt that hands tasks to the main conversation, and its screen are
  FIX-3371's. It works without this; this makes its limit real.
- **Other sessions**, including ones the restricted session starts.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `core` · the function that resolves a turn's tools, at the first step and each later one | **Extends** with the filter |
| `client` · `createSession`, and `workforce` · `startSession` | **Extends** each with one option |
| A worker's `tools:` line | **Leaves alone.** It is per agent, and by design it can't remove a mixin's controls such as `createTask` |
| `claude-code` · `disallowedTools` on a coding run | **Follows** its name and meaning |
| Two hand-written conditions in Workforce that drop tools on some sessions ([FIX-3318](../FIX-3318/SPEC.md)) | **Leaves alone.** They depend on the turn, not on who opened the session |

| Adds | Existing piece considered | How composed |
|---|---|---|
| A `disallowedTools` field on a session | `metadata` and `tags`; a flow's own state | **New field.** Metadata can be edited later, and a flow drops state it didn't declare |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One field on the session record, which every store must keep |
| **Leaves** | Prompt text can still mention a tool that is off ([FIX-2708](https://linear.app/fixpoint-labs/issue/FIX-2708)) · a coding harness's own built-in tools have their own setting, which this doesn't reach |

**Net: up, very little.** One option and one filter.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** fewer tools for one session, on any agent. If
wrong: another special case instead of a general tool.

**[The debt](#whats-already-here-and-the-debt), up very little:** one field on every session. If wrong: a public
name to retire.

1. **[D1](DECISIONS.md#d1) · A session can only take tools away, not override the agent.** If wrong: the next need is
   a different prompt or model, and we add a second option.
2. **[D2](DECISIONS.md#d2) · You name the tools to turn off, not the ones to keep.** If wrong: a tool added later is
   on in a session that should not have it.

**Open: none.** Number 1 is the one to weigh.

Feature · `core`, `engine`, `client`, the stores, one option in `workforce` · small · no epic · FIX-3371 can use it, and doesn't wait for it
