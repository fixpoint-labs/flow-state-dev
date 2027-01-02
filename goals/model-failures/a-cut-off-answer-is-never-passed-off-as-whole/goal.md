# model-failures › it a cut-off answer is never passed off as whole

**Issue:** FIX-3436
**Outcome:** A reply the provider cut off is never passed off as a whole answer: an interrupted answer is retried once or fails the turn with the cut-off named, and a reply stopped at the token limit or by the provider's content filter completes and says so on the reply, while a normal reply is unchanged.
**Input:** One local server on a free port, started by `run.mts` (`goals/lib/scripted-model.mts`, its raw events in Anthropic's streaming format from `../anthropic.mts`). The model id says what each call does (`<script>.<reading>`). A **cut** is `message_start`, `content_block_start` and text deltas with half a sentence, then the response closes: no `content_block_stop`, `message_delta` or `message_stop`, and no error event. A **limit** ends with `stop_reason: "max_tokens"`, a **filter** with `stop_reason: "refusal"`. Every sentence carries a nonce new each run, and a half carries its call number. The `replies` flow (`app/host.mts`) runs on the real AI SDK adapter (`createAiSdkModelResolver` over `@ai-sdk/anthropic` 4.0.126).

Every leg runs its turn twice, at once: on an in-process host through `@flow-state-dev/client`, and through a real `fsdev run`. Four readings, as FIX-3375's goal: **stored** (the request's items through `client.sessions.requests`), **live** (a client request store fed from the SSE response, each frame recorded), **ndjson** (`fsdev run`'s lines, joined as a reader joins them), **next** (the next turn's request body, from the server's log).

**Signal:**
- **precondition**: the pinned `@ai-sdk/anthropic`, on its own (`doStream`, no FSD), reports `interrupted` for the cut and `length` for the limit, with no error part. Else CAN'T TELL.
- **cut-once**: the first call is cut, the second answers. The turn completes; stored, ndjson and the last live frame equal the answer; no frame holds the half and the answer together; 2 calls.
- **cut-twice**: both calls cut. The turn fails, in-process and with `fsdev run` failing; the error's code is `provider_unavailable_error` and its message names the cut-off; 2 calls; the next turn's history has no assistant line with the half.
- **multi-step**: step 1 says a sentence and calls a local tool; step 2 is cut once, then answers. Step 1's sentence and its tool result stay in stored, ndjson and next; the tool ran once.
- **cut-in-list**: `model: [cutting, answering]`, the first cut on every call. The turn completes; stored, live and ndjson hold the second model's sentence only; the first model got the 2 calls a list's default `maxAttemptsPerModel` allows.
- **length** and **content-filter**: the turn completes; stored, live and ndjson carry `finishReason` (`"length"`, `"content-filter"`) and the text; next carries the text and no `finishReason`.
- **stop**: a whole reply; no reading carries a `finishReason` key.

A step that ran something inside a cut-off call is not retried: a core vitest case (`packages/core/test/models/cut-off-answer.test.ts`); FIX-3375's `ran-inside` leg holds the same rule on the real path.

**Anti-game:** The server cuts the stream as a dropped connection does: it closes the response, with no error event; nothing in FSD is told. Every leg reads stored, live, ndjson, next and the server's call log, never the adapter's or the generator's internals.
**Model:** n/a (a local server; the real AI SDK and provider over real HTTP)
**Run:** `pnpm --dir goals exec tsx model-failures/a-cut-off-answer-is-never-passed-off-as-whole/run.mts` (about 10 seconds)
**Controls:** `GOAL_CONTROL=finish-hidden` wraps each Anthropic model so every stream's finish reason is rewritten to `stop` (AI SDK middleware's `wrapStream`, done on the model so goals need no direct `ai` dependency). It must fail `cut-once` and `cut-in-list` on stored, live, ndjson and calls, `cut-twice` on failed, code, named, calls and next, and `length` and `content-filter` on stored, live and ndjson; `precondition` and `stop` stay green.

Differs from the spec's goal in one way: the precondition reads the provider's own `doStream` rather than `streamText`, since goals do not depend on `ai` directly. It reads the same finish the SDK passes on.

Checks with no before-state, each shown able to fail (core or engine rebuilt per probe, then restored): always stamping `finishReason` reddened only `stop:stored`, `stop:live` and `stop:ndjson`; putting `finishReason` into history reddened only `length:next` and `content-filter:next`; a retry with no `step_reset` reddened `cut-once:live` (with `cut-once:stored`, `cut-once:ndjson`, `multi-step:stored`, `multi-step:ndjson` and `multi-step:next`, which hold the same half).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-30 | 2204dc207+goal | n/a (local server, ai 7.1.16, @ai-sdk/anthropic 4.0.126) | PASS | all eight legs; cut-once streamed over 7 live frames, none mixed |
| 2026-12-30 | 2204dc207+goal | n/a | FAIL (expected), CONTROL HELD | GOAL_CONTROL=finish-hidden: all 19 mustFail tags red, nothing else |
