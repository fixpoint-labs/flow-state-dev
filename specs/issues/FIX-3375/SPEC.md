# FIX-3375 · A turn recovers when the provider fails mid-answer, and shows one answer

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **is reading an answer when the provider sends "overloaded" partway through** | The turn ends as if it had finished: the half answer is the reply, with no error. The SDK settles the step with finish reason `error`, and FSD acts on no finish reason | The model step runs once more. The half answer is cleared from the reply, the new answer streams in its place, and the turn completes ([D1](DECISIONS.md#d1), [D2](DECISIONS.md#d2)) |
| **hits the same error twice in a row, or an error the provider marks as not worth retrying** | The same: the turn ends as if it had finished, with the half answer as the reply | The turn fails, with the half answer kept and the error named. One retry only, and only for errors the provider marks retryable |
| **runs a generator with a fallback list (`model: ["a", "b"]`) and `a` fails mid-answer** | An error sent in the stream: `a`'s half answer is the reply, and `b` is never tried (the list moves on only when the call throws). An error the call throws after output (a timeout, a failed fetch): `b` answers after `a`'s half answer, so two answers show (FIX-3372) | `a`'s half answer is cleared, then `b` answers in its place ([D3](DECISIONS.md#d3)) |
| **watches the answer in `fsdev chat`, or reads `fsdev run`'s output** | No retry today. When a fallback list moves on after output, both models' text runs together on one line | `fsdev chat` ends the half line and prints the new answer on a fresh line after a short "retrying" note: a terminal can't take printed text back. `fsdev run` writes a `content_added` line carrying the part, so a reader that joins `content_delta` lines starts that part over |
| **loses the connection mid-answer (no error sent by the provider)** | The turn fails with the half answer kept | The same. The SDK does not retry a dropped connection, and neither does this change |

## The goal, and how we'll know it's met

**A provider error in the middle of a streamed answer no longer ends the turn when one more try can finish it; when it can't, the turn fails with the error named instead of passing a half answer off as the reply; and whatever finishes, the person and the model's history see one answer, never two overlapping ones.**

| Is it the right goal? | |
|---|---|
| **The real need** | From the AI SDK review on 2026-12-22, Jake: *"What is new in AI SDK since the version we have in our repo, and what could we be making better use of?"* Stream retries (`streamRetries`, AI SDK 7.1) was on the list. FIX-3372: *"After output has started, a provider failure either fails the turn with the partial text kept and a named error, or the partial answer is withdrawn before the next model's answer is shown. Never both answers."* |
| **Smaller, and rejected** | "Turn on `streamRetries`." The SDK keeps a failed attempt's text in the stream it hands FSD and gives no signal that a retry began (POC `retry.mjs`, case B), so the person would see `partial1 Final answer.`, which is FIX-3372's bug on every provider, not only on fallback lists |
| **Bigger, and not this issue's** | Retrying a connection that dropped with no error part (POC case G; FSD's loop could, but it is a separate call). Retrying a stall mid-answer (FIX-861 D2 fails the turn; this change removes that decision's reason, so it can be revisited there). Withdrawing text from a step that already ran an FSD tool |
| **Not done if** | The check runs against a mock `GeneratorModel` instead of the real AI SDK adapter · the reply ever shows the half answer and the new one together, live or after a reload · the half answer goes back to the model in a later turn's history · a non-retryable mid-answer error is retried · a fallback list moves on after an FSD tool ran in the failed call · the new attempt's reasoning is appended to the failed attempt's in one item · an earlier step's text or tool result is withdrawn with the failing step · the answer only appears at the end of the step (buffered, not streamed) · a failed turn carries no named error, or loses its half answer · a reload mid-stream or after a failed turn shows text the live view did not |

```mermaid
flowchart LR
  S["local HTTP model · streams half, sends overloaded, then answers"] --> R["a real flow turn · fsdev run"]
  R --> O["the turn's end · the stored message · the live view · fsdev run's lines · the next request"]
  O -->|"completes · each holds only the second answer · it streamed in pieces"| P["PASS · goal met"]
  C["control · no withdrawal"] -.-> R
  O -.->|"under the control"| X["must FAIL · half answer in each reading"]
```

The check grades four readings of the same turn, each on its own line: the stored message, the client's live view, `fsdev run`'s output lines, and the next request the server receives. It never reads the adapter's internals.

| How we verify | |
|---|---|
| **Goal check** | `goals/model-failures/a-mid-answer-error-recovers-with-one-answer/` · real `fsdev run`, real AI SDK, `@ai-sdk/openai`'s chat model with a `baseURL`, against a local HTTP server that speaks the OpenAI streaming format · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | Each server sentence carries a nonce new each run, so a fixed string can't pass. Four readings, each reported on its own line: **stored** (the request's items read back through the public client), **live** (the client's request store, frame-batched, sampled every frame), **ndjson** (`fsdev run`'s lines, joined the way a reader would: `content_delta` appended, `content_added` restarts the part), **next** (the body of the next turn's request, from the server's log).<br>`retry`: the server streams a half sentence, then a retryable error event, and answers in full on the second call. The turn completes. Stored, ndjson and the live view's last frame equal the second answer exactly. No live frame holds the half nonce and the answer nonce together, and the answer arrives over at least two frames. Next carries the second answer, not the half one.<br>`multi-step`: step 1 calls a tool and says a sentence; step 2 sends half, then a retryable error, then answers. Step 1's sentence and its tool result are still in the stored message and in next; only step 2's half is gone.<br>`twice`: the server fails both calls. The turn fails, its error carries the server's error text, and stored (read after the turn, and mid-stream through the items read path) holds the second call's half answer only.<br>`fatal`: an error the provider package marks not retryable. The server sees one call; the turn fails with the error named and the half answer kept.<br>`fallback`: `model: [failing, answering]`; the first sends half, then a retryable error, on both its calls. The turn completes; stored, live and ndjson are the second server's sentence only.<br>`tool-started`: the server streams part of a tool call, then a retryable error; on the second call it sends the whole tool call, and answers on the third. The turn completes, the tool ran exactly once, and next carries one tool call and one result.<br>`ran-inside`: a step with a bash tool passed through `providerTools` runs it, then the server sends a retryable error. The turn fails with the error named, and the tool ran exactly once.<br>`sources`: a step with a provider search sends a citation, then half, then a retryable error, and on the retry a different citation and the answer. Stored and live hold only the second citation.<br>`fallback-429`: `model: [failing, answering]`; the first answers every call with HTTP 429 before any output. The turn completes with the second server's sentence |
| **Input** | `pnpm tsx goals/model-failures/a-mid-answer-error-recovers-with-one-answer/run.mts`. One or two local servers on free ports, started by the script, given their mode per leg in the URL path. The retryable error is an SSE `data:` event with body `{"error":{"message":"server overloaded","code":"overloaded"}}`; the not-retryable one `{"error":{"message":"invalid request","code":"invalid_request_error"}}`. Checked on `ai` 7.1.16 with `@ai-sdk/openai` 4.0.142 chat: the first maps to a retryable error (503), the second to a non-retryable one (400). `@ai-sdk/openai-compatible` maps neither payload to retryable, so it is not the package here. `GOAL_CONTROL` is read by the goal's flow file. Verdict through the goals `verdict` helper (PASS / FAIL / CAN'T TELL, exit 0 / 1 / 3) |
| **Anti-game** | Read the turn's end, items and the next request body through the public client and the server's own log, never the adapter's internals. The error is sent as the provider sends it (an SSE error event), not thrown in FSD code |
| **Control that must fail** | `GOAL_CONTROL=no-withdraw` builds the generator with a model wrapper that drops the `step_reset` chunk: `retry` and `fallback` must FAIL on stored, live and ndjson, each reported failing on its own (the half sentence is in it). Next is not expected to fail under the control (the SDK's settled history is already clean); it guards a regression in history, not the withdrawal |

## What changes

![A streamed model step fails partway. Today the half answer is passed off as the reply, or a fallback model's answer starts after it. After, the step is retried once (or the next model is tried); before the new attempt streams, FSD clears this step's text from the message, so the person sees one answer](figures/what-changes.svg)

Before a model step starts again, FSD takes back the text that step had shown. One retry for a retryable mid-answer error, and the same clean-up when a fallback list moves on. An error that is not retried now fails the turn with the error named; today it ends the turn as if the half answer were the reply.

The retry is FSD's own: the adapter makes the step's model call again. A step that had started a tool call is retried too, as long as nothing ran inside the failed attempt: FSD's own tools never run inside the call, but `providerTools` with an `execute` (the documented bash and file wiring) and provider-run search do. Once the attempt has streamed a `tool_result`, neither the retry nor the fallback list restarts the step; the turn fails with the error named, so nothing runs twice. A step's citations (`source` items) are held until the step finishes and dropped on `step_reset`, so the failed attempt's sources never show. The same rules serve the fallback list.

**What an author writes: nothing.** Both behaviours are on for every generator. For someone writing their own `GeneratorModel`, one stream chunk is added:

```diff
  type GeneratorModelStreamChunk = {
-   type: "text_delta" | "tool_call_delta" | "tool_result" | "reasoning_delta" | "source_url" | "tool_input_start" | "finish";
+   type: "text_delta" | "tool_call_delta" | "tool_result" | "reasoning_delta" | "source_url" | "tool_input_start" | "finish"
+     // this step is starting again: drop the text it streamed so far
+     | "step_reset";
    ...
  };
```

**Docs:** update *When something fails* (`apps/docs/docs/concepts/when-something-fails.md`: a provider error mid-answer is retried once and the half answer is replaced), the models concept page (`apps/docs/docs/concepts/models.md` → *When a model fails*: a fallback list that moves on mid-answer replaces the half answer), and the models reference (`apps/docs/docs/reference/models.md` → *Fallback and retry* → **Stream**: its table says chunks already sent stay sent, which becomes false). The items reference (`apps/docs/docs/reference/items.md`): `content.added` may arrive again for a part and replaces it, and the `content_added` line in the `fsdev run` line table. No new page. Contributor docs in the same PR: `docs/architecture/streaming.md` (the streaming-text contract table: `content.added` now mutates the snapshot, replacing the part) and `docs/architecture/items.md` (its copy of that table).

## How a mid-answer failure reaches the person

```mermaid
flowchart LR
  P["provider · error part mid-answer"] --> AD["adapter · reads the whole attempt"]
  AD -->|"retryable, first time · wait, call again"| A["adapter · yields step_reset"]
  AD -->|"otherwise · throws ModelStreamError"| F["fallback list"]
  F -->|"retryable · next model"| R2["fallback · yields step_reset"]
  F -->|"no next model"| T["turn fails · half answer kept · error named"]
  A --> G["generator · message text back to step start"]
  R2 --> G
  G -->|"content.added on the same part"| V["the person's view · one answer"]
```

FSD already makes one SDK call per step (`streamStep`), so the adapter retries by making that call again: it reads the failed attempt to its end, sees the error part, waits, yields `step_reset`, and streams the second attempt. The reset sits between the attempts because the first is fully read before the second starts. No SDK stream retry, so no seam to detect, and tool input keeps streaming live. FSD then rewinds the message to the text it had when the step began and re-places the content part with `content.added`, which the client already treats as "replace the part at this index" and which the engine's item snapshot will treat the same way.

## What stays as it is

- A failure before any output is still retried by the SDK's `maxRetries` (2, the SDK's default). One correction before output: today a streaming fallback list does not move on after a retryable error that used up `maxRetries` (the SDK's `RetryError` hides the provider error), so a 429 fails the turn; the shared retryable rule now reads it, and the list moves on.
- A dropped connection mid-answer and a stall mid-answer still fail the turn with the half answer kept.
- The next step's messages come from the attempt that finished, as one step's call result does today. This change fixes what the person sees and what is stored.
- Earlier steps of the same turn, their tool calls and their text, are never withdrawn. Only the failing step's answer text and its held citations. The failed attempt's `tool_call_progress` items are left as they are: they are transient, and no call's progress item is settled today.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Ways to try a model call again: the SDK's `maxRetries` (before any output), the fallback list's `maxAttemptsPerModel` and next-model step (`fallbackModel.ts`), a block's `retry` policy (reruns the whole generator block). Searched `retry`, `maxAttempts`, `fallback`, `attempt` across `packages/` | **Leaves alone.** None runs after output has started without repeating it. This would be the fourth way to try a model call again, and the only one that keeps the turn's earlier steps. The closest, the SDK's `maxRetries`, is the same retry before output |
| Which errors are retryable: core's `isRetryableError` (`fallbackModel.ts`), which the fallback list uses | **Reuses, and extends.** The adapter's retry asks it, so the retry and the fallback list agree on one rule. It learns to read through a `ModelStreamError` to its cause, and through the SDK's `RetryError` to its `lastError`; it already reads an error's `isRetryable`, which the SDK's `StreamProviderError` carries |
| FIX-3373 (a fallback list that moved on doesn't record why) | **Leaves to it.** This spec's trace records the adapter's own retry; why a fallback list moved on stays FIX-3373's |
| The SDK's stream retry (`streamRetries`, `onError` returning `{ retry: true }`, AI SDK 7.1, FIX-3363) | **Considered, not used.** It hands FSD both attempts in one stream with no seam, so FSD would have to mark the seam itself, and while a retry is possible it holds back every tool-input part until the step ends. FSD's per-step call is already the unit to retry |
| `content.added` re-placing a part at an index that already exists (`request-stream-store.ts` `placeContentAt`, "overwriting is intentional") | **Builds on, and extends.** It is the withdrawal. It gets one change: it drops deltas still queued for that part, as `content.done` already does (POC `reset.mts`: without it, a frame that holds both brings the half answer back) |
| `item.updated` (shallow patch) | **Considered, not used.** It could patch `content`, but it does not touch the queued deltas either, and `content.added` already names the part |
| `createFallbackModel`'s stream path, which moves on after output on a retryable error (FIX-3372) | **Extends.** It yields `step_reset` before the next model's first chunk. Mid-answer it moves on only on the step path (`streamStep`); a model without `streamStep` fails the turn mid-answer instead |
| FIX-3372 (fallback mid-answer shows two answers) | **Folded in.** Its outcome, "never both answers", is this spec's D3. FIX-3372 closes when this ships |
| FIX-861 D2 (a stall mid-answer fails the turn) | **Kept.** Its reason was the doubled answer, which this removes; revisiting it is FIX-861's call, not this one |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| A `step_reset` stream chunk on `GeneratorModelStreamChunk` | `finish` · an error chunk · ending the stream | Each of those ends the step. The step goes on, and the generator must know to rewind before the next text. Composed: same chunk union, no payload |
| One mid-answer retry in the AI SDK adapter's `streamStep`, retryable errors only | `streamRetries` (with or without `onError`) · `maxRetries` | `streamRetries` retries every mid-answer error part, retryable or not (POC case C), shows both attempts with no seam (case B), and holds back tool input. `maxRetries` stops at the first output. Composed: the step call the adapter already makes, made once more |
| Rewinding the message to the step's start | `content.added` | Composed: the rewind is a `content.added` on the existing part |
| Holding a step's citations until it finishes | Emitting `source` items as they arrive (`buildSourceItem`) | Composed: the same items, emitted at the step's `finish` and dropped on `step_reset`, so nothing needs withdrawing |
| Dropping queued deltas on `content.added` | `content.done`'s same rule | Composed: one line, the same rule |
| The engine's item snapshot replacing a part on `content.added` | `content.delta`'s in-place update of the snapshot (`response-emitter.ts` `applyDelta`) | Composed: the same in-place update, replacing instead of appending. Without it a reload, a resume or a failed turn's stored message holds both attempts |
| `fsdev chat` and `fsdev run` handling `content.added` | Their `content.delta` handling | Composed: run maps it to a `content_added` line; chat ends the line and prints a "retrying" note |
| Text-to-speech handling `content.added` on a text part | Its `content.delta` and `content.done` handling (`tts-emitter-hook.ts`), `SentenceBuffer.clear()` | Composed: clear that item's sentence buffer and drop its queued sentences. Audio already played can't be taken back |

| The debt | |
|---|---|
| **Removes** | The doubled answer on a fallback list (FIX-3372). A mid-answer provider error passed off as a finished answer |
| **Adds** | One stream chunk kind on a public type: permanent by design. A fourth way to try a model call again: it is the only one that works after output started. The fallback list's stream path still tries each model once, because a restart used to double the text; with `step_reset` one restartable-stream rule could serve both, filed as FIX-3379 |
| **Leaves** | A `GeneratorModel` not built on the AI SDK adapter gets no mid-answer retry (it can still yield `step_reset`). The block `retry` policy reruns a whole generator after a failure and starts a second message, so the doubled-answer shape remains there; not changed here, filed as FIX-3376. A stall mid-answer still fails the turn (FIX-861 D2) |

**Net: down, a little.** One chunk kind and one retry added; a doubled-answer bug removed, and `content.added` made to mean "replace this part" in every reader (client, engine snapshot, terminal) instead of only the client.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a retryable provider error mid-answer is retried once, and the person and the history see one answer whichever way it ends. If wrong: we want more than one retry (a count on FSD's own loop, additive), or dropped connections retried too (the same loop could, a later call).

**[The debt](#whats-already-here-and-the-debt), net down a little:** one chunk kind and one retry in, FIX-3372's doubled answer out. If wrong: the chunk kind turns out to need a payload (which step), an additive field.

1. **[D1](DECISIONS.md#d1) · Retry a mid-answer provider error once, instead of failing the turn.** If wrong: a provider whose mid-answer errors are not transient costs one wasted call each time, and the person sees text appear, vanish and restart.
2. **[D2](DECISIONS.md#d2) · The half answer is replaced in place; the reply shows only the answer that finished.** If wrong: someone wanted to see what was cut off, which then lives only in the trace.
3. **[D3](DECISIONS.md#d3) · A fallback list that fails mid-answer clears the half answer and moves on.** If wrong: a list that should fail fast mid-answer now spends a second model call.

**Open: none.** D1 is the one to weigh: it is the "skip stream retries" fork. Its card prices both sides. The reasoning, what lost and what each locks in: [DECISIONS.md](DECISIONS.md).

*Size: one chunk kind, a retry loop in the adapter's `streamStep`, a rewind in the generator, `step_reset` in the fallback stream path, one rule each in the client store, the engine's snapshot, text-to-speech and the two `fsdev` readers. Feature, core, engine, client and fsdev. Blocks nothing; FIX-861 touches the same adapter and fallback guard, so whichever lands second rebases.*
