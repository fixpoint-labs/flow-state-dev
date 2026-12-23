# FIX-3375 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are
the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3375 · provider error mid-answer"] --> D1["D1 · retry once, retryable errors only"]
  D1 -.->|"rejected · the turn fails when one more try would finish it"| X1["skip · fail the turn as today"]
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
| **Instead of** | Skipping stream retries: a provider error after output started fails the turn, with the half answer kept and the error named, as today. Also, inside "retry": the SDK's automatic `streamRetries: N` |
| **Because** | The errors a provider sends mid-answer are mostly load errors (overloaded, a 5xx relayed in the stream) that a second call clears, and the turn has already paid for its earlier steps; failing it throws them away. AI SDK 7.1 reruns only the failing step and keeps earlier steps and their tool results. One retry, and only when the provider marks the error retryable, because `streamRetries: N` retries every mid-answer error part, retryable or not (POC case C), and a content refusal should not be asked twice. Philosophy tenet 2: the framework absorbs what serves every app; an app cannot do this itself, since the seam is inside the adapter |
| **Locks in** | Every generator on the AI SDK adapter retries a retryable mid-answer error once, with no option to turn it off. A second model call's cost on that path. The person sees the half answer vanish and the new one stream (D2). Skipping stays a one-line change in the adapter if it is ever wanted |

![D1: what a turn does when the provider errors mid-answer. Retry once, retryable errors only, chosen, beside skip and fail the turn as today. Decides it: an overloaded error that a second call clears no longer loses the turn and its earlier steps. Price: one more model call on that path, and text that vanishes and restarts. Tie: a non-retryable error or a dropped connection fails the turn either way. Flips if: mid-answer errors from our providers are mostly not transient](figures/d1-retry-once.svg)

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
| **Because** | A list exists so a second model can answer when the first can't; with the half answer cleared (D2's rewind), moving on no longer shows two answers, which was the only reason to stop. It is also what the code does today, minus the doubled text. Not after an FSD tool ran in the failed call: on the SDK-owned multi-step path a tool's effects already happened, and the next model would run it again |
| **Locks in** | A fallback list spends its next model on a mid-answer retryable error, after the adapter's own one retry (D1). The guard "no FSD tool ran in this call" on the stream path |

![D3: what a fallback list does when a model fails mid-answer. Clear the half answer and move on, unless an FSD tool ran, chosen, beside fail the turn. Decides it: a working second model answers instead of the turn failing. Price: a second model call on that path. Tie: after an FSD tool ran, the turn fails either way. Flips if: lists are meant to fail fast once output starts](figures/d3-fallback-moves-on.svg)

It comes down to the list's purpose: a second model that can answer should, once the doubled text is gone.

**What would change my mind:** apps that put a slow, costly model second as a last resort
only for "nothing came back". Then moving on mid-answer spends money they didn't mean to.

## Decided, not asked

- **The convergence point** is the generator's stream-chunk handler (`handleGeneratorStreamChunk`):
  every producer of `step_reset` (the AI SDK adapter, the fallback list, a custom
  `GeneratorModel`) reaches the person only through it. It rewinds `s.accumulated` to its
  length when the step began (the paragraph break included) and re-places the message's
  current part with `content.added`. Both stream loops (the SDK-owned `stream` and the
  framework-owned `streamStep`) go through it.
- **Seeing the retry.** The adapter counts calls to its `experimental_transform` factory; the
  SDK calls it once per attempt, in order with the parts (POC). A call that is not followed by
  `start-step` is a retry of the same step, and the adapter yields `step_reset` there. The
  implementer may use another seam with the same property; the POC is the bar.
- **Which errors.** "Retryable" is the rule the SDK already applies to a stream error before
  output: `isRetryable` on its exported `StreamProviderError` (which it builds from a
  provider's error part, reading `isRetryable`, the status code, or a message such as
  "overloaded") or on an `APICallError`. Read in the adapter's `onError`. One retry per step,
  through `streamRetries: 0` and `onError` returning `{ retry: true }`. The goal's `fatal` leg
  holds it on a real provider package.
- **Reasoning.** A reasoning item from the failed attempt that is still open is rewound like
  the text. One that already finished stays a finished item (reasoning is a record of work,
  not the answer), and the new attempt's reasoning opens a new item. Never one item holding
  both.
- **Tool input in progress.** The SDK holds back tool parts while a retry is possible, so a
  failed attempt's half tool call never reaches FSD. Nothing to withdraw.
- **History.** The stored message is the rewound text, and the next step's messages come from
  the SDK's settled result, which already holds only the finished attempt (POC). No history
  change.
- **The trace.** The generator's model-call trace records each withdrawn attempt: the error
  and that a retry or a fallback followed. Shape is the implementer's.
- **The fallback guard** moves on mid-answer only for a retryable error and only when no FSD
  tool ran in the failed call; the existing load-failure guard is unchanged.
- **Not configurable.** No generator option. One retry, retryable only, is the safe point;
  a count is additive later if a real case asks.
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
- **Skip (D1's other side).** Recorded on the card: zero cost, and the turn fails as today.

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
  - The `experimental_transform` factory is called once per attempt, at the seam, in order
    with the parts the reader sees.
- `client-reset/reset.mts` (the real client request store): `content.added` with the kept
  text on the same part withdraws the half answer when flushed per event; when the half
  delta and the reset land in the same frame, the queued delta comes back
  (`"partial Final answer."`). Hence the one client rule.

## Notes from review

None yet.

## Analysis

Pending.

## How it got here

- **Draft** — framed from the AI SDK review as "turn on stream retries", found by POC that
  the SDK shows both attempts' text with no seam, so the spec is the withdrawal FSD needs
  (built on `content.added` and the SDK's per-attempt transform call) with the retry and
  FIX-3372's fallback case on top.
