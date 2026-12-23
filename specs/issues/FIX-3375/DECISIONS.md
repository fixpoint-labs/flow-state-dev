# FIX-3375 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are
the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3375 · provider error mid-answer"] --> D1["D1 · retry once, retryable errors only"]
  D1 -.->|"rejected · the turn fails when one more try would finish it"| X1["skip · fail the turn"]
  I --> D2["D2 · replace the half answer in place"]
  D2 -.->|"rejected · the reply shows two answers, one marked"| X2["keep it as an incomplete item"]
  I --> D3["D3 · fallback list clears and moves on, unless an FSD tool ran"]
  D3 -.->|"rejected · a working second model goes unused"| X3["fail the turn mid-answer"]
  I --> F["folded in · FIX-3372"]
  I --> S["scoped out · dropped connections · stalls mid-answer (FIX-861 D2)"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Retry a mid-answer provider error once, instead of failing the turn

| | |
|---|---|
| **Instead of** | Skipping stream retries: a provider error after output started fails the turn, with the half answer kept and the error named. (Today is worse than either: the turn ends as if it had finished, see *Ending a failed attempt*.) Also, inside "retry": the SDK's automatic `streamRetries: N` |
| **Because** | The errors a provider sends mid-answer are mostly load errors (overloaded, a 5xx relayed in the stream) that a second call clears, and the turn has already paid for its earlier steps; failing it throws them away. AI SDK 7.1 reruns only the failing step and keeps earlier steps and their tool results. One retry, and only when the provider marks the error retryable, because `streamRetries: N` retries every mid-answer error part, retryable or not (POC case C), and a content refusal should not be asked twice. Philosophy tenet 2: the framework absorbs what serves every app; an app cannot do this itself, since the seam is inside the adapter |
| **Locks in** | Every generator on the AI SDK adapter retries a retryable mid-answer error once, with no option to turn it off. A second model call's cost on that path. The person sees the half answer vanish and the new one stream (D2). While a retry is possible the SDK holds a step's tool-input parts until the step ends, so live tool-argument progress arrives in one burst at step end, on every generator. One retry is also the SDK's ceiling for a retry `onError` asks for (one per step), so more than one would need an SDK change. Skipping stays a one-line change in the adapter if it is ever wanted |

![D1: what a turn does when the provider errors mid-answer. Retry once, retryable errors only, chosen, beside skip and fail the turn. Decides it: an overloaded error that a second call clears no longer loses the turn and its earlier steps. Price: one more model call on that path, and text that vanishes and restarts. Tie: a non-retryable error or a dropped connection fails the turn either way. Flips if: mid-answer errors from our providers are mostly not transient](figures/d1-retry-once.svg)

It comes down to the turn that one more call would finish: skipping fails it, and the person retries by hand at the cost of the whole turn.

**What would change my mind:** evidence that mid-answer errors from the providers we support
are mostly not transient (the second call fails the same way). Then the retry only adds a
wasted call, and skipping wins.

<a name="d2"></a>
## D2 · The half answer is replaced in place; the reply shows only the answer that finished

| | |
|---|---|
| **Instead of** | Keeping the half answer as its own message item, settled `incomplete`, and starting the new answer in a second item. That was FIX-3372's other allowed outcome |
| **Because** | The person asked one question and gets one answer; a cut-off copy above it is noise they have to read past, and every renderer would need a rule to dim or fold it. Replacing needs no new item kind and no renderer change: `content.added` on the same part already means "this part is now this" in the client (`placeContentAt`), so the change is one rule (drop deltas still queued for the part, as `content.done` does) and the generator's rewind. The failed attempt stays visible where people debug: the model call's trace records the retry and its error |
| **Locks in** | `content.added` on an existing index as the way FSD withdraws streamed text, with queued deltas for that part dropped. A message's text can shrink while it is in progress; a reader that kept the old length and appended deltas by offset would be wrong (the client store does not) |

![D2: what the person sees of a withdrawn half answer. Replaced in place, chosen, beside kept as a separate incomplete item. Decides it: the reply is one answer, with no renderer change. Price: the cut-off text is only in the trace. Tie: the model's history gets only the finished answer either way. Flips if: people need to see what was cut off](figures/d2-replace-in-place.svg)

It comes down to the reply being one answer: a kept copy makes every app render a second, dead one.

**What would change my mind:** someone who needs the cut-off text in the conversation itself
(an audit view of everything the model said). Then the incomplete item wins, and renderers
learn to fold it.

<a name="d3"></a>
## D3 · A fallback list that fails mid-answer clears the half answer and moves on, unless an FSD tool already ran

| | |
|---|---|
| **Instead of** | Failing the turn when a fallback list's model fails after output started, with the half answer kept. That was FIX-3372's first allowed outcome, and the one the code comment in `executeStreamWithFallback` describes ("an error after content has been emitted surfaces"), though the code moves on |
| **Because** | A list exists so a second model can answer when the first can't; with the half answer cleared (D2's rewind), moving on no longer shows two answers, which was the only reason to stop. It is also what the code does today for an error the call throws, minus the doubled text. Not after an FSD tool ran in the failed call: on the SDK-owned multi-step path a tool's effects already happened, and the next model would run it again |
| **Locks in** | A fallback list spends its next model on a mid-answer retryable error, after the adapter's own one retry (D1). The guard "no FSD tool ran in this call" on the stream path |

![D3: what a fallback list does when a model fails mid-answer. Clear the half answer and move on, unless an FSD tool ran, chosen, beside fail the turn. Decides it: a working second model answers instead of the turn failing. Price: a second model call on that path. Tie: after an FSD tool ran, the turn fails either way. Flips if: lists are meant to fail fast once output starts](figures/d3-fallback-moves-on.svg)

It comes down to the list's purpose: a second model that can answer should, once the doubled text is gone.

**What would change my mind:** apps that put a slow, costly model second as a last resort
only for "nothing came back". Then moving on mid-answer spends money they didn't mean to.

## Decided, not asked

- **The convergence point** is the generator's stream-chunk handler (`handleGeneratorStreamChunk`):
  every producer of `step_reset` (the AI SDK adapter, the fallback list, a custom
  `GeneratorModel`) reaches the person only through it. It rewinds `s.accumulated` to its
  length when the step began and re-places the message's current part with `content.added`.
  The paragraph break between steps is a loop local used up on the first delta
  (`generator.ts` stream loop), so a rewind past it re-arms it, or the new answer joins
  the earlier step's text. A `step_reset` before the step has shown any text is a no-op:
  no `content.added` for a message that was never added (a retry before output also
  starts a new SDK attempt). On the SDK adapter the generator always takes the
  framework-owned `streamStep` path, one call per step, so "when the step began" is the
  start of the call. On the legacy SDK-owned `stream` path one message spans SDK steps:
  there the rewind goes to the start of the call, under the same "no FSD tool ran" guard
  as D3.
- **Every reader of `content.added` replaces the part.** The client store (drops queued
  deltas for the part, as `content.done` does), the engine's response emitter (its
  in-flight item snapshot, today updated by `content.delta` only, replaces the part, so a
  reload, a resume and a failed turn's stored message agree with the live view), `fsdev
  run` (a `content_added` line) and `fsdev chat` (ends the line, a short "retrying" note,
  the new text on a fresh line). `streaming.md`'s contract table and `items.md` change
  with it. Replaying `content.added` on resume stays correct: each replaces.
- **Seeing the retry.** The SDK builds a new `experimental_transform` for each stream
  segment: the first, and one after each retry boundary, never one per step
  (`core-CVyPd2y8.js`, segment split). So every build after the first is a retry. The
  adapter's transform puts a marker part at the head of each such segment, and the
  adapter yields `step_reset` when it reads the marker. A counter read out of band is not
  enough: the SDK builds the next transform when the next segment is first pulled, which
  the pipeline's buffering can do before the adapter has read the failed attempt's last
  parts, so the tail of attempt one would land after the rewind. The marker travels in
  order with the parts. A flag set in `onError` has the same problem.
- **Ending a failed attempt.** Today a mid-answer error part does not throw: the SDK settles
  the step with finish reason `error` and the half text (checked on 7.1.16), the adapter logs
  the part and yields a normal `finish`, and the turn completes with the half answer. After
  this change, an error part that is not retried (not retryable, or the one retry used) ends
  the call with a `ModelStreamError` whose cause is the provider's error, so the turn fails
  with the error named and the fallback list sees a throw it can move on from. Only the
  `error` finish that an error part causes; what FSD does with `length` and other incomplete
  finishes is a separate product decision, not this spec's.
- **Which errors.** Core's `isRetryableError` (`fallbackModel.ts`), the rule the fallback
  list already uses, made to read through a `ModelStreamError` to its cause (today it reads
  only the wrapper, so a wrapped provider error never counts as retryable), asked in the adapter's `onError`. It reads an error's `isRetryable`,
  which the SDK's exported `StreamProviderError` carries (the SDK builds it from a
  provider's error part, reading `isRetryable`, the status code, or a message such as
  "overloaded"). One rule, not a third: the mechanism list already flags two
  `isRetryableError` functions. One retry per step, through `streamRetries: 0` (passed
  explicitly) and `onError` returning `{ retry: true }`. The goal's `fatal` leg holds it on
  a real provider package.
- **Reasoning.** A reasoning item from the failed attempt that is still open is rewound like
  the text. One that already finished stays a finished item (reasoning is a record of work,
  not the answer), and the new attempt's reasoning opens a new item: the generator's
  per-call reasoning state (`reasoningItemId`, `reasoningStarted`) is reset at the rewind.
  Never one item holding both.
- **Tool input in progress.** The SDK holds back tool parts while a retry is possible, so a
  failed attempt's half tool call never reaches FSD. Nothing to withdraw. The price, live
  tool-input progress arriving at step end, is on D1.
- **History.** The stored message is the rewound text, and the next step's messages come from
  the SDK's settled result, which already holds only the finished attempt (POC). No history
  change.
- **Spend.** A withdrawn attempt was billed. Whatever usage the provider reported for it is
  added to the request's spend ledger (and so to `tokenBudget`), not only the recovered
  attempt's, which is all the SDK's settled `usage` holds. Most providers report usage only
  at the end of a stream, so a cut-off attempt usually reports none; then the trace marks the
  attempt as unmetered, and the budget cannot see it. The bound is one extra call per step.
- **The trace.** The generator's model-call trace records the adapter's withdrawn attempt:
  the error and that a retry followed. Shape is the implementer's. Why a fallback list
  moved on is FIX-3373's.
- **The fallback guard** moves on mid-answer only for a retryable error and only when no FSD
  tool ran in the failed call; the existing load-failure guard is unchanged.
- **Not configurable.** No generator option. One retry, retryable only, is also the most the
  SDK allows for a retry `onError` asks for (one per step); a higher count would retry
  non-retryable errors too (`streamRetries: N`) or need an SDK change.
- **Watch.** The SDK defines a `reset-step` part for its UI stream and nothing in 7.1.16 sends
  it. If a later SDK release signals a retry in `fullStream`, the marker can go.
- **Name.** `step_reset` mirrors the SDK's own `reset-step` UI part ("removes all message
  parts added during the current step"), in the chunk union's snake case. Not in the
  glossary's retired words; the implementation PR adds it to the glossary's chunk entry if one
  exists.

## Considered and dropped

- **Buffer a step's text until it finishes, then show it.** No withdrawal needed, but it ends
  streaming, which is why people watch the answer form.
- **`item.updated` patching `content`.** Works for the stored item, but does not drop deltas
  queued in the client, so the half answer can come back in a batched frame, the same race
  `content.added` has today (POC `reset.mts`). `content.added` already names the part.
- **A new item event (`content.reset`).** One more event every reader must learn, for what
  `content.added` on an existing index already means.
- **`streamRetries: 2`, the SDK's automatic mode.** Retries non-retryable errors (POC case C).
- **Skip (D1's other side).** Recorded on the card: zero cost, and the turn fails.

## Open / Settled

**Open:** none.

**Settled (POC `poc/`, 2026-12-23, `ai` 7.1.16):**

- `mid-answer-retry/retry.mjs` (mock provider, real `streamText`):
  - A: today, a retryable error part mid-answer ends the stream with the half answer as the
    settled text.
  - B: `streamRetries: 2` makes a second call; the `stream` reader sees `partial1` then
    `Final answer.` with no part between the attempts, so joining deltas shows
    `"partial1 Final answer."`; the settled text is `"Final answer."`.
  - C: `streamRetries: 2` retries an error part marked not retryable too.
  - D: `streamRetries: 0` with `onError` returning `{ retry: true }` only when retryable
    retries once; E: a non-retryable error is not retried; F: a second failure is not retried.
  - G: a dropped connection (a thrown read error) is not retried in any setting.
  - The `experimental_transform` factory is called once per attempt. In the mock its call
    landed at the seam, but validation found the SDK makes the call when the next segment
    is first pulled, which buffering can move ahead of the reader. Hence a marker part in
    the stream, not the call itself.
- `client-reset/reset.mts` (the real client request store): `content.added` with the kept
  text on the same part withdraws the half answer when flushed per event; when the half
  delta and the reset land in the same frame, the queued delta comes back
  (`"partial Final answer."`). Hence the one client rule.

## Notes from review

Round 1 (PR 6767, automated reviewers). For the implementer to weigh:

- On the AI SDK adapter only the `streamStep` path runs. If the legacy `stream` path proves
  unneeded for mid-answer retry, require `streamStep` for it rather than build a second
  rewind shape (Cursor).
- On `model: [a, b]` a mid-answer error can cost the adapter's retry and then the next model:
  two extra calls. Intended (D3); say so in the implementation PR (Cursor).
- Copy `applyContentDone`'s queued-delta delete into `applyContentAdded`, with a unit test
  beside the frame-batching case `reset.mts` shows (Cursor).
- Keep the marker check cheap per part and do no logging in the per-delta loop (Cursor).

## Analysis

2026-12-23 · watermark: FIX-3375 filed 2026-12-22, `main` at 04fceaaab · **Right approach, with changes.**

- **Reuse.** Three Adds compose existing pieces. One fold: use core's `isRetryableError`, not a third retryability rule. *Folded.*
- **Prior art.** LangChain and Agno don't fall back after streaming starts. Mastra retries mid-stream errors only when retryable (D1's rule) and doesn't say what happens to the text. The SDK's own UI `reset-step` withdraws a step's parts, but nothing sends it. FSD's withdrawal goes further. *Recorded.*
- **Other shapes.** The transform seam is right. A flag set in `onError` comes out of order. The "no start-step" test was not needed. *Folded* (the seam is now a marker in the stream, from validation).
- **New since.** FIX-3373 overlaps the trace bullet. *Folded:* the trace records the retry only, and the fallback reason stays FIX-3373's. FIX-3363 is the base.
- **Necessity.** Right size. Bare `streamRetries` was rightly rejected.
- **Ergonomics.** The callback retry is capped at one by the SDK, so "not configurable" is forced. *Folded* into Not configurable and the goal's If wrong. *Watch* line added for a future SDK signal.
- **Concerns.** The `fsdev` readers showed both answers. *Folded:* both are in scope, plus a people row. The block `retry` policy still doubles. *Filed* as FIX-3376.

Validation (2026-12-23, technical and scope, then goal, blind):

- The engine snapshot ignores `content.added`, so a reload or a failed turn holds both attempts. *Folded:* the engine is in scope, and the contract table changes.
- An out-of-band transform counter can rewind before attempt one's tail is read. *Folded:* a marker part in the stream. A reset before any text is a no-op.
- Tool-input parts are held while a retry is possible. *Folded* into D1's Locks in and What changes.
- The paragraph break and the reasoning state need a reset. *Folded* into Decided, not asked.
- The docs line missed the models reference *Stream* table and the items reference. *Folded.*
- The goal check would pass a buffered answer, a whole-message reset, and an unnamed error. *Folded:* a frame check, a `multi-step` leg, named-error checks, four readings each reported on its own, and the run details.

## How it got here

- **Draft** — framed from the AI SDK review as "turn on stream retries", found by POC that
  the SDK shows both attempts' text with no seam, so the spec is the withdrawal FSD needs
  (built on `content.added` and the SDK's per-attempt transform call) with the retry and
  FIX-3372's fallback case on top.
- **Review round 1** — two facts corrected the direction's base: a mid-answer error part
  today ends the turn as if finished (it does not fail), so a non-retried one now fails the
  turn with the error named; and retryability reads through `ModelStreamError` to its cause.
  A withdrawn attempt's reported usage is counted. Greptile and Cursor.
- **Analysis and validation** — `content.added` replaces a part in every reader (the engine
  snapshot and both `fsdev` readers joined the client), the seam became a marker in the
  stream, retryability reuses `isRetryableError`, and the goal check grew a frame check and a
  `multi-step` leg. Direction unchanged.
