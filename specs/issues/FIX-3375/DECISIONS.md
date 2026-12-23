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
  I --> D3["D3 · fallback list clears and moves on, on the step path"]
  D3 -.->|"rejected · a working second model goes unused"| X3["fail the turn mid-answer"]
  I --> F["folded in · FIX-3372"]
  I --> S["scoped out · dropped connections · stalls mid-answer (FIX-861 D2)"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Retry a mid-answer provider error once, instead of failing the turn

| | |
|---|---|
| **Instead of** | Skipping stream retries: a provider error after output started fails the turn, with the half answer kept and the error named. (Today is worse than either: the turn ends as if it had finished, see *Ending a failed attempt*.) Also, inside "retry": the SDK's stream retry (`streamRetries`, alone or with `onError`) |
| **Because** | The errors a provider sends mid-answer are mostly load errors (overloaded, a 5xx relayed in the stream) that a second call clears (where the provider package marks them: `@ai-sdk/openai` and Anthropic's packages do; `@ai-sdk/openai-compatible` marks a load error in the stream retryable only for a few exact messages, so behind it many fail the turn instead), and the turn has already paid for its earlier steps; failing it throws them away. FSD already calls the model once per step (`streamStep`), so the adapter makes the failing step's call again and earlier steps and their tool results stay. One retry, and only when the provider marks the error retryable, because a content refusal should not be asked twice. FSD's own loop, not the SDK's stream retry: that retries every error part, retryable or not (POC case C), hands both attempts over with no seam (case B), and holds back tool input while a retry is possible. Philosophy tenet 2: the framework absorbs what serves every app; an app cannot do this itself, since the seam is inside the adapter |
| **Locks in** | Every generator on the AI SDK adapter retries a retryable mid-answer error once, with no option to turn it off. A second model call's cost on that path. The person sees the half answer vanish and the new one stream (D2). A step that had started a tool call is retried too, but only while nothing has run inside the failed attempt. FSD's own tools never run inside the call (`asStepOptions` strips their `execute`), but `providerTools` keep theirs (the documented bash and `writeFile` wiring), and provider-run search runs on the provider's side. Once the attempt has streamed a `tool_result`, neither the retry nor the fallback list restarts it: the turn fails with the error named. Price: a step whose search already returned is not retried. A step's citations are held until it finishes, so a withdrawn attempt's sources never show. FSD owns the backoff (a short wait, or the provider's retry-after, cut short by the request's abort signal). A count above one stays an additive change to FSD's loop. Skipping stays a one-line change in the adapter if it is ever wanted |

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
## D3 · A fallback list that fails mid-answer clears the half answer and moves on

| | |
|---|---|
| **Instead of** | Failing the turn when a fallback list's model fails after output started, with the half answer kept. That was FIX-3372's first allowed outcome, and the one the code comment in `executeStreamWithFallback` describes ("an error after content has been emitted surfaces"), though the code moves on |
| **Because** | A list exists so a second model can answer when the first can't; with the half answer cleared (D2's rewind), moving on no longer shows two answers, which was the only reason to stop. It is also what the code does today for an error the call throws, minus the doubled text. Only on the step path (`streamStep`), where one call is one step and FSD runs the tools between calls; on the legacy `stream` path one call spans steps and tools, so a restart could run a tool twice, and it fails the turn mid-answer instead |
| **Locks in** | A fallback list spends its next model on a mid-answer retryable error, after the adapter's own one retry (D1). A list of models without `streamStep` (custom models only; every AI SDK model has it) no longer moves on mid-answer: it fails the turn with the half answer kept |

![D3: what a fallback list does when a model fails mid-answer. Clear the half answer and move on, on the step path, chosen, beside fail the turn. Decides it: a working second model answers instead of the turn failing. Price: a second model call on that path. Tie: a model without streamStep fails the turn either way. Flips if: lists are meant to fail fast once output starts](figures/d3-fallback-moves-on.svg)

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
  the earlier step's text. A `step_reset` before the step has shown any text emits no
  `content.added` (there is no message to rewind), but it still drops the step's held
  citations (*Citations*), so it never returns early (a retry before output also
  starts a new SDK attempt). On the SDK adapter the generator always takes the
  framework-owned `streamStep` path, one call per step, so "when the step began" is the
  start of the call. The legacy SDK-owned `stream` path gets no withdrawal: it never
  restarts after output (D3), so there is no second rewind shape.
- **Every reader of `content.added` replaces the part.** The client store (drops queued
  deltas for the part, as `content.done` does), the engine's response emitter (its
  in-flight item snapshot, today updated by `content.delta` only, replaces the part, so a
  reload, a resume and a failed turn's stored message agree with the live view), `fsdev
  run` (a `content_added` line) and `fsdev chat` (ends the line, a short "retrying" note,
  the new text on a fresh line), and text-to-speech (`tts-emitter-hook.ts`: on a text part
  it clears that item's sentence buffer and drops its queued sentences; audio already played
  can't be taken back). `streaming.md`'s contract table and `items.md` change
  with it. Replaying `content.added` on resume stays correct: each replaces.
- **The retry loop.** In the adapter's `streamStep`: read the attempt to its end; on an
  error part that is retryable and the first one this step,
  wait, yield `step_reset`, and make the same `streamText` call again. The reset sits between
  the attempts because the first is fully read before the second starts. The wait is about
  2s, or the provider's retry-after when it sends one, and ends early on the request's abort
  signal (then the turn is cancelled, not retried). No `streamRetries`: without it the SDK
  does not hold back tool parts, so tool input streams live (`shouldBufferToolParts`, read in
  7.1.16).
- **Ending a failed attempt.** Today a mid-answer error part does not throw: the SDK settles
  the step with finish reason `error` and the half text (checked on 7.1.16), the adapter logs
  the part and yields a normal `finish`, and the turn completes with the half answer. After
  this change, an error part that is not retried (not retryable, or the one retry used) ends
  the call with a `ModelStreamError` whose cause is the provider's error, so the turn fails
  with the error named and the fallback list sees a throw it can move on from. Only the
  `error` finish that an error part causes; what FSD does with `length` and other incomplete
  finishes is a separate product decision, not this spec's.
- **Which errors.** Core's `isRetryableError` (`fallbackModel.ts`), the rule the fallback
  list already uses, made to read through a `ModelStreamError` to its cause and through the SDK's `RetryError`
  to its `lastError` (today it reads only the wrapper, so a wrapped provider error never
  counts as retryable, and a streaming list stops at a model whose 429 used up `maxRetries`;
  the goal's `fallback-429` leg holds it), asked by the adapter's retry loop. It reads an error's `isRetryable`,
  which the SDK's exported `StreamProviderError` carries (the SDK builds it from a
  provider's error part, reading `isRetryable`, the status code, or a message such as
  "overloaded"). One rule, not a third: the mechanism list already flags two
  `isRetryableError` functions. One retry per step. The goal's `fatal` leg holds it on
  a real provider package.
- **Reasoning.** A reasoning item from the failed attempt that is still open is rewound like
  the text. One that already finished stays a finished item (reasoning is a record of work,
  not the answer), and the new attempt's reasoning opens a new item: the generator's
  per-call reasoning state (`reasoningItemId`, `reasoningStarted`) is reset at the rewind.
  Never one item holding both.
- **Tool input in progress.** Tool input streams live. A restart leaves the failed attempt's
  `tool_call_progress` items as they are: they are transient (`useSession` drops them by
  default), and no call's progress item is settled today. Restarting a step that had started
  a tool call is safe on `streamStep` while only arguments have streamed: FSD's tools have
  their `execute` stripped and run after the call. It is not safe once a `tool_result` has
  streamed (a `providerTools` entry with `execute`, or a provider-run tool): then the adapter
  does not retry and marks its thrown error so the fallback list does not move on either. If an app that opts in to transient items needs a withdrawal signal,
  that is a fix to the item's lifecycle for every call, its own issue.
- **Citations.** `source` items are stored and get a fresh id each (`buildSourceItem`), so a
  withdrawn attempt's citations would stay beside the new answer. The generator holds a
  step's `source` items until its `finish` chunk and drops them on `step_reset`. Price:
  citations appear at the end of the step, not as they arrive. One rule for the adapter's
  retry and the fallback list (which has the gap today too).
- **History.** The stored message is the rewound text, and the next step's messages come from
  the attempt that finished, the only call result the adapter returns. No history change.
- **Spend.** Usage reported by any failed attempt, withdrawn or final, is counted before the
  reset or the throw, through the existing per-step spend report (`onGeneratorModelResult`,
  `request-spend-ledger.ts`). No new ledger. The final one matters: today an error part still
  yields a `finish` with its usage, which `reportStepSpend` counts; once the adapter throws,
  that path is skipped unless the count comes first. Providers rarely report usage on a
  cut-off stream (OpenAI, OpenAI-compatible and Anthropic reported none in review), so this
  seldom fires. The bound is one extra call per step.
- **The trace.** The generator's model-call trace records the adapter's withdrawn attempt:
  the error and that a retry followed. Shape is the implementer's. Why a fallback list
  moved on is FIX-3373's.
- **The fallback guard** moves on mid-answer only for a retryable error and only on the
  `streamStep` path; the existing load-failure guard is unchanged.
- **Retries at one level.** The adapter retries once; the fallback stream path still tries
  each model once. Making the list honour `maxAttemptsPerModel` while streaming is FIX-3379,
  which must keep retries at one level, or one failing model costs adapter retries times list
  attempts.
- **Not configurable.** No generator option. A count is additive later.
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
- **The SDK's stream retry with a seam marker** (`streamRetries: 0`, `onError` returning
  `{ retry: true }`, a marker part from a per-attempt `experimental_transform`). The first
  draft. Dropped in review round 2: FSD already makes one call per step, so its own loop is
  simpler, needs no marker, streams tool input live, counts each attempt's usage, and owns
  the retry count; the SDK's version caps a callback retry at one and holds tool input back.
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
    is first pulled, which buffering can move ahead of the reader. Hence (in the first draft) a marker part in
    the stream, not the call itself.
- `client-reset/reset.mts` (the real client request store): `content.added` with the kept
  text on the same part withdraws the half answer when flushed per event; when the half
  delta and the reset land in the same frame, the queued delta comes back
  (`"partial Final answer."`). Hence the one client rule.

## Notes from review

Round 1 (PR 6767, automated reviewers). For the implementer to weigh, verbatim:

- "on `model: [failing, answering]`, a mid-answer retryable error can cost **adapter retry (D1) + fallback leg (D3)** before success — not a spec problem, but the stacked cost is easy to miss when reading D1 in isolation." ([Cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6767#discussion_r5025911869))
- "Suggest impl explicitly copy the **delta-queue delete** pattern from `applyContentDone` into `applyContentAdded` (POC `reset.mts` case 2) and add a unit test beside that POC so frame-batching regressions don't slip through." ([Cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6767#discussion_r5025911877))
- "Implementation should keep marker detection O(1) per stream part and avoid logging in the per-delta loop." The marker is gone (round 2); the logging half stands. ([Cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6767#discussion_r5025911860))

Round 2 (Jake, on PR 6767). Folded, each thread's heading verbatim:

- "Consider a plain retry loop in the adapter's `streamStep` instead of the SDK's `onError` retry plus a transform marker." D1, *The retry loop*, *Tool input*, *Spend*. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6767#discussion_r5025964247))
- "I'd support withdrawal on `streamStep` only." D3 and the convergence point; it answers Cursor's round-1 scope note. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6767#discussion_r5025964444))
- "Text-to-speech is a reader too, and it's missing here." Every reader, and a row in *What's already here*. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6767#discussion_r5025964251))
- "Refactor opportunity (optional, could be a follow-up): one retry rule for streaming and non-streaming." Filed as FIX-3379, with retries at one level. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6767#discussion_r5025964256))
- "The "Today" column is wrong for a provider error part, and the fix is missing from "What changes"." Already folded in round 1 (*Ending a failed attempt*, *Which errors*). ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6767#discussion_r5025964239))

Round 3 (Jake, second look on PR 6770). Folded, verbatim:

- "Reading through to `cause` doesn't cover the most common case: a 429 before any output." The rule also reads `RetryError.lastError`; *What stays as it is* corrected; a `fallback-429` leg. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6770#discussion_r5026013285))
- "The goal check's "retryable" payload is not retryable on `@ai-sdk/openai-compatible`." The check uses `@ai-sdk/openai` chat with a `baseURL`; D1's *Because* names the limit. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6770#discussion_r5026013292))
- "usage reported by any failed attempt, withdrawn or final, is counted before the reset or the throw." *Spend*; the unmetered mark is dropped. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6770#discussion_r5026013316))
- Withdraw on `streamStep` only, and the plain loop: already folded in round 2. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6770#discussion_r5026013323))
- "A half tool call can still need withdrawing, through the fallback list." The adapter retries those steps too (D1). The `incomplete` rule first folded here was dropped in round 4. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6770#discussion_r5026017827))

Round 4 (Jake, on PR 6774). Folded, verbatim:

- "Keep the wider retry, but drop the `incomplete` rule." *Tool input in progress*, D1, `SPEC.md`. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6774#discussion_r5026050801))
- ""Nothing runs twice" isn't true for provider-run tools, and this PR brings them into the retry." D1 accepts a provider tool running twice; *Citations* holds a step's sources to its end. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6774#discussion_r5026050816))
- "No goal leg covers the retry this PR adds." `tool-started` leg, plus a `sources` leg. ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6774#discussion_r5026050824))
- Cursor security review (High): "`providerTools` are copied through as raw AI SDK objects, including any `execute`." Folded: no restart once a `tool_result` streamed in the failed attempt, for the retry and the fallback list; a `ran-inside` leg. This replaces round 4's "a provider-run tool may run twice, accepted". ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6774#discussion_r5026052696))
- For the implementer: "Put them all in `StreamEmissionState`, with one function that records the step's start and one that rewinds to it." (the text length, the paragraph break, the reasoning state, the held sources)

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
- An out-of-band transform counter can rewind before attempt one's tail is read. *Folded:* a marker part in the stream. A reset before any text emits no `content.added` (tool-call items are still settled, round 3).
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
- **Review round 2** — the retry moved from the SDK's stream retry with a seam marker to FSD's
  own loop in `streamStep`, and withdrawal is on the step path only. Text-to-speech joined the
  readers. Jake.
- **Review round 3** — retryability also reads the SDK's `RetryError`, which fixes a
  streaming list that stopped at a 429 before output; the goal check moved to `@ai-sdk/openai`;
  a final failed attempt's usage is counted before the throw; steps with a tool call
  started are retried too. Jake.
- **Review round 4** — the `incomplete` rule for tool-call items was dropped (nothing shows
  them); a step's citations are held to its end and dropped on reset; a `tool-started` leg. Jake. Then
  Cursor's security review showed `providerTools` keep their `execute` (bash, `writeFile`),
  so a step restarts only while nothing ran inside it; a `ran-inside` leg.
