# FIX-3432 · A tool call that hangs is stopped in time

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **sets a tool limit (`flowTools.defaults.timeoutMs`) and a tool hangs** | At the limit the model is told the tool failed, but the tool keeps running. It goes on writing, spending and holding its connection, and nobody sees it | At the limit the tool's `ctx.signal` fires, so a tool that reads its signal stops. The model is told `tool "x" timed out after 30s` ([D1](DECISIONS.md#d1)) |
| **sets a tool limit and a retry policy** | Each retry starts a new copy while the old one still runs. The POC ran three copies of one call at once | A retry starts only after the attempt before it was stopped ([D1](DECISIONS.md#d1)) |
| **gives an agent an MCP server, and the server accepts a call and never answers** | The turn waits for as long as the server holds the call. FSD sets no limit, and `@ai-sdk/mcp` has none by default | After 60 seconds the call is stopped and the model is told the MCP tool timed out, so it can answer or try something else. A server's own `timeoutMs` changes it, `false` turns it off ([D2](DECISIONS.md#d2)) |
| **gives an agent the `search` tool, or `fetch` on a hosted provider (Jina, Firecrawl), and the service hangs** | It waits as long as the service holds it, and a person's stop does not reach it. (`fetch` on its built-in provider already gives up at 30 seconds) | `search` ends after 60 seconds and `fetch` after 30 on every provider, each with an error that names the tool. A person's stop reaches them, and MCP calls, too ([D2](DECISIONS.md#d2)) |

Tools an app writes itself, and sub-agent tools, still get no limit unless the app sets one. Their model calls are already limited (FIX-861).

## The goal, and how we'll know it's met

**A tool call that hangs is stopped in time: a limit that fires stops the tool instead of leaving it running, and the tools that call other services (MCP, fetch, search) have a limit on every provider when the app sets none.**

| Is it the right goal? | |
|---|---|
| **The real need** | *"A stalled provider stream or a wedged tool can quietly burn the whole run … flows fail fast and predictably instead of hanging."* (FIX-861). FIX-3432: *"a tool that hangs holds the turn … and when a limit is set, the tool keeps running after the model was told it failed."* |
| **Smaller, and rejected** | "Give `flowTools.defaults.timeoutMs` a default." The caller stops waiting, but the hung tool runs on, and with a retry policy each retry adds a copy (POC). It also fails a ten-minute sub-agent tool that is working |
| **Bigger, and not this issue's** | A deadline for the whole request or run (FIX-636). A limit on bash commands, which already have one (60s, `execTimeoutMs` on the sandbox). Stopping a tool that ignores its signal: JavaScript can't end a running function from outside |
| **Not done if** | The limit fires but the tool's `ctx.signal` is not aborted · a retry starts while the timed-out attempt is still running · a person's stop reads as a timeout (or the other way round) · an MCP call has a limit in the manager's `callTool` path but not in the tool block an agent uses · the error does not name the tool and the limit · a provider built on a vendor SDK (Exa, Tavily, Firecrawl) is not bounded because it ignores the signal: those need the limit raced, not only passed on · the attempt's abort also kills background work the tool started on purpose · the limits are only tested against a tool that throws a timeout error itself |

```mermaid
flowchart LR
  M["local MCP server · accepts tools/call, never answers"] --> R["a real flow turn · fsdev run"]
  S["scripted model · calls the tool, then answers"] --> R
  T["counting tool · ticks a file until stopped"] --> R
  R --> O["the turn's items and the tick file"]
  O -->|"MCP tool error at 60s plus 10s · turn completes · ticks stop at the limit · one copy at a time"| P["PASS · goal met"]
  C["control · MCP timeoutMs false, executor before the change"] -.-> R
  O -.->|"under the control"| X["must FAIL · still waiting, ticks go on"]
```

| How we verify | |
|---|---|
| **Goal check** | `goals/tool-limits/a-hung-tool-is-stopped-in-time/` · real `fsdev run`, real AI SDK, `@ai-sdk/openai` chat against a local scripted model server, a real MCP server over HTTP on a free port · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | `mcp-default`: an agent with the MCP server and no limit set gets a tool result for the MCP call within 70s whose error names the tool and `60s`, and the turn completes with the model's next answer. `mcp-own`: the same server with `timeoutMs: 2000` gets that result within 12s, naming `2s`. `stopped`: a tool that writes a tick to a file every 100ms, under `flowTools.defaults.timeoutMs: 1000`, writes no tick later than 1.3s after it started. `retry`: the same tool with `retry: { maxAttempts: 3 }` never has two attempts ticking at once (each tick carries its attempt number). `stop`: a person's stop during the hung MCP call ends the turn as cancelled, not as a tool timeout |
| **Input** | The scripted model answers with a tool call first, then with a fixed sentence new each run. The MCP server answers `initialize` and `tools/list`, then holds every `tools/call` open and writes nothing. `GOAL_CONTROL` is read by the goal's flow file |
| **Anti-game** | Read the turn's items through `@flow-state-dev/client` and the tick file from disk. The counting tool stops only by reading `ctx.signal`, never by a timer of its own. The MCP server never closes the socket or sends an error |
| **Control that must fail** | `GOAL_CONTROL=no-limit` sets `timeoutMs: false` on the MCP server: `mcp-default` must FAIL (no tool result at 90s). `stopped` and `retry` run against the base commit before the change: they must FAIL (ticks go on past 1.3s; three attempts tick at once, as the POC showed) |

`fetch` and `search` limits are tested in the tools package, not in the goal: their providers refuse local hosts, so a real hang can't be set up from the goal without changing what they allow.

## What changes

![A tool call where a limit fires. Today the model is told the tool failed while the tool runs on, and a retry starts another copy beside it; MCP, search and hosted fetch have no limit of their own, and MCP and search ignore a person's stop. After, the limit fires the tool's signal so it stops, a retry starts only after, the model is told which tool timed out and after how long, MCP and search get 60 seconds and fetch 30 when the app sets none, and a person's stop reaches the MCP and search calls](figures/what-changes.svg)

A tool limit now stops the tool. The tools that call other services carry their own 60-second limit.

**What an author writes, only when the defaults don't fit:**

```diff
  const tools = [
-   fetch({ provider: "jina" }),
+   fetch({ provider: "jina", timeoutMs: 120_000 }), // a slow host this app reads on purpose
    search(),
  ];

  createMcpMixin({
    servers: [
      { name: "linear", transport: { type: "http", url } },
+     // a server whose reports take minutes to build
+     { name: "warehouse", transport: { type: "http", url: wh }, timeoutMs: 5 * 60_000 },
+     // no limit on this one
+     { name: "local-build", transport: { type: "http", url: build }, timeoutMs: false },
    ],
  });
```

`flowTools.defaults.timeoutMs` keeps its shape and stays unset by default. When both an app limit and a tool's own limit apply, the shorter one fires first.

**Docs:** update the tools reference (`apps/docs/docs/reference/tools.md` → `fetch` and `search` options: `timeoutMs`, 30s and 60s by default), the MCP page (server config: `timeoutMs`), and the generators reference where `flowTools.defaults.timeoutMs` is described (a limit that fires aborts the tool's `ctx.signal`). No new page.

## How a limit stops a tool

```mermaid
flowchart LR
  E["tool executor · one attempt"] --> A["attempt signal · person's stop or this attempt's limit"]
  A --> T["the tool · ctx.signal"]
  L["app limit fires"] -->|"abort with a timeout reason"| A
  T -->|"stops"| R["retry policy · next attempt, if any"]
  R --> M["model gets · tool x timed out after N"]
  O["tool's own limit · MCP, fetch, search"] -->|"aborts its request"| T
```

The executor gives each attempt its own signal, joined to the person's stop, and aborts it when the app limit fires. It dispatches the tool the way a sequencer step with `{ abortSignal }` already does: the joined signal as the scope's signal, and background work the tool starts kept on the request's own signal, so a limit does not kill it. MCP, fetch and search bound their own request the same way fetch's built-in provider already does (`fetchValidated`): the person's stop joined with a deadline. A provider on a vendor SDK that takes no signal is raced against the same deadline.

## What stays as it is

- A tool that ignores its signal still runs on after its limit. The change gives it the signal; it cannot end the function.
- Waits are not limited by a tool limit: a tool that asks a person parks the request (`ctx.suspend`) and the limit does not apply while parked.
- Bash keeps its own 60s command limit. Crawl gets no time limit of its own: its page count and depth bound it, and its built-in provider reads each page through `fetchValidated` (30s a page).
- A tool error still goes back to the model as a tool result; a suspension still goes up to the request.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `flowTools.defaults.timeoutMs` and `withTimeout` (`packages/core/src/helpers/with-timeout.ts`), applied per attempt in the tool executor | **Extends.** Same option, same place; a fired limit now also aborts the attempt's signal |
| A sequencer step with `{ abortSignal }` (`sequencer-kernel.ts`): joins an extra signal to `ctx.signal`, runs the child with `signalOverride`, keeps background work on `sideChainSignalOverride` | **Extends.** The executor dispatches each attempt the same way; the joining moves into one helper both use |
| Ways to bound a wait: the tool limit, `waitForSideChain`'s `timeoutMs`, a suspension's deadline, Claude Code's silence limit, the model-call limits (FIX-861), bash's sandbox `execTimeoutMs` (60s), `fetchValidated`'s deadline (30s). Searched `timeout`, `Ms?:`, `deadline`, `AbortSignal.timeout` across `packages/` | **Extends the last.** `fetchValidated` already bounds one service call with the person's stop joined to a deadline, and fetch's built-in provider and crawl use it. This gives `fetch`'s other providers, `search` and MCP calls the same shape, with the deadline set where the tool is built |
| `runWithRetryPolicy` with `{ signal }` | **Leaves alone.** It already stops retrying on the person's stop; it now starts an attempt only after the one before has been aborted |
| The MCP manager's `callTool` path, which already passes `abortSignal` | **Builds on.** The tool block an agent uses (`mcpToolToHandler`) now passes `ctx.signal` the same way |
| FIX-861 spec, *Bigger, and not this issue's* ("a default for tools stays in FIX-861 as its own change") | **Amended.** The default goes on the three tools that call other services, not on every tool ([D2](DECISIONS.md#d2)) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| A per-attempt abort in the tool executor | `withTimeout` · `runWithRetryPolicy`'s signal · the step's `{ abortSignal }` dispatch | `withTimeout` only stops waiting. Composed: the same timer aborts a controller joined to the person's stop, dispatched as a step with `{ abortSignal }` is |
| `timeoutMs` (number or `false`) on `FetchConfig` (default 30s), `SearchConfig` and `MCPServerConfig` (default 60s) | `flowTools.defaults.timeoutMs` · `fetchValidated`'s `timeoutMs` | The app limit is one value for every tool, which fails long tools (D2). Composed: `fetch`'s value goes to `fetchValidated` on the built-in provider, and the same join-and-deadline wraps the others |
| `ctx.signal` passed to the search providers and the MCP tool block | The fetch providers' `signal` option · the MCP manager's `callTool` | Composed: the same option on the search adapter; the MCP block passes `{ abortSignal }` as `callTool` does |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | Three `timeoutMs` options with a default: permanent by design, one per tool that calls another service |
| **Leaves** | Custom and sub-agent tools have no limit unless the app sets one (D2, by choice). A tool that ignores its signal runs on after its limit (a JavaScript limit, not debt). Crawl's Firecrawl provider passes no signal; crawl is out of this change. |

**Net: up, a little.** Three tool options and one abort in the executor. Nothing removed.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a hung tool call is stopped in time, and the tools that call other services have a limit by default. If wrong: we leave the "wedged tool" half of FIX-861 open, or ship a limit that stops waiting but leaves the tool running.

**[The debt](#whats-already-here-and-the-debt), net up a little:** three `timeoutMs` options and an abort in the executor, on shapes that already exist (`fetchValidated`, the step's `{ abortSignal }`). If wrong: an app wants one limit for all its tools, which `flowTools.defaults.timeoutMs` already gives it.

1. **[D1](DECISIONS.md#d1) · A tool limit stops the tool: its `ctx.signal` fires.** If wrong: a tool stopped halfway through a write leaves the write part done, where today it would finish after the model was told it failed.
2. **[D2](DECISIONS.md#d2) · Only MCP, fetch and search get a limit by default: 60 seconds, and 30 for fetch, which its built-in provider has today.** If wrong: a custom tool that hangs still holds the turn until the app sets a limit. The other choices were one default for every tool, or no default and closing FIX-861.

**Open: none.** D2 is the one to weigh: it decides which tools can hang by default. The reasoning, what lost and what each locks in: [DECISIONS.md](DECISIONS.md).

Improvement · `core`, `tools` · small · parent FIX-861 · no epic
