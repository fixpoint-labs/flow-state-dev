# model-stalls › it a stalled model gives up in time

**Issue:** FIX-861
**Outcome:** A turn whose model call hangs ends, with no configuration, in bounded time and with an error that names the stall (`timeout_error`). A generator with a fallback list answers from the next model when the first sends nothing. A turn that stopped mid-answer keeps the text it showed, once.
**Input:** Two local OpenAI-compatible servers on free ports, started by `run.mts` (`goals/lib/scripted-model.mts`). The stalling one accepts a call and then stalls in the mode the model id names (`first`: no bytes, not even headers; `mid`: one text delta, then nothing; `late`: answers after 320s). The answering one answers every call with a sentence new each run. The `stalls` flow (`app/fsdev.config.mts`) runs on the real AI SDK adapter (`createAiSdkModelResolver` over `@ai-sdk/openai`'s chat model). Every generator but `default` and `override` sets `firstChunkMs: 2000, chunkMs: 2000, stepMs: 3000`.
**Signal:**
- **a** (`first`): the turn fails within 2s + 10s; its `error` item is `timeout_error` and says `sent nothing for 2s (timeout.firstChunkMs)`.
- **b** (`mid`): fails within 2s + 10s; says `stopped sending for 2s (timeout.chunkMs)`; the delta it streamed shows once.
- **c** (`fallback`, `model: ["stall/first", "answer/fixed"]`): completes, and the answer is the run's sentence from the second server; the process exits on its own.
- **d** (`unstreamed`, structured output): fails within 3s + 10s; says `no answer within 3s (timeout.stepMs)`.
- **e** (`default`, no `timeout`): fails between 240s and 250s; says `sent nothing for 4 minutes`.
- **f** (`override`, `firstChunkMs: 330_000`, provider with its own node:http `fetch`): the server answers at 320s, past Node's 300-second `fetch` limit, and the turn completes with that answer.

Times are read from the items' own clocks: the generator's `block_trace` `startedAt` to the `error` item's `ts`.
**Anti-game:** The stalling server never closes a stalled socket and never sends an error, so nothing but a limit on the caller's side can end the call. Each failure's text must name the limit and its configured length (`2s`, `3s`, `4 minutes`), so a fixed message can't pass. The answer in **c** is a sentence minted per run and served only by the second server. Every leg reads the turn's `error` item, assistant message and success from `fsdev run`'s capture, the stream a client sees, never the adapter's or the resolver's internals. A leg whose run is killed at its deadline grades nothing past `ended`.
**Model:** n/a (local servers; the real AI SDK and provider over real HTTP)
**Run:** `pnpm --dir goals exec tsx model-stalls/a-stalled-model-gives-up-in-time/run.mts` (about 6 minutes; the legs run at once, and **f** waits out 320s. Not for default CI: `GOAL_LEGS=a,b,c,d` is the fast subset)
**Controls:** `GOAL_CONTROL=no-limit` sets `timeout: false` on every generator and runs legs a to d. It must fail `a:ended`, `b:ended`, `c:ended` and `d:ended`: each turn is still running 30s past its limit, and the fallback list never reaches the second server.

Differs from the spec's goal in two ways, both for what the repo has: the provider is `@ai-sdk/openai` (already a `goals` dependency) rather than `@ai-sdk/openai-compatible`, and the turn is read from `fsdev run`'s capture rather than a served host through `@flow-state-dev/client`. Both are the public surface.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | 833e178a3+working tree | n/a (local servers, ai 7.1.16, @ai-sdk/openai 4.0.84) | PASS | a: failed at 2.1s, firstChunkMs named, timeout_error · b: failed at 2.1s, chunkMs named, delta shown once · c: second server's sentence · d: failed at 3.0s, stepMs named · e: failed at 240.1s, "4 minutes" · f: completed after the server's 320s silence |
| 2026-12-23 | 833e178a3+working tree | n/a | FAIL (expected), CONTROL HELD | GOAL_CONTROL=no-limit: a:ended, b:ended, c:ended, d:ended, each still running 30s past its limit |
