# FIX-3432 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Two decisions are
the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3432 · the tool half of FIX-861"] --> D1["D1 · a tool limit stops the tool · its signal fires"]
  D1 -.->|"rejected · the tool runs on, and retries stack copies"| X1["stop waiting only · today"]
  I --> D2["D2 · MCP and search 60s, fetch 30s, by default"]
  D2 -.->|"rejected · fails long sub-agent tools that work"| X2["one default for every tool"]
  D2 -.->|"rejected · a hung MCP server still holds the turn"| X3["no default · close FIX-861"]
  I --> S["scoped out · run-wide deadline to FIX-636 · bash has its own limit"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A tool limit stops the tool: its `ctx.signal` fires

| | |
|---|---|
| **Instead of** | Today: the caller stops waiting (`withTimeout`) and the tool runs on |
| **Because** | A limit that only stops waiting hides the work instead of ending it. The POC (`poc/tool-limit-today/today.mts`) shows a 1.5s tool under a 300ms limit still running to the end with its signal never aborted, and with `retry: { maxAttempts: 3 }` three copies of one call running at once. A tool that writes, spends or holds a connection keeps doing it after the model was told it failed. FSD tools that call out already read `ctx.signal` for a person's stop (fetch's built-in provider, crawl), so firing it at the limit stops them with no change to the tools. Tenet 7: the behaviour the limit claims has to be the behaviour it has |
| **Locks in** | Every tool limit, the app's (`flowTools.defaults.timeoutMs`) and the tools' own, aborts the attempt's signal with a timeout reason. A retry starts only after the attempt before it was aborted. A tool that reads its signal can be stopped part way through, as a person's stop already can |

![D1: when a tool limit fires, is the tool stopped. Stopped, its signal fires, chosen, beside runs on, today. Decides it: today a timed-out tool keeps running, and each retry starts another copy beside it. Price: a tool stopped mid-write leaves the write part done. Tie: a tool that ignores its signal runs on either way. Flips if stopping part way does more harm than running on](figures/d1-a-timed-out-tool-is-stopped.svg)

It comes down to the copies: today a timed-out tool runs on unseen, and a retry adds another beside it.

**What would change my mind:** tools whose half-done writes do more harm than a finished write
the model doesn't know about. A person's stop already aborts tools part way, so that case
would be a bug in those tools today too.

<a name="d2"></a>
## D2 · Only MCP, fetch and search get a limit by default: 60 seconds, and 30 for fetch

| | |
|---|---|
| **Instead of** | (a) One default for every tool, by giving `flowTools.defaults.timeoutMs` a value. (b) No default: close FIX-861 once D1 ships and leave limits to the app |
| **Because** | A tool hangs when the service it calls hangs. MCP, fetch and search are the FSD tools that call services outside the app, and today only `fetch`'s built-in provider is bounded (30s, `fetchValidated`): `@ai-sdk/mcp` sets no request limit by default, `fetch` on Jina or Firecrawl and every `search` provider wait as long as the service does, and the MCP tool block and `search` don't pass a person's stop on. Any block can be a tool, so a sub-agent tool that runs ten minutes is working, not hung; its model calls already have limits (FIX-861). One default for every tool (a) fails those tools in every app that upgrades, unless the app raises it, to catch a hang that comes from a service call. No default (b) leaves a hung MCP server holding the turn, which is the "wedged tool" FIX-861 was filed for. 60 seconds is the official MCP TypeScript SDK's request default and bash's command default in this repo; `fetch` keeps the 30 seconds its built-in provider has today, now on every provider |
| **Locks in** | `timeoutMs` on `FetchConfig` (default `30_000`), `SearchConfig`, `MCPServerConfig` and `ProjectMcpServerConfig` (default `60_000`): a number of milliseconds, or `false` for none. An MCP server's limit also bounds connecting, and its timeout is not retried. The tool's error names the tool and the limit. A custom tool or a sub-agent tool still has no limit unless the app sets one |

![D2: which tools get a time limit when the app sets none. MCP and search at 60 seconds and fetch at 30, chosen, beside one default for every tool. Decides it: a 10-minute sub-agent tool runs to the end under the chosen shape, and fails at a shared default unless the app raises it. Price: a hung custom tool still waits until the app sets a tool limit. Tie: a hung MCP server ends at the limit either way. Flips if custom tools hang as often as the tools that call other services](figures/d2-io-tools-get-a-limit.svg)

It comes down to the sub-agent tool: a shared default fails long tools that work, to catch hangs that come from service calls.

**What would change my mind:** hangs reported in custom tools as often as in MCP, fetch and
search. Then (a) with a high value (several minutes) is the better trade. If nobody reports a
hung MCP server or search after D1 ships, (b) was enough.

## Decided, not asked

- **One helper does the work everywhere.** `withDeadline(run, { signal, timeoutMs, label })` sits
  beside `withTimeout` in `packages/core/src/helpers/with-timeout.ts`. It joins the given signal
  with a deadline, calls `run(joinedSignal)`, aborts with a timeout reason at the deadline, races
  `run` so work that ignores the signal still lets the caller go, clears its timer on every path,
  and rejects with the named error. It is the only place the stop-versus-limit rule and the error
  text live and are tested. Callers: the tool executor (once per attempt), `fetch` and `search`
  (once in their tool block, so no adapter races its own SDK), the MCP manager (once), and
  `fetchValidated`. Adapters only forward the signal where their SDK takes one.
- **The convergence point for the app limit** is the tool executor
  (`packages/core/src/blocks/internal/tool-executor.ts`), the one place every generator tool call
  goes through. The retry loop moves outside the execution scope: each attempt gets its own scope
  (same block, instance index = attempt − 1), run with `_withExecutionScope` and the attempt's
  signal as `signalOverride` only. No `sideChainSignalOverride` is passed, so the tool's
  background work inherits the request's `_requestSideChainSignal`, which a person's stop already
  aborts and a limit does not. It does not reuse the sequencer step's `{ abortSignal }`
  dispatch, which aborts background work on purpose. The retry policy keeps the call-level
  signal, so a timed-out attempt does not stop the retries.
- **The convergence point for MCP** is the manager's `connect()`: each client tool's `execute`
  is wrapped once there, so an agent's tools (`mcpToolToHandler`) and `callTool` (the projects
  relay to coding runs, and Claude Code's relayed tools) share one bounded path that also carries
  a person's stop. The server's `timeoutMs` also bounds `createMCPClient` and `client.tools()`; a
  connect that passes it marks the server errored, as a refused connect already does.
- **A retry starts after the previous attempt's signal was aborted,** not after it finished. A
  tool that reads its signal has stopped by then; one that ignores it may still run. No waiting
  for settlement, because a tool that ignores its signal would then hold the retry for ever.
- **A person's stop wins over a limit.** The reason on the aborted signal tells them apart: a
  person's stop keeps reading as a cancel (`isAbortLike`), a limit reads as a timeout error that
  goes to the model as the tool's result. The retry policy stops on a person's stop, as today.
- **What is retried.** An app limit's timeout is retried under the app's retry policy, as today.
  `fetch` and `search` timeouts are retried too: they read. An MCP server's own limit is not
  (`retryable: false`): the call may have written, and its result is unknown, so the model
  decides.
- **Shorter limit fires first,** and there is one error. When an app limit and a tool's own limit
  both apply, the executor's `withDeadline` and the tool's own abort the same request; the first
  to fire names itself.
- **The error text** is `tool "<name>" timed out after <n>` in seconds or minutes, from the
  executor, `search` and MCP, in place of `tool:<name> timed out after <n>ms`. `fetch` keeps its
  documented `fetch_transport_error` with `errorType: "timeout"`, and its message names the tool
  and the limit.
- **`false` means no limit,** as the generator's `timeout: false` does (FIX-861). A number is
  milliseconds. `fetch`'s `false` needs `fetchValidated` to accept no deadline. `timeoutMs` is a
  plain value that plugin settings can carry, and it applies to whatever transport the server
  uses, so the MCP servers set up from plugin settings (FIX-3266) and local stdio servers
  (FIX-3267) get it with no change. `ProjectMcpServerConfig` gets it, and `planProjectMcp` passes
  it on.
- **Crawl is out of this change.** Its built-in provider reads each page through
  `fetchValidated` (30s). Its Firecrawl provider polls inside the SDK with no signal and stays
  unbounded until FIX-3433, a few lines once `withDeadline` exists. Bash keeps its own 60s
  `execTimeoutMs`.
- **The limit is set where the tool is built,** not per call by the model. A model-set limit is
  caller-controlled input (BP-031).
- **Open PR #6832 (FIX-1584)** makes the flow's `timeoutMs` reach tools nested in sequencers,
  routers and sub-agent tools. If it lands first, D1's abort reaches those nested tools too; the
  implementer rebases on it.

## Considered and dropped

- **The simpler approach, a default on `flowTools.defaults.timeoutMs` alone** (the FIX-861 spec's
  "a default for tools"). It is the *smaller, and rejected* goal: the timed-out tool runs on
  (POC), and the value fails long tools. Kept as D2's option (a), for Jake to pick if he weighs it
  the other way.
- **Dropping the default and closing FIX-861** once D1 ships. D2's option (b).
- **A limit a tool block declares for the executor** (one core option every tool could set).
  Three tools need it, and each already builds its own request; a core option would be a second
  place to set a per-tool limit beside the factory option. Additive later.
- **Reusing the sequencer step's `{ abortSignal }` dispatch for each attempt** (the analysis's
  first suggestion). It also aborts the child's background work, which a tool limit must not.
- **Waiting for a timed-out attempt to settle before retrying.** A tool that ignores its signal
  would hold the retry for ever.
- **Ending a tool that ignores its signal** (run tools in a worker thread). A large change for a
  case FSD's own tools don't have.

## Open / Settled

**Open:** none.

**Settled (POC `poc/tool-limit-today/today.mts`, 2026-12-26, `main` after FIX-861):** run from
`packages/core` with `npx tsx ../../specs/issues/FIX-3432/poc/tool-limit-today/today.mts`. It
drives the real tool executor (`buildToolExecutor`) with a 1.5s tool.

- Limit alone (`timeoutMs: 300`): the caller threw at 302ms (`tool:slow timed out after 300ms`);
  the tool started at 1ms and finished at 1503ms; its signal was not aborted.
- Limit and retry (`retry: { maxAttempts: 3, baseDelayMs: 10 }`): the caller threw at 934ms;
  copies started at 1, 312 and 633ms and finished at 1502, 1813 and 2134ms, all three running at
  once from 633ms; none was aborted.

The premise held: today a tool limit stops the wait and not the tool, and retries stack copies.

## Analysis

2026-12-26 · against `main` after FIX-861 (#6776). **Right approach, with changes, folded.**
Reuse: the tool limits extend `fetchValidated`'s join-and-deadline shape; the MCP block copies
`callTool`'s `abortSignal`.
Prior art: the MCP TypeScript SDK's 60s request default matches D2; cooperative cancellation
(Temporal-style) matches D1; the AI SDK and Mastra pass tools a signal with no default limit.
Other shapes: no better one; the risk was three copies of signal-plus-timer, settled in review by
one helper.
New factors: FIX-3266 and FIX-3267 will meet `MCPServerConfig.timeoutMs` (recorded under
*Decided, not asked*). Necessity: right size, smaller after the fold. Ergonomics: `false` matches
the generator's `timeout: false` (recorded). Findings folded: `fetch`'s built-in provider already
has a 30s deadline, so its default stays 30s and only Jina and Firecrawl gain one; SDK providers
need a race; bash does
not read its signal (its limit is the sandbox's `execTimeoutMs`); `@ai-sdk/mcp` has a per-call
`timeout` option but no default, and its tool wrapper forwards only `abortSignal`.

## How it got here

- **Draft** — the tool half of FIX-861, framed as "a hung tool is stopped in time". A necessity
  check found that a plain default on the existing tool limit would stop the wait but not the
  tool, and fail long sub-agent tools; the draft makes a limit stop the tool and puts a default
  only on the tools that call other services, with the other two options kept in D2.
- **Analysis fold** — `fetch` keeps the 30-second limit its built-in provider already has, now on
  every provider, because the analysis found it in the code.
- **Review fold** — one shared `withDeadline` helper replaces per-site joins and per-adapter
  races; the executor passes only `signalOverride`, because the step's `{ abortSignal }` dispatch
  also aborts background work; MCP is bounded once in the manager, so `callTool` (coding runs)
  and connecting are covered; an MCP server's own timeout is not retried; the goal's legs now
  read the server's abort log and keep the process alive past the limit. From Jake's second look,
  greptile, cursor, and the goal and technical validators.

## Notes from review

For the implementer to weigh against the real code. Recorded, not folded into the design.

- Jake (second look): *"today one `_withExecutionScope` wraps all retry attempts. A signal per attempt means either a scope per attempt (same `instanceId`, fresh `ctx.self` each retry) or another way to swap the signal inside one scope."*
- cursor[bot]: *"Optional phasing: D1 + goal legs `stopped`/`retry`/`stop` first; D2 defaults + package tests second — same decisions, smaller implementation PRs."*
- Technical validator: Jina's provider passes no signal today, and its deadline must cover the body read (`response.json()`); `search`'s `execute` does not take `ctx` yet. At 60s a long MCP call that is still sending progress messages is cut off; a server that does that sets its own `timeoutMs`.
