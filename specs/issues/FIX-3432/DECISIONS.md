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
| **Because** | A limit that only stops waiting hides the work instead of ending it. The POC (`poc/tool-limit-today/today.mts`) shows a 1.5s tool under a 300ms limit still running to the end with its signal never aborted, and with `retry: { maxAttempts: 3 }` three copies of one call running at once. A tool that writes, spends or holds a connection keeps doing it after the model was told it failed. FSD tools that call out already read `ctx.signal` for a person's stop (fetch's built-in provider, crawl), so firing it at the limit stops them with no change to the tools. A sequencer step with `{ abortSignal }` already runs a block under a joined signal this way, so the executor reuses that dispatch. Tenet 7: the behaviour the limit claims has to be the behaviour it has |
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
| **Locks in** | `timeoutMs` on `FetchConfig` (default `30_000`), `SearchConfig` and `MCPServerConfig` (default `60_000`): a number of milliseconds, or `false` for none. The tool's error names the tool and the limit. A custom tool or a sub-agent tool still has no limit unless the app sets one |

![D2: which tools get a time limit when the app sets none. MCP and search at 60 seconds and fetch at 30, chosen, beside one default for every tool. Decides it: a 10-minute sub-agent tool runs to the end under the chosen shape, and fails at a shared default unless the app raises it. Price: a hung custom tool still waits until the app sets a tool limit. Tie: a hung MCP server ends at the limit either way. Flips if custom tools hang as often as the tools that call other services](figures/d2-io-tools-get-a-limit.svg)

It comes down to the sub-agent tool: a shared default fails long tools that work, to catch hangs that come from service calls.

**What would change my mind:** hangs reported in custom tools as often as in MCP, fetch and
search. Then (a) with a high value (several minutes) is the better trade. If nobody reports a
hung MCP server or search after D1 ships, (b) was enough.

## Decided, not asked

- **The convergence point for the app limit** is the tool executor
  (`packages/core/src/blocks/internal/tool-executor.ts`), the one place every generator tool call
  goes through, internal tools and MCP tools included. Each attempt gets an `AbortController`
  joined to the request's signal (`AbortSignal.any`), runs in `_withExecutionScope` with that
  signal, and is aborted when `withTimeout` fires. The tool's own limits converge in each
  factory's request: the fetch and search provider call and the MCP tool block's `execute`.
- **A person's stop wins over a limit.** The reason on the aborted signal tells them apart: a
  person's stop keeps reading as a cancel (`isAbortLike`), a limit reads as a timeout error that
  goes to the model as the tool's result. The retry policy stops on a person's stop, as today,
  and retries a timeout, as today.
- **The error text** is `tool "<name>" timed out after <n>` in seconds or minutes, from the
  executor and from the three tools alike, in place of `tool:<name> timed out after <n>ms`.
- **`false` means no limit,** as the generator's `timeout: false` does (FIX-861). A number is
  milliseconds. `MCPServerConfig.timeoutMs` is a plain value that plugin settings can carry, and
  it applies to whatever transport the server uses, so the MCP servers set up from plugin
  settings (FIX-3266) and local stdio servers (FIX-3267) get it with no change.
- **The executor shares the step's dispatch.** One helper joins an extra signal to `ctx.signal`
  and runs a block with `signalOverride`, keeping background work on `sideChainSignalOverride`;
  `sequencer-kernel.ts`'s `{ abortSignal }` step and the tool executor both use it, so a limit
  stops the tool and not the background work it started on purpose.
- **Providers on vendor SDKs are raced.** Exa, Tavily (search) and Firecrawl (fetch) are called
  through SDKs that take no signal; the provider call is raced against the same deadline, and the
  signal is passed wherever the SDK has an option for it.
- **Shorter limit fires first.** When an app limit and a tool's own limit both apply, nothing
  picks between them: both abort the same request.
- **`search` and the MCP tool block pass `ctx.signal`.** The search adapter options get the
  `signal` field the fetch adapter already has; the MCP block passes `{ abortSignal }` as the
  manager's `callTool` path already does.
- **Crawl gets no time limit.** Its page count and depth bound it, and its built-in provider
  reads each page through `fetchValidated` (30s). Bash keeps its own 60s `execTimeoutMs`.
- **The limit is set where the tool is built,** not per call by the model. A model-set limit is
  caller-controlled input (BP-031).

## Considered and dropped

- **The simpler approach, a default on `flowTools.defaults.timeoutMs` alone** (the FIX-861 spec's
  "a default for tools"). It is the *smaller, and rejected* goal: the timed-out tool runs on
  (POC), and the value fails long tools. Kept as D2's option (a), for Jake to pick if he weighs it
  the other way.
- **Dropping the default and closing FIX-861** once D1 ships. D2's option (b).
- **A limit a tool block declares for the executor** (one core option every tool could set).
  Three tools need it, and each already builds its own request; a core option would be a second
  place to set a per-tool limit beside the factory option. Additive later.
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

## Notes from review

None yet.

## Analysis

2026-12-26 · against `main` after FIX-861 (#6776). **Right approach, with changes, folded.**
Reuse: the executor's abort extends the step's `{ abortSignal }` dispatch; the tool limits extend
`fetchValidated`'s join-and-deadline shape; the MCP block copies `callTool`'s `abortSignal`.
Prior art: the MCP TypeScript SDK's 60s request default matches D2; cooperative cancellation
(Temporal-style) matches D1; the AI SDK and Mastra pass tools a signal with no default limit.
Other shapes: no better one; the risk was three copies of signal-plus-timer, now one shape.
New factors: FIX-3266 and FIX-3267 will meet `MCPServerConfig.timeoutMs` (recorded under
*Decided, not asked*). Necessity: right size, smaller after the fold. Ergonomics: `false` matches
the generator's `timeout: false` (recorded). Findings folded: `fetch`'s built-in provider already
has a 30s deadline, so its default stays 30s and only Jina and Firecrawl gain one; SDK providers
need a race; the executor reuses the step dispatch so background work survives a limit; bash does
not read its signal (its limit is the sandbox's `execTimeoutMs`); `@ai-sdk/mcp` has a per-call
`timeout` option but no default, and its tool wrapper forwards only `abortSignal`.

## How it got here

- **Draft** — the tool half of FIX-861, framed as "a hung tool is stopped in time". A necessity
  check found that a plain default on the existing tool limit would stop the wait but not the
  tool, and fail long sub-agent tools; the draft makes a limit stop the tool and puts a default
  only on the tools that call other services, with the other two options kept in D2.
- **Analysis fold** — `fetch` keeps the 30-second limit its built-in provider already has, now on
  every provider, and the executor reuses the sequencer step's `{ abortSignal }` dispatch, because
  the analysis found both shapes already in the code.
