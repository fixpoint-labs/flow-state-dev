# FIX-861 · A model call that stalls gives up in time, and a fallback list moves past it

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **sends a message while the provider has accepted the call and sends nothing** | The turn shows "working". On Node, its `fetch` drops the silent call after 5 minutes and the SDK retries it up to twice, then the turn fails with a network error that doesn't say the model stalled | After 4 minutes with no output the turn fails, and its error says `the model sent nothing for 4 minutes` (`timeout_error`) |
| **is mid-answer when the provider stops sending** | The half answer sits there and the turn shows "working" until Node's 5-minute limit ends it with a network error | After 4 minutes with no new output the turn fails, and its error says `the model stopped sending for 4 minutes`. The text that came stays shown |
| **runs a generator with a fallback list (`model: ["a", "b"]`)** | A stalled first model holds the turn. The list never reaches `b` | A model that sends nothing in time is skipped, and `b` answers ([D2](DECISIONS.md#d2)) |
| **runs a cheap judgment that streams nothing (a structured-output check, a tool-less generator with no visible output)** | A hung call holds the step, and whatever waits on it, for as long as the stream case above | After 4 minutes the call fails like a stalled one, and a fallback list moves on |
| **has a model that is silent for a long time (hidden reasoning, a provider-run web search), or streams a very long answer** | A silence past 5 minutes already fails on Node's default `fetch` | The same silence fails a minute sooner, at 4 minutes, with an error that names it. Going past 5 minutes needs `timeout` raised and a provider built with its own `fetch` ([D1](DECISIONS.md#d1)). A long answer works however long it takes, as long as it keeps streaming |

The POC (`poc/stall-behaviour/`) ran both halves: today a stalled stream is still open after any wait, and the SDK's limits end it with a `TimeoutError` that it does not retry itself.

## The goal, and how we'll know it's met

**With no configuration, a turn whose model call hangs ends with an error that names the stall within a bounded time, and a generator with a fallback list answers from the next model when the first sends nothing.**

| Is it the right goal? | |
|---|---|
| **The real need** | *"A stalled provider stream or a wedged tool can quietly burn the whole run … flows fail fast and predictably instead of hanging."* (FIX-861). And on FIX-861, 2026-12-10: *"A generator has no deadline today, so a hung provider call holds the send."* |
| **Smaller, and rejected** | "Expose the SDK's `timeout` and let authors set it." Nobody sets it, so the hang stays the default, and a stall still fails a list that has a working second model |
| **Bigger, and not this issue's** | A deadline for the whole request or run (`totalMs`), which is the serverless-window axis (FIX-636). Tool limits: `flowTools.defaults.timeoutMs` exists but is opt-in with no default; a default for tools stays in FIX-861 as its own change. Evaluator calls (`experimental_decide`), which can hang too and get the same `stepMs` limit in a follow-up (FIX-861 stays open for it). The Workforce judgments in the comment (loop check, fit check, interest) are generators, so they get the defaults; setting their own shorter `stepMs` is a Workforce change after this ships |
| **Not done if** | The limit is only tested against a mock that throws `TimeoutError` · a stall reads as a person's stop (cancelled, not failed) · the error says `AI SDK stream failed` · a mid-answer stall restarts the answer on the next model, so the person sees it twice · the unstreamed path has no limit · the limits apply only when an author sets them · a clock outlives a turn that succeeded (a late false failure, or a handle that keeps the process alive) · a provider that never answers the request (no headers) is not bounded |

```mermaid
flowchart LR
  S["local HTTP model · accepts, then sends nothing"] --> R["a real flow turn · fsdev run"]
  G["second local model · answers"] --> R
  R --> O["the turn's end and its items"]
  O -->|"fails in limit plus 10s · error names the stall · fallback answers from the second"| P["PASS · goal met"]
  C["control · timeout false"] -.-> R
  O -.->|"under the control"| X["must FAIL · still running at limit plus 30s"]
```

| How we verify | |
|---|---|
| **Goal check** | `goals/model-stalls/a-stalled-model-gives-up-in-time/` · real `fsdev run`, real AI SDK, `@ai-sdk/openai-compatible` against two local HTTP servers · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | `first`: a server that accepts the connection and sends no bytes, not even headers, ends the turn as failed within `firstChunkMs + 10s`, and the error item carries `timeout_error` and its text names the first-output limit. `mid`: a server that sends one text delta and then nothing ends as failed within `chunkMs + 10s`, the delta is in the transcript once, and the error names the between-output limit. `fallback`: with `model: [stalling, answering]`, the turn completes and the answer is the second server's fixed sentence. `unstreamed`: a structured-output generator on the stalling server fails within `stepMs + 10s`. `default`: a generator with no `timeout` on the stalling server fails between 240s and 250s. `override`: a generator with `firstChunkMs: 330_000` and a provider built with a `fetch` that has no 300s limit, on a server that answers at 320s, completes. Each failure's error text names the limit and the configured length (`2s`, `5 minutes`), so a fixed message can't pass. A turn that succeeds is followed by 5s of idle with no new item and the process exits cleanly |
| **Input** | Two local servers on free ports, started by the goal's script (one stalls in a mode it is told, one answers with a fixed sentence new each run). Limits set short on every generator but `default` (`firstChunkMs: 2000`, `chunkMs: 2000`, `stepMs: 3000`). `GOAL_CONTROL` is read by the goal's flow file when it builds the generators. The check reads the turn's status and its `error` item through `@flow-state-dev/client` |
| **Anti-game** | Read the turn's end and items through the public client, never the resolver's internals. The stalling server holds the socket open and writes nothing; it never closes it or sends an error |
| **Control that must fail** | `GOAL_CONTROL=no-limit` sets `timeout: false` on the generators: `first`, `mid` and `unstreamed` must FAIL (still running at limit + 30s), and `fallback` must FAIL (no answer from the second server) |

## What changes

![A model call goes from the generator to the provider. Today nothing watches it. After, the generator's limits go with the call; when one fires, the error names it, and the fallback list either tries the next model (nothing was sent) or fails the turn (output had started)](figures/what-changes.svg)

Each model call carries limits. When one fires, the fallback list reads whether anything was sent yet, not which limit it was.

**What an author writes, only when the defaults don't fit:**

```diff
  defineGenerator({
    name: "deep-review",
    model: "openai/gpt-6",
+   // a model that is silent for a long time; past 5 minutes the provider
+   // also needs its own fetch, since Node's default fetch drops it there
+   timeout: { firstChunkMs: 15 * 60_000, chunkMs: 15 * 60_000 },
  })

  defineGenerator({
    name: "loop-check",
    model: ["openai/gpt-6-luna", "anthropic/claude-haiku-5-5"],
    outputSchema: verdictSchema,
+   timeout: { stepMs: 20_000 }, // a judgment that must not hold the send
  })

+ // no limits at all on this generator
+ defineGenerator({ name: "batch-summary", model: "…", timeout: false })
```

With no `timeout`, every generator gets `firstChunkMs`, `chunkMs` and `stepMs` of `240_000`: no output for 4 minutes. The one number sits below Node's own 300-second `fetch` limits, so FSD's named error always fires first. A key you set replaces only that key's default. A streamed call is bounded by `firstChunkMs` and `chunkMs` only, so a long answer that keeps streaming never fails; `stepMs` bounds an unstreamed call only.

**Docs:** update the generators reference (`apps/docs/docs/reference/generators.md` → *Options*: the `timeout` option and its defaults) and the models concept page (`apps/docs/docs/concepts/models.md` → *When a model fails*: a stall moves a fallback list on before output, and fails the turn after). No new page.

## How a stall reaches the turn

```mermaid
flowchart LR
  G["generator · timeout or defaults"] --> M["AI SDK call · firstChunkMs chunkMs stepMs"]
  M -->|"TimeoutError"| A["model adapter · error names the limit"]
  A --> F["fallback list"]
  F -->|"nothing sent yet"| N["next model"]
  F -->|"output had started"| T["turn fails · text so far kept"]
```

The SDK runs the clocks (`timeout` on `streamText` and `generateText`), with one gap: its first-output clock starts only once the provider has answered the request, so a provider that never sends headers is not bounded by it (POC `headers.mjs`). The adapter closes that gap by bounding the wait for the stream itself with the same `firstChunkMs`. FSD picks the values, names the error, and decides what a fallback list does with it.

## What stays as it is

- A person's stop still cancels the turn. A stall fails it; the two never read as each other.
- Tool limits stay where they are (`flowTools.defaults.timeoutMs`), and so does the sequencer step's `timeoutMs`. An FSD tool that runs long does not trip `chunkMs`: the SDK clears the model clocks when a model call ends and starts them again with the next step's call. A provider-run tool (the generator's `search`) runs inside the model call, so its silence counts.
- No request-wide or run-wide deadline (`totalMs`). That is the serverless-window work (FIX-636).
- The SDK still does not retry a stall on the same model (POC). FSD adds no same-model retry for one either.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The SDK's `timeout` (`firstChunkMs`, `chunkMs`, `stepMs`, AI SDK 7.1, FIX-3363) | **Builds on.** FSD passes the generator's values on every call; the SDK runs the clocks |
| Ways to bound a wait in FSD: `flowTools.defaults.timeoutMs` (a tool call), the sequencer step's `timeoutMs`, a suspension's deadline (`SuspensionTimeoutError`), Claude Code's silence limit (FIX-2794). Searched `timeout`, `Ms?:`, `deadline`, `stall` across `packages/` | **Leaves alone.** None bounds a model call. This would be the fifth way to bound a wait, and the first on a model call. The closest, the tool limit, bounds one tool's run and fails only that tool |
| `createFallbackModel` | **Extends the stream path only.** Its unstreamed path already moves to the next model on a non-retryable error with no same-model retry (`fallbackModel.ts:190`), so an unstreamed limit needs no change there, and `isRetryableError` stays as it is (making a stall retryable would retry the same model). The stream path gets a stall case beside its existing guard for load failures (`fallbackModel.ts:268`): it moves on only while nothing has been yielded |
| The streamed-turn error text (`describeProviderError`, FIX-2867) | **Extends.** A stall's message names which limit fired and its length, in place of `AI SDK stream failed` |
| `TimeoutError` (`code: "timeout_error"`, `packages/engine/src/errors/flow-error.ts`) and `classifyProviderError` | **Extends.** The classifier recognises a stall by its cause chain, with the same core helper the fallback guard uses, so the turn's error carries `timeout_error` instead of a generic `execution_error` |
| FIX-861's issue text (candidate direction: thread v7 `timeout` through the generator) | **Kept**, narrowed: the per-model-call half. `totalMs` goes to FIX-636; `toolMs` is already served |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `timeout` on the generator config (`firstChunkMs`, `chunkMs`, `stepMs`, or `false`) | `providerOptions` · `retry` · `flowTools.defaults.timeoutMs` | `providerOptions` goes to the provider, and the SDK reads `timeout` beside it, not in it. `retry` is how often, not how long. The tool limit bounds a tool. Composed: the keys are the SDK's own names, passed through |
| The default limits | None | New: today there is no default, which is the hang |
| A bound on the wait for the stream itself (before the provider answers the request), using `firstChunkMs` | The SDK's `firstChunkMs` · `stepMs` | The SDK starts `firstChunkMs` only once the stream exists, and `stepMs` would also fail a long answer that streams steadily. Composed: the same key and the same `TimeoutError`, applied around the provider call in the adapter |
| A stall case in the fallback stream path | `isRetryableError` · the stream path's pre-output guard | `isRetryableError` would also retry the same model on the unstreamed path. Composed: one more case on the existing guard, keyed on whether a chunk was yielded |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One generator option and three default values: permanent by design. A second kind of failure the fallback list moves past only before output: permanent by design, the same guard the load failure uses |
| **Leaves** | A fallback list that moved on does not record why the earlier model was skipped, for any failure, a stall included (FIX-3373). A `GeneratorModel` that is not built on the AI SDK adapter (a test mock, a third-party adapter) gets no limit: the defaults live in the adapter. The stream path still moves to the next model on a retryable error after output started (a mid-answer 5xx, `fallbackModel.ts:272`), which shows the answer twice; existing behaviour, filed as FIX-3372. Evaluator calls have no limit (`experimental_decide` makes one unstreamed attempt; FIX-861 stays the place to add one). The output-repair call inherits the default `stepMs` but not an author's value. |

**Net: up, a little.** One option and its defaults; one more case in the fallback check. Nothing removed, and nothing to remove.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a hung model call ends with a named error in bounded time, and a fallback list answers from the next model. If wrong: we ship a limit nobody turns on, or hold this for the run-wide deadline it was never meant to carry.

**[The debt](#whats-already-here-and-the-debt), net up a little:** one generator option with defaults, one more case in the fallback check. If wrong: someone later wants the limits server-wide, which is an additive setting.

1. **[D1](DECISIONS.md#d1) · Every generator gets a limit by default: no output for 4 minutes ends the call.** If wrong: a model that is silent for between 4 and 5 minutes, which works today on Node, fails until its generator raises the limit.
2. **[D2](DECISIONS.md#d2) · A model that sends nothing in time is skipped for the next on the list; one that stops mid-answer fails the turn.** If wrong: a turn with a list still fails on a mid-answer stall that the second model could have answered from the start.

**Open: none.** D1 is the one to weigh: it changes how long a silent model may take for every app that upgrades. The reasoning, what lost and what each locks in: [DECISIONS.md](DECISIONS.md).

Improvement · `core` · small · no epic
