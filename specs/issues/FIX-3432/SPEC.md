# FIX-3432 · A tool call that hangs is stopped in time

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **sets a tool limit (`flowTools.defaults.timeoutMs`) and a tool hangs** | At the limit the model is told the tool failed, but the tool keeps running. It goes on writing, spending and holding its connection, and nobody sees it | At the limit the tool's `ctx.signal` fires, so a tool that reads its signal stops. The model is told `tool "x" timed out after 30s` ([D1](DECISIONS.md#d1)) |
| **sets a tool limit and a retry policy** | Each retry starts a new copy while the old one still runs. The POC ran three copies of one call at once | A retry starts only after the attempt before it had its signal aborted, so a tool that reads its signal is never running twice ([D1](DECISIONS.md#d1)) |
| **gives an agent, a coding run or a project an MCP server, and the server accepts a call and never answers** | The turn or the run waits for as long as the server holds the call. FSD sets no limit, and `@ai-sdk/mcp` has none by default | After 60 seconds the request is aborted and the model is told the MCP tool timed out, so it can answer or try something else. A server's own `timeoutMs` changes it, `false` turns it off ([D2](DECISIONS.md#d2)) |
| **gives an agent an MCP server that never finishes connecting (`initialize` or `tools/list` hangs)** | Every turn on that manager waits on the hung connect, and a person's stop does not reach it | After the server's `timeoutMs` the server is marked errored and the turn goes on without its tools, as a server that refuses the connection already does |
| **gives an agent the `search` tool, or `fetch` on a hosted provider (Jina, Firecrawl), and the service hangs** | It waits as long as the service holds it, and a person's stop does not reach it. (`fetch` on its built-in provider already gives up at 30 seconds) | `search` ends after 60 seconds and `fetch` after 30 on every provider, each with an error that names the tool. A person's stop reaches them, and MCP calls, too ([D2](DECISIONS.md#d2)) |

Tools an app writes itself, and sub-agent tools, still get no limit unless the app sets one. Their model calls are already limited (FIX-861).

## The goal, and how we'll know it's met

**A tool call that hangs is stopped in time: a limit that fires stops the tool instead of leaving it running, and the tools that call other services (MCP, fetch, search) are bounded on every path when the app sets nothing. Tools an app writes stay unbounded until the app sets a limit.**

| Is it the right goal? | |
|---|---|
| **The real need** | *"A stalled provider stream or a wedged tool can quietly burn the whole run … flows fail fast and predictably instead of hanging."* (FIX-861). FIX-3432: *"a tool that hangs holds the turn … and when a limit is set, the tool keeps running after the model was told it failed."* |
| **Smaller, and rejected** | "Give `flowTools.defaults.timeoutMs` a default." The caller stops waiting, but the hung tool runs on, and with a retry policy each retry adds a copy (POC). It also fails a ten-minute sub-agent tool that is working |
| **Bigger, and not this issue's** | A default limit on tools an app writes, and on sub-agent tools (D2 keeps them unbounded by choice). A deadline for the whole request or run (FIX-636). A limit on bash commands, which already have one (60s, `execTimeoutMs` on the sandbox). Stopping a tool that ignores its signal: JavaScript can't end a running function from outside. Crawl on Firecrawl (FIX-3433) |
| **Not done if** | The limit fires but the tool's `ctx.signal` is not aborted · a retry starts before the timed-out attempt's signal was aborted · a person's stop reads as a timeout (or the other way round) · MCP is bounded in the tool block an agent uses but not in `callTool`, which coding runs use · a hung MCP `initialize` or `tools/list` still holds the turn · the MCP request stays open after its limit · a timeout ends the turn as an error instead of going back to the model as a tool result · a timed-out attempt that finishes late still puts its result into the turn · the limit's timer outlives a call that succeeded · the error does not name the tool and the limit · a provider on a vendor SDK (Exa, Tavily, Firecrawl) is not bounded because it ignores the signal · the attempt's abort also kills background work (`.sideChain()`) the tool started on purpose · the limits are only tested against a tool that throws a timeout error itself |

```mermaid
flowchart LR
  M["local MCP server · logs each abort · hangs in the mode it is told"] --> R["a real flow turn · fsdev run"]
  S["scripted model · calls the tool, waits 3s, then answers"] --> R
  T["counting tool · ticks a file until its signal fires"] --> R
  R --> O["the capture, the tick file and the server's log"]
  O -->|"tool result names the limit · server sees the abort · ticks stop at the limit · attempts never overlap"| P["PASS · goal met"]
  C["controls · MCP timeoutMs false · base commit"] -.-> R
  O -.->|"under the controls"| X["must FAIL · still waiting, ticks go on"]
```

The check reads what a client sees (the turn's items from `fsdev run`'s capture) beside two things only the outside can see: the tick file the tool writes and the MCP server's own log of when a request was aborted.

| How we verify | |
|---|---|
| **Goal check** | `goals/tool-limits/a-hung-tool-is-stopped-in-time/` · real `fsdev run`, real AI SDK, `@ai-sdk/openai` chat against a local scripted model server, a real MCP server over Streamable HTTP · run by the implementer at completion · verdict in the implementation PR |
| **Run** | `pnpm --dir goals exec tsx tool-limits/a-hung-tool-is-stopped-in-time/run.mts`. `run.mts` starts both servers on free ports (`servers.mts`), points the flow's `@ai-sdk/openai` `baseURL` at the scripted model through `GOAL_MODEL_URL`, and runs each leg as its own `fsdev run` of the `limits` flow (`app/fsdev.config.mts`). It prints one `leg:check PASS|FAIL` line per check and a final verdict |
| **Signal** | Times run from the tool call's own item timestamp. `mcp-default`: no limit set; the tool result for the MCP call arrives within 60s + 10s, names the tool and `60s`, the server logs the request aborted within 2s of the limit, and the turn completes with the model's next answer. `mcp-own`: the same with `timeoutMs: 2000`, within 2s + 5s, naming `2s`. `mcp-relay`: the same server reached through `callTool` (the projects relay a coding run uses), `timeoutMs: 2000`, rejects within 2s + 5s naming `2s`. `mcp-connect`: a server that hangs `tools/list`, `timeoutMs: 2000`: the turn completes without its tools, and the server is reported errored. `stopped`: a tool that ticks every 100ms under `flowTools.defaults.timeoutMs: 1000`; the tick file, read 3s after the limit while the process is still running, has no tick later than 1.3s after the call, and the tool result names the tool and `1s`. `retry`: the same with `retry: { maxAttempts: 3 }`; exactly 3 attempts tick, and each starts after the previous attempt's last tick. `stop`: the MCP server with `timeoutMs: 2000`, a person's stop sent through the client at 1s, watched to 4s: the turn ends as cancelled, no timeout tool result appears, and the server logs the abort |
| **Input** | The scripted model answers a tool call first, then waits 3s, then answers a sentence new each run, so the process outlives the limit. The MCP server answers `initialize` and `tools/list` (except in `mcp-connect`), holds every `tools/call` open, writes nothing, and logs when the client drops or aborts the request. The tick file is `$GOAL_TMP/ticks.ndjson`, one `{ attempt, t }` line per tick |
| **Anti-game** | Read the turn from `fsdev run`'s capture, never the executor's internals. The counting tool stops only by reading `ctx.signal`, never by a timer of its own. The MCP server never closes the socket or sends an error, so only the caller's limit can end the call. Each failure's text must name the limit and its length (`1s`, `2s`, `60s`), so a fixed message can't pass |
| **Control that must fail** | `GOAL_CONTROL=no-limit` sets `timeoutMs: false` on every MCP server: `mcp-default`, `mcp-own`, `mcp-relay` and `mcp-connect` must FAIL (no tool result, still waiting at limit + 30s). `GOAL_CONTROL=base` copies the goal folder onto a checkout of the PR's base commit and runs `stopped`, `retry` and `stop`: they must FAIL (ticks past 1.3s; attempts overlap, as the POC showed; the server sees no abort on a stop) |

`fetch` and `search` limits are tested in the tools package, not in the goal: their providers refuse local hosts, so a real hang can't be set up from the goal without changing what they allow.

## What changes

![A tool call where a limit fires. Today the model is told the tool failed while the tool runs on, and a retry starts another copy beside it; MCP, search and hosted fetch have no limit of their own, and MCP and search ignore a person's stop. After, the limit fires the tool's signal so it stops, a retry starts only after, the model is told which tool timed out and after how long, MCP and search get 60 seconds and fetch 30 when the app sets none, and a person's stop reaches the MCP and search calls](figures/what-changes.svg)

A tool limit now stops the tool. The tools that call other services carry their own limit.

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

  // a server a project offers to its coding runs
  const servers: ProjectMcpServers = {
-   warehouse: { url: wh },
+   warehouse: { url: wh, timeoutMs: 5 * 60_000 },
  };
```

`flowTools.defaults.timeoutMs` keeps its shape and stays unset by default. When both an app limit and a tool's own limit apply, the shorter one fires first.

**Docs:** update the tools reference (`apps/docs/docs/reference/tools.md` → the `fetch`, `search` and MCP options: `timeoutMs`, 30s and 60s by default), the catalog pages (`apps/docs/docs/catalog/tools/fetch.md`, `search.md`, `mcp.md`: the limit, and for MCP that it also bounds connecting), and the generators reference (`reference/generators.md` → tool failures: the new error text, and that a limit that fires aborts the tool's `ctx.signal`). No new page. Contributor docs in the same PR: `docs/architecture/execution-and-errors.md` (the signal model) and `flows-and-actions.md` → *Tools Configuration*.

## How a limit stops a tool

```mermaid
flowchart LR
  H["withDeadline · person's stop joined with a deadline"] --> X["tool executor · each attempt"]
  H --> F["fetch and search · their tool block"]
  H --> M["MCP manager · connect, list, every call"]
  X --> T["the tool · ctx.signal is the attempt's signal"]
  T -->|"aborted, rejects at once"| R["retry policy · next attempt, if any"]
  R --> O["model gets · tool x timed out after N"]
```

One helper, `withDeadline`, sits beside `withTimeout` in core and does the whole job once: it joins the person's stop with a deadline, hands the work that signal, aborts it with a timeout reason when the deadline passes, races work that ignores the signal, clears its timer on every path, and builds the `tool "x" timed out after N` error. The executor calls it once per attempt and runs the tool in a scope whose signal is the attempt's signal, while background work the tool starts stays on the request's own signal. `fetch` and `search` call it once in their tool block, and the MCP manager calls it once around its own client calls, so the agent's tools and `callTool` share one path.

## What stays as it is

- A tool that ignores its signal still runs on after its limit, and a retry may start beside it. The change gives it the signal; it cannot end the function.
- Waits are not limited by a tool limit: a tool that asks a person parks the request (`ctx.suspend`) and the limit does not apply while parked.
- Bash keeps its own 60s command limit. Crawl gets no time limit of its own in this change: its built-in provider reads each page through `fetchValidated` (30s a page), but its Firecrawl provider polls inside the SDK with no signal and stays unbounded (FIX-3433).
- A tool error still goes back to the model as a tool result; a suspension still goes up to the request.
- `fetch` keeps its error: a timeout is still `fetch_transport_error` with `errorType: "timeout"`, retryable, and its message now names the tool and the limit.
- A sub-agent tool stopped by a limit records its own inner run as cancelled, since its signal was aborted. The model, and the tool's result, see the timeout.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `flowTools.defaults.timeoutMs` and `withTimeout` (`packages/core/src/helpers/with-timeout.ts`), applied per attempt in the tool executor | **Extends.** Same option, same place. `withTimeout`'s own doc says to pair it with an `AbortSignal` when the work is cancellable; `withDeadline` is that pairing, beside it |
| `_withExecutionScope(parent, execute, signalOverride?)` and the parent's `_requestSideChainSignal`, which a new scope inherits | **Builds on.** The executor passes only `signalOverride`, so the tool's background work keeps the request's signal, which already fires on a person's stop |
| Ways to bound a wait: the tool limit, `waitForSideChain`'s `timeoutMs`, a suspension's deadline, Claude Code's silence limit, the model-call limits (FIX-861), bash's sandbox `execTimeoutMs` (60s), `fetchValidated`'s deadline (30s). Searched `timeout`, `Ms?:`, `deadline`, `AbortSignal.timeout` across `packages/` | **Extends the last.** `fetchValidated` already bounds one service call with the person's stop joined to a deadline. `withDeadline` is that shape as a shared helper, and `fetchValidated` is its first caller |
| `runWithRetryPolicy` with `{ signal }` | **Leaves alone.** It already stops retrying on the person's stop; since each attempt now aborts its own signal before it rejects, the next attempt starts after that abort |
| The MCP manager: `connect()` (`createMCPClient`, `client.tools()`), `mcpToolToHandler` (an agent's tools) and `callTool` (the projects relay to coding runs) | **Extends.** Each client tool's `execute` is wrapped once in `connect()`, so both call paths share it, and connecting and listing get the same deadline |
| `ProjectMcpServerConfig`, which `planProjectMcp` turns into an `MCPServerConfig` | **Extends.** Gets `timeoutMs`, passed through |
| FIX-861 spec, *Bigger, and not this issue's* ("a default for tools stays in FIX-861 as its own change") | **Amended.** The default goes on the three tools that call other services, not on every tool ([D2](DECISIONS.md#d2)) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `withDeadline(run, { signal, timeoutMs, label })` in `core/src/helpers/with-timeout.ts` | `withTimeout` · `fetchValidated`'s join | `withTimeout` only stops waiting, and `fetchValidated` is HTTP-only. Composed: the same timer clean-up as `withTimeout`, the same join as `fetchValidated`, which then calls it |
| A per-attempt signal in the tool executor | `withTimeout` · `runWithRetryPolicy`'s signal · the step's `{ abortSignal }` dispatch | The step dispatch also aborts the child's background work, which a tool limit must not. Composed: `withDeadline` per attempt, `_withExecutionScope` with `signalOverride` only |
| `timeoutMs` (number or `false`) on `FetchConfig` (default 30s), `SearchConfig`, `MCPServerConfig` and `ProjectMcpServerConfig` (default 60s) | `flowTools.defaults.timeoutMs` · `fetchValidated`'s `timeoutMs` | The app limit is one value for every tool, which fails long tools (D2). Composed: each is the `timeoutMs` of one `withDeadline` call |
| `ctx.signal` passed to the search providers and the MCP tool block | The fetch providers' `signal` option · the MCP manager's `callTool` | Composed: the same option on the search adapter; MCP gets it through the one wrapped `execute` |

| The debt | |
|---|---|
| **Removes** | The MCP manager's two call paths that differ on whether a person's stop reaches the call (one path now) |
| **Adds** | One core helper and four `timeoutMs` options with a default: permanent by design, one per tool that calls another service. A changed executor error text (`tool:<name> timed out after <n>ms` becomes `tool "<name>" timed out after <n>`), documented in the generators reference |
| **Leaves** | Custom and sub-agent tools have no limit unless the app sets one (D2, by choice). A tool that ignores its signal runs on after its limit (a JavaScript limit, not debt). Crawl's Firecrawl provider has no limit and ignores a person's stop (FIX-3433) |

**Net: up, a little.** One helper and four options; one MCP call path where there were two.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a hung tool call is stopped in time, and the tools that call other services are bounded on every path by default; tools an app writes stay unbounded until it sets a limit. If wrong: we leave the "wedged tool" half of FIX-861 open, or ship a limit that stops waiting but leaves the tool running.

**[The debt](#whats-already-here-and-the-debt), net up a little:** one `withDeadline` helper and four `timeoutMs` options; the MCP manager's two call paths become one. If wrong: an app wants one limit for all its tools, which `flowTools.defaults.timeoutMs` already gives it.

1. **[D1](DECISIONS.md#d1) · A tool limit stops the tool: its `ctx.signal` fires.** If wrong: a tool stopped halfway through a write leaves the write part done, where today it would finish after the model was told it failed.
2. **[D2](DECISIONS.md#d2) · Only MCP, fetch and search get a limit by default: 60 seconds, and 30 for fetch, which its built-in provider has today.** If wrong: a custom tool that hangs still holds the turn until the app sets a limit. The other choices were one default for every tool, or no default and closing FIX-861.

**Open: none.** D2 is the one to weigh: it decides which tools can hang by default. The reasoning, what lost and what each locks in: [DECISIONS.md](DECISIONS.md).

Improvement · `core`, `tools`, `projects` · small · parent FIX-861 · no epic
