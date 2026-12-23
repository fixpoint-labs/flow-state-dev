# FIX-3370 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart TD
  I["FIX-3370 · one session with fewer tools"] --> D1["D1 · in the flow's own state"]
  I --> D2["D2 · name the ones to turn off"]
  D1 -.->|"means nothing on a flow with no generator"| X1["an option on every session"]
  D2 -.->|"every opener must know every tool"| X2["name the ones to keep"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · It is the flow's own state, not an option on every session

| | |
|---|---|
| **Instead of** | `disallowedTools` on `createSession`, kept on every session and applied by core |
| **Because** | Not every flow has a model or tools. An option on every session promises something many flows can't do. The flow that has the tools should declare the setting |
| **Locks in** | `disabledTools` as the name, in Workforce's session state and on a generator |

![Where a session's disabled tools live: the flow's own state, chosen, beside an option on every session. Decides it: a flow may have no generator. Price: a flow that does not declare it ignores it](figures/d1-flow-state.svg)

It comes down to who knows what a tool is: the flow does, and a session doesn't.

The price is silence. A flow that doesn't declare the state drops it when the session opens, as it does any key it
doesn't know. `startSession` always opens a worker, so it doesn't have this problem on Workforce's own flows.

**What would change my mind:** most flows declaring the same field by hand.

<a name="d2"></a>
## D2 · You name the tools to turn off

| | |
|---|---|
| **Instead of** | Naming the tools to keep |
| **Because** | An agent's tools come from its file, packages and plugins. Whoever opens the session often can't list them all, and a list to keep would drop a plugin's lookup tool without a word |
| **Locks in** | A tool added to the agent later is on in these sessions until someone names it |

![How you say which tools a session has: name the ones to turn off, chosen, beside name the ones to keep. Decides it: the opener rarely knows every tool. Price: a tool added later is on](figures/d2-turn-off.svg)

It comes down to what the opener knows: the few tools it doesn't want, rarely all the ones it does.

**What would change my mind:** the first use is keeping untrusted text away from tools. There a new tool must start
off, so it needs a list to keep.

## Decided, not asked

- **It only takes tools away.** A browser may open the session, and it must not be able to give an agent more. A
  Threads side conversation needs no added tool: `tell` already reaches the same worker's main conversation.
- **Workforce's agent and coordinator flows both follow it.** An app's own worker flow does once it passes the
  setting.
- **The generator has the filter, not the flow's `tools`.** `createTask` and `tell` come from mixins, which are added
  after a flow's own list.
- **It limits the model, not the person.** An app action that files a task still works in that session.
- **It isn't passed on.** A task or message the session starts runs with its own agent's tools. To stop an agent
  handing work on, turn off the tool that hands it on.
- **It is fixed at open**, like `workerId`. A browser can't change a session's state afterwards.
- **A name that matches no tool turns nothing off**, and logs a warning when a turn runs. Tools are worked out per
  turn, so an open can't check them.
- **It covers a model provider's own tools too**, such as web search, by name.

## Considered and dropped

| Alternative | Why it lost |
|---|---|
| The first draft of this spec: a talk-only session with its own brief, refusals and way back (`talkOnlyFrom`) | Built around one plugin. The owner rejected it on 2026-12-22 |
| The second draft: `disallowedTools` on every session | See [D1](#d1). The owner proposed this design instead on 2026-12-22 |
| `restrictions: { tools: … }`, with room for more | Nothing else to put in it yet |
| No change in core: Workforce wraps each mixin | Copies how core merges mixins, and every other flow would have to as well |
| A new gate on each tool call ([FIX-2686](https://linear.app/fixpoint-labs/issue/FIX-2686)) | It is for turns woken by untrusted text, decided per turn by the server. It could use the same filter |
| Adding tools to one session | The first use doesn't need it, and a browser could then give an agent more |
| No framework change: a prompt line only | Works for Threads today, and limits nothing |

<a name="settled"></a>
## Settled

**CONFIRMED** at `6eb075262`, in the real Teammates host with a scripted model ([POC](poc/tools-turned-off/README.md)):
one field in Workforce's session state and one generator setting take six of Chief of Staff's 20 tools off one
session. The client, engine and stores don't change. A call to one is refused and files nothing. The main
conversation keeps all 20. A session with `createTask` off gets a task filed on its main conversation through `tell`.

Not shown: a real model, a plain flow, or a coding harness. The goal check covers the first two. Whether a real model
acts on the `tell` is FIX-3371's to check: main reads it as a message from another worker, not the user.

## Analysis

2026-12-22, watermark 2026-12-22. **Right approach.** Redone by the author for this design, without a second reader.

- **Reuse:** the state a worker's session already opens with, and the generator's one list of tools.
- **Prior art:** Claude's Agent SDK takes `disallowedTools` per run, on the agent and not on a session.
- **Other shapes:** an option on every session, a list to keep, a gate on each call. All above.
- **New factors:** the Threads plugin was shown to work with no framework change, so nothing waits for this.
- **Necessity:** optional for Threads. It earns its place at this size.
- **Ergonomics:** one key, in the state that already names the worker.
- **Major concerns:** none. A flow that ignores the key is D1's price.

## How it got here

- 2026-12-22: drafted as talk-only side conversations. Rejected as too specific to one plugin.
- 2026-12-22: redrafted as an option on every session, applied by core.
- 2026-12-22: the owner asked whether a session also needs tools added. `tell` covers that case.
- 2026-12-22: the owner moved it from every session to the flow's own state, since a flow may have no generator.

## Notes for the implementer

- `generator()` in `packages/core/src/blocks/generator.ts` merges the flow's tools with its mixins' into one resolver.
  Filter after that merge, so the first step and each later one agree. Provider tools are gathered beside it.
- The field goes in `workerSessionStateSchema`, readonly like `workerId`. Both answering generators read it.
- A request resumed after an approval must resolve the same tools as before.

**Open: none.**
