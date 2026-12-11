# Architecture Overview

`@flow-state-dev` gives you five composable block kinds — **handler**, **generator**, **evaluator**, **sequencer**, **router** — and a runtime that handles execution, streaming, state persistence, retries, and client rendering so you don't have to.

You define flows composed of blocks. The framework does the rest.

This document provides the system-level view. For deep dives into each subsystem, see the companion docs linked throughout.

## The idea in 30 seconds

Every AI feature needs the same infrastructure: call an LLM, stream the response, manage state, handle errors, sync with the UI. Teams rebuild this for every project. `@flow-state-dev` makes these concerns framework primitives.

```ts
// Define blocks
const chat = generator({ name: "chat", model: "openai/gpt-6-luna", prompt: "..." });
const track = handler({ name: "track", execute: async (input, ctx) => {
  await ctx.session.incState({ count: 1 });
  return input;
}});

// Compose into a pipeline
const pipeline = sequencer({ name: "pipeline" })
  .step(chat)
  .step(track)
  .rescue([{ when: [Error], block: fallback }]);

// Expose as a flow
export default defineFlow({
  kind: "my-app",
  actions: { chat: { block: pipeline } },
  session: { stateSchema },
})();
```

The framework gives you: SSE streaming with resume, atomic state operations, retry policies, rescue boundaries, lifecycle hooks, typed client SDK, React hooks — all from this definition.

## Package structure

Six packages with strict dependency boundaries:

```
@flow-state-dev/contracts  Zero-dependency shared layer (item taxonomy + leaf types)
@flow-state-dev/core       Isomorphic builders, type contracts, item taxonomy
@flow-state-dev/engine     Execution runtime, stores, SSE streaming, HTTP routes
@flow-state-dev/client     Isomorphic API client (actions, sessions, streams)
@flow-state-dev/react      React hooks and renderers (wraps client)
@flow-state-dev/testing    Test harnesses and mocks
@flow-state-dev/fsdev      Terminal interface (the fsdev command)
apps/devtool               First-party inspector app
```

## Dependency graph

```
core ─────────────────────────────────┐
  ↑                                   │
  ├── engine                          │
  │     ↑                             │
  │     ├── testing                   │
  │     └── cli ─── testing           │
  │                                   │
  ├── client ─────────────────────────┤
  │     ↑                             │
  │     └── react ────────────────────┘
  │           ↑
  │           └── apps/devtool
  └── client
```

**Boundary rules (locked):**
- `contracts` imports no workspace package and declares no dependencies — it is the zero-dependency layer the item taxonomy, its pure helpers, and the leaf types live in. `core` re-exports every symbol from its original path, so consumers importing them from `@flow-state-dev/core` are unaffected. Browser code (`client`, `react`) value-imports the canonical helpers from `contracts` instead of hand-mirroring them; `core` stays type-only for those packages.
- `engine` never depends on `react` or `client` — the execution engine knows nothing about transport consumers
- `client` never depends on `engine` or `react` — works in any JavaScript environment
- `react` has no transport logic — it wraps `client` with hooks and renderers
- `fsdev` uses `engine` + `testing`, never `react` or `client`
- `apps/devtool` uses only public APIs from `client` and `react`
- Kits ([kits.md](kits.md)): `core` defines them (`defineKit`, `slot`) with no Node import; `engine` installs them (`createFlowState({ kits })`) and reads a kit's folder through its Node-only `@flow-state-dev/engine/folder` subpath. Only a kit's server entry, the module that names its folder reader, imports that subpath.

## Core abstractions

### Blocks — the five kinds

Every piece of logic in the framework is one of exactly five block kinds:

| Kind | What it does | When to use it |
|------|-------------|----------------|
| **handler** | `input → execute → output` | Validation, data transforms, state mutations, tool implementations |
| **generator** | LLM call with framework-managed tool loop | Chat, structured extraction, agent tool use, any AI generation |
| **evaluator** | Typed questions to an evaluation model, one call | Classification, triage, scoring: any model call your code branches on |
| **sequencer** | Fluent DSL composing blocks into pipelines | Building multi-step workflows with branching, parallelism, error recovery |
| **router** | Runtime block selection based on input or state | Dispatching to different pipelines based on mode, intent, or conditions |

All blocks share the same execution contract: `block.run(input, ctx)`. This uniformity means any block can be composed with any other block. See [Blocks](./blocks.md).

### Flows — the entry point

A flow ties blocks to **actions** (entry points), **scopes** (state containers), and **lifecycle hooks**:

```ts
const myFlow = defineFlow({
  kind: "my-flow",
  actions: {
    chat: { inputSchema, block: chatPipeline, userMessage: (i) => i.message }
  },
  session: { stateSchema, resources: { ... }, client: { expose: [...] } },
  user: { stateSchema, client: { expose: [...] } },
  views: { ... },   // a value computed for a screen: defineView({ scope, block })
});
```

Actions are the flow's public API. Clients call them by name. Each action maps to a root block that the framework executes. See [Flows and Actions](./flows-and-actions.md).

### Scopes — state that scales

Four nested state scopes, each with typed atomic operations:

```
request → session → user → org
(one run)  (conversation)  (across sessions)  (shared across users)
```

Each scope provides `patchState`, `setState`, `incState`, `pushState`, `atomicState`, and more. **They do not all take the version check** — some writes are guarded by compare-and-swap and can be refused, while the commutative ones persist unconditionally, and which is which depends on the shape of the call, the adapter and the scope. Before you rely on either behaviour, read [Atomicity Guarantees](./state-and-scopes.md#atomicity-guarantees), which is where that split is stated. Blocks declare only the state fields they need via partial schemas, so a counter block doesn't need to know about a preferences block's state. See [State and Scopes](./state-and-scopes.md) for the routing.

### Dispatched work — outliving the request

Work a flow dispatches — through a `dispatcher()` block, or a task board with a `dispatcher({ action, session })` in its `workers` — runs in a **child session** that keeps going after the request that started it has returned. Where it runs, whether it survives the process, and what recovers it if the process stops all depend on the deployment topology. See [Dispatched Work](./dispatched-work.md).

### Streaming — resilient by default

SSE-based item/content streaming with built-in resume:

- **Items** have types (`message`, `reasoning`, `component`, `status`, `error`, etc.) and lifecycle states (`in_progress` → `completed`)
- **Content** streams within items via delta events — text appears token-by-token
- **A request's stream** resumes from a sequence-number cursor after a disconnect: no data loss, no duplicates
- **Following a session**, every request in it, holds no stream: a notice on the client's push socket wakes one short read, which resumes from a server time (`?since=`) instead. It repeats a few seconds of overlap on purpose, so a client dedupes by request and item id. See [Following a session](./streaming.md#following-a-session)
- **Item types determine audience routing** — some items go to the UI, some to the LLM context, some to devtools

See [Streaming](./streaming.md) and [Items](./items.md).

### Resources and client data — data with policy

**Resources** are named, typed state containers scoped to sessions, users, or orgs. Think of them as structured data stores that blocks can read and write. Blocks declare their resource dependencies via `defineResource()`, and the framework collects and merges these declarations automatically through sequencers up to the flow level. For dynamic collections where the instance count isn't known ahead of time, [Resource Collections](./resource-collections.md) let you create and destroy instances at runtime under a shared schema.

**Client data** is the slice of scope state each scope's `client` block names in `expose`, passed through verbatim. A value computed for a screen is a view. Raw state never reaches the client; the snapshot route returns only what `client` declares. The privacy property is structural: a scope without a `client` block exposes nothing, and a new state field doesn't surface on the wire until it's added to `expose`.

See [Resources and Client Data](./resources-and-client-data.md).

### Utility blocks — pre-built building blocks

Utility blocks are factory functions that wrap `generator` or `handler` blocks into specialized, high-level capabilities: context reduction, memory extraction, task decomposition, summarization, analysis, and more. Each utility returns a standard `BlockDefinition` — composable in sequencers, routers, and flows like any other block.

```ts
const summarize = utility.summarizer({ name: "brief", granularity: "brief" });
const analyze = utility.analyzer({ name: "check", criteria: ["accuracy"] });

const pipeline = sequencer({ name: "review" })
  .step(summarize)
  .step(analyze);
```

The catalog of utilities and their kinds is in [Utility Blocks](./utility-blocks.md). Per-utility config and default models live in [Core Utilities](../../apps/docs/docs/patterns/utility-blocks/core.md).

## Data flow

A typical request flows through the system:

```
Client                    Server                           Store
  │                         │                               │
  ├─ POST action ──────────►│                               │
  │                         ├─ validate input                │
  │                         ├─ resolve session ─────────────►│
  │                         ├─ create execution context      │
  │                         ├─ emit user message item        │
  │                         ├─ execute root block            │
  │                         │   ├─ block.run(input, ctx)     │
  │                         │   ├─ emit items/content ──────►│ (persist)
  │                         │   └─ state ops ───────────────►│ (CAS or delta write)
  │◄── SSE stream ──────────┤                               │
  │  (items, deltas, status)│                               │
  │                         ├─ fire lifecycle hooks          │
  │                         ├─ terminal request status       │
  │◄── request.completed ───┤                               │
  │                         │                               │
  ├─ GET state snapshot ───►│──────────────────────────────►│
  │◄── snapshot response ───┤                               │
```

Key points:
1. **Async by design** — POST returns `202 Accepted` immediately. Execution happens in the background.
2. **Live streaming** — Items stream via SSE as blocks execute. The client sees results as they're produced.
3. **Correctness path** — Client refetches the state snapshot on `request.completed` to get the authoritative final state.
4. **Resilient resume** — Reconnect a request's stream after a disconnect using `Last-Event-ID` or the `starting_after` query param. The server replays missed events from the sequence cursor. Following a session resumes by time instead ([Following a session](./streaming.md#following-a-session)).

## Locked contracts (Phase 1)

These decisions are canonical and cannot change without architecture review:

- Block kinds are exactly: `handler`, `generator`, `evaluator`, `sequencer`, `router`
- Actions are flow-level (`defineFlow({ actions })`)
- Required caller input: `userId`
- Stream model: item/content lifecycle (no part-envelope model)
- Request-stream cursor: `${requestId}:${sequence_number}`
- Request-stream resume: both `Last-Event-ID` and `starting_after`
- Session-follow floor: the changes read's `at`, handed back as `?since=`; no sequence number ([Streaming](./streaming.md#following-a-session))
- Generator provider: Vercel AI SDK in Phase 1
- Lifecycle points: past tense (`requestStarted`, `requestFinished`, `actionErrored`, `blockCompleted`, `blockErrored`), each filled with a list of blocks ([Hooks](./hooks.md))

## Canonical authority

The docs in this directory are authoritative for the framework's architecture. For edge cases and detailed contracts, the package-level READMEs and source code are the ground truth.
