# model-failures › it a mid-answer error recovers with one answer

**Issue:** FIX-3375
**Outcome:** A provider error in the middle of a streamed answer no longer ends the turn when one more try can finish it. When it can't, the turn fails with the error named, instead of passing a half answer off as the reply. Whatever finishes, the person and the model's history see one answer, never two run together.
**Input:** One local server on a free port, started by `run.mts` (`goals/lib/scripted-model.mts`), that speaks OpenAI's streaming format. The model id says what each call does (`<script>.<reading>`). The retryable error is an SSE `data:` event `{"error":{"message":"server overloaded","code":"overloaded"}}`; the not-retryable one `{"error":{"message":"invalid request","code":"invalid_request_error"}}`. Every sentence carries a nonce new each run. The `answers` flow (`app/host.mts`) runs on the real AI SDK adapter (`createAiSdkModelResolver` over `@ai-sdk/openai`'s chat model; the `ran-inside` leg on its Responses model).

Every leg runs its turn twice, at once: on an in-process host through `@flow-state-dev/client`, and through a real `fsdev run`. Four readings:
- **stored**: the request's items, read back through `client.sessions.requests`.
- **live**: a client request store fed from the inline SSE response, flushed once a frame (16ms), each frame recorded.
- **ndjson**: `fsdev run`'s lines, joined the way a reader joins them (`content_delta` appends, `content_added` starts the part over).
- **next**: the body of the next turn's request, from the server's log.

**Signal:**
- **retry**: half a sentence, then a retryable error; the second call answers. The turn completes. Stored, ndjson and the last live frame equal the answer exactly; no frame holds the half and the answer together; the answer arrives over at least two frames; next carries the answer, not the half.
- **multi-step**: step 1 says a sentence and calls a tool; step 2 sends half, then the error. Step 1's sentence and its tool result stay in stored, ndjson and next; only step 2's half is gone; the tool ran once.
- **twice**: both calls fail. The turn fails naming `server overloaded`; stored holds the second call's half only, read after the turn and while the second half streams; two calls.
- **fatal**: the not-retryable error. One call; the turn fails naming `invalid request`, half kept.
- **fallback**: `model: [failing, answering]`, the first fails mid-answer on every call. The turn completes; stored, live and ndjson hold the second model's sentence only.
- **fallback-429**: the first answers HTTP 429 before any output. The turn completes with the second model's sentence.
- **tool-started**: the first call streams half a tool call, then the error; the second sends the whole call. The turn completes, the tool ran once, and next carries one tool call and one result.
- **ran-inside**: a search the provider runs (Responses API `web_search_call`) completes, then the error. The turn fails naming the error, after one call.
- **sources**: a citation, half, the error; on the retry a different citation and the answer. Stored and live hold the second citation only.

**Anti-game:** The server sends each error as a provider does, an SSE event after the text it streamed; nothing in FSD throws it. Every leg reads the client's view, the stored request, `fsdev run`'s lines and the server's log, never the adapter's or the generator's internals. Every answer and half carries the run's nonce, and the half carries its call number, so "the second half only" can be told from "the first".
**Model:** n/a (a local server; the real AI SDK and provider over real HTTP)
**Run:** `pnpm --dir goals exec tsx model-failures/a-mid-answer-error-recovers-with-one-answer/run.mts` (about 15 seconds)
**Controls:** `GOAL_CONTROL=no-withdraw` builds each generator with a model that drops the `step_reset` chunk, so the step still starts again but nothing takes the half answer back. It runs `retry` and `fallback` and must fail `retry:stored`, `retry:live`, `retry:ndjson`, `fallback:stored`, `fallback:live` and `fallback:ndjson`. `retry:next` goes red with them: the next turn's history is built from the stored message.

Differs from the spec's goal in one way. `ran-inside` uses a search the provider runs, not a bash tool through `providerTools`: on `ai` 7.1.16 a tool with an `execute` runs only after the model's stream ends without error, so it can't run inside a failing attempt (a probe against this server showed `tool-call` then the error, and no `execute`).

Checks with no before-state, each shown able to fail (core rebuilt per probe, then restored): counting a provider `tool_result` as not run reddened only `ran-inside:ran-once` (2 calls); retrying a not-retryable error reddened only `fatal:one-call` and `fatal:kept`; keeping the failed attempt's citations reddened only `sources:stored` and `sources:live`; `no-withdraw` run on `twice` reddened only `twice:stored` and `twice:stored-mid-stream`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | 0352b8165+goal | n/a (local server, ai 7.1.16, @ai-sdk/openai 4.0.84) | PASS | all nine legs; retry streamed over 7 live frames, none mixed |
| 2026-12-23 | 0352b8165+goal | n/a | FAIL (expected), CONTROL HELD | GOAL_CONTROL=no-withdraw: retry and fallback red on stored, live and ndjson (also red: retry:next) |
| 2026-12-23 | review fixes (reasoning re-arm, TTS keeps kept text), twice mid-stream read added | n/a (same) | PASS | all nine legs |
