# FIX-3370 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart TD
  I["FIX-3370 · one session with fewer tools"] --> D1["D1 · take tools away, nothing else"]
  I --> D2["D2 · name the ones to turn off"]
  D1 -.->|"opens a way to add, and to replace instructions"| X1["override the agent's settings"]
  D2 -.->|"every opener must know every tool"| X2["name the ones to keep"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A session can only take tools away

| | |
|---|---|
| **Instead of** | `overrides`: a session replaces any of the agent's settings, such as its tools, instructions or model |
| **Because** | Whoever opens the session may be a browser. Taking tools away is safe from anyone. Replacing settings needs rules on who may change what |
| **Locks in** | `disallowedTools` as a public option on a session |

![What a session can change about its agent: take tools away, chosen, beside override its settings. Decides it: a browser may open the session. Price: a different prompt needs another way](figures/d1-take-away.svg)

It comes down to who can open a session: a browser can, and it must not be able to give an agent more.

The first use needs no added tool. A Threads side conversation should still get tasks made, by asking its main
conversation. `tell` already messages another session of the same worker, so it only has to stay on.

**What would change my mind:** a session that needs a tool or a prompt its agent can't already be given by the app.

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

- **It lives on every session, in core.** The gap isn't Workforce's. Core is also the one place that sees every tool,
  controls included.
- **It limits the model, not the person.** An app action that files a task still works in that session.
- **It isn't passed on.** A task or message the session starts runs with its own agent's tools. To stop an agent
  handing work on, turn off the tool that hands it on.
- **It is fixed at open.** Nothing in this issue needs it to change, and a turn never sees its tools move.
- **A name that matches no tool turns nothing off**, and logs a warning when a turn runs. Tools are worked out per
  turn, so an open can't check them.
- **It covers a model provider's own tools too**, such as web search, by name.

## Considered and dropped

| Alternative | Why it lost |
|---|---|
| The first draft of this spec: a talk-only session with its own brief, refusals and way back (`talkOnlyFrom`) | Built around one plugin. The owner rejected it on 2026-12-22 |
| `restrictions: { tools: … }`, with room for more | Nothing else to put in it yet |
| A filter in Workforce | Leaves out every other agent, and can't see tools from core's own mixins as simply |
| A new gate on each tool call ([FIX-2686](https://linear.app/fixpoint-labs/issue/FIX-2686)) | It is for turns woken by untrusted text, decided per turn by the server. It could use the same filter |
| Adding tools to one session | The first use doesn't need it, and a browser could then give an agent more |
| No framework change: a prompt line only | Works for Threads today, and limits nothing |

<a name="settled"></a>
## Settled

**CONFIRMED** at `6eb075262`, in the real Teammates host with a scripted model ([POC](poc/tools-turned-off/README.md)):
one filter in core, with no Workforce change, takes six of Chief of Staff's 20 tools off one session. A call to one is
refused and files nothing. The main conversation keeps all 20. A session with `createTask` off gets a task filed on
its main conversation through `tell`.

Not shown: a real model, a plain flow, or a coding harness. The goal check covers the first two. Whether a real model
acts on the `tell` is FIX-3371's to check: main reads it as a message from another worker, not the user.

## Analysis

2026-12-22, watermark 2026-12-22. **Right approach.** Redone by the author for this design, without a second reader.

- **Reuse:** one filter in a function every tool already passes through. The name is `claude-code`'s.
- **Prior art:** Claude's Agent SDK takes `disallowedTools` per run. LangChain and Mastra choose tools per request.
- **Other shapes:** overrides, a list to keep, a gate on each call. All above.
- **New factors:** the Threads plugin was shown to work with no framework change, so nothing waits for this.
- **Necessity:** optional for Threads. It earns its place as a general option, at this size.
- **Ergonomics:** one option, in the call that opens the session.
- **Major concerns:** none.

## How it got here

- 2026-12-22: drafted as talk-only side conversations. Rejected as too specific to one plugin.
- 2026-12-22: redrafted around the general gap, after a prototype showed one filter covers it.
- 2026-12-22: the owner asked whether a session also needs tools added, so a thread can hand tasks to its main
  conversation. `tell` already does that.

## Notes for the implementer

- `resolveTools` in `packages/core/src/blocks/generator.ts` has two callers, the first step and the per-step refresh.
  Filter inside it, before the names are checked for duplicates. Provider tools are gathered beside it.
- The session handle a block sees needs the field. Each store must round-trip it, and a session list may show it.
- A request resumed after an approval must resolve the same tools as before.

**Open: none.**
