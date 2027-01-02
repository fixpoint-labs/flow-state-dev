# model-failures › it a fallback list retries each model as set

**Issue:** FIX-3379
**Outcome:** A fallback list's `maxAttemptsPerModel` is the number of calls one failing model gets, the same on `generate` and on a stream, before output or mid-answer, with no SDK or adapter retry hidden under it. A streamed retry shows one answer.
**Input:** The local server (`goals/lib/scripted-model.mts`, shared with the mid-answer goal) on a free port, speaking OpenAI's chat completions format, streamed or not as the request asks. The model id says what each call does (`<script>.<action>.s<setting>.<reading>`). The `retries` flow (`app/host.mts`) runs on a real `createModelResolver` whose intents hold the failing model, then a backup, with `retryPolicy` `{ maxAttemptsPerModel: <setting>, baseDelayMs: 10, maxDelayMs: 1000 }`; one in-process host per setting (1 and 3), driven through `@flow-state-dev/client`. Every sentence carries a nonce new each run.
**Signal:** The count is the failing server's own call log.
- **generate-503** (settings 1, 3): an unstreamed generator; the first model answers HTTP 503 every call. Calls = the setting; the action's output is the backup's sentence.
- **stream-503** (1, 3): the same, streamed. Calls = the setting; the stored message is the backup's sentence.
- **stream-mid** (1, 3): half a sentence, then an `overloaded` SSE error event, every call. Calls = the setting, in-process and through a real `fsdev run`; stored, the last live frame and `fsdev run`'s joined lines equal the backup's sentence; no live frame holds a half and the answer, or two halves.
- **recovers** (3): fails mid-answer once, then answers. 2 calls; the backup sees none; one answer, stored and live.
- **retry-after** (3): a 429 with `retry-after-ms: 600`, then an answer, on `generate` and on a stream. The second call comes at least 600 ms after the first.
- **nested** (3): a generator model array `[intent, backup]` whose intent holds only the failing model, unstreamed and streamed. 3 calls, not 3 times the array's 2; the backup answers.
- **ran-inside** (3): a provider-run search (Responses API `web_search_call`) completes, then the error. One call, the backup sees none, the turn fails naming `server overloaded`.

The loop rules (backoff timing, a retry-after over `maxDelayMs`, a cancel during the wait, the step after a local tool, an exhausted inner list on each path) are vitest cases in `packages/core/test/models/list-retries.test.ts`. A lone model is the mid-answer goal's `twice` leg.
**Anti-game:** Calls are counted on the server, never in FSD code. Errors are sent as a provider sends them: an HTTP status, an SSE error event after the text. Every reading is the client's view, the stored request, `fsdev run`'s lines or the server's log, never the list's or the adapter's internals.
**Model:** n/a (a local server; the real AI SDK and provider over real HTTP)
**Run:** `pnpm --dir goals exec tsx model-failures/a-fallback-list-retries-each-model-as-set/run.mts` (about 5 seconds)
**Controls:** `GOAL_CONTROL=nested-retries` builds the lists of `generate-503`, `stream-503` and `stream-mid` with `createFallbackModel` over models that drop the list's call mark before the adapter sees it, so the SDK and the adapter retry under the list as they did before. Runs those three legs and must fail `generate-503:s1-calls`, `generate-503:s3-calls`, `stream-503:s1-calls`, `stream-503:s3-calls`, `stream-mid:s1-calls`, `stream-mid:s3-calls` (3, 9, 3, 9, 2 and 6 calls), and nothing else.

Checks with no before-state (green on `main` too), each shown able to fail by a mutation of the list's loop, core rebuilt per probe, then restored: ignoring a streamed `tool_result` reddened only `ran-inside:*`; ignoring the provider's named wait reddened only `retry-after:*-gap`; dropping the reset before a same-model retry reddened only `stream-mid:s3-live`, `recovers:stored` and `recovers:live`; one attempt per model on the stream path reddened only `stream-503:s3-calls`, `stream-mid:s3-calls`, `recovers:*`, `retry-after:stream-gap` and `nested:stream-calls`. On `main` the run fails `generate-503:s1-calls` (3), `generate-503:s3-calls` (9), `stream-503:s1-calls` (3), `stream-mid:s1-calls` (2), `stream-mid:s3-calls` (2) and `nested:generate-calls` (9).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-29 | 0caa642be+goal | n/a (local server, ai 7.1.16, @ai-sdk/openai 4.0.84) | FAIL (expected), CONTROL HELD | GOAL_CONTROL=nested-retries: 3/9, 3/9, 2/6 calls, nothing else red |
| 2026-12-29 | 0caa642be+goal | n/a (same) | PASS | all seven legs; stream-mid over 8 and 14 live frames, none mixed; retry-after gaps 614 and 615 ms |
