# FIX-861 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Two decisions are
the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-861"] --> D1["D1 · limits on by default · 5 min first output · 2 min between · 10 min unstreamed"]
  D1 -.->|"rejected · nobody sets it, so the hang stays"| X1["off until a generator sets one"]
  I --> D2["D2 · skip a model that sent nothing · fail the turn mid-answer"]
  D2 -.->|"rejected · a second answer would start after half of the first"| X2["skip on any stall"]
  I --> S["scoped out · totalMs to FIX-636 · toolMs already served · evaluators"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Every generator gets limits by default: 5 minutes to first output, 2 minutes between outputs, 10 minutes for an unstreamed call

| | |
|---|---|
| **Instead of** | No limit until an author sets `timeout` on a generator |
| **Because** | The hang is today's default, and no generator can set a limit today: the option does not exist (POC `today.mts`). An opt-in leaves every existing app where it is. The values are wide on purpose: the SDK counts reasoning text as output, so a reasoning model that streams its thinking resets the clock; 5 minutes leaves room for one that thinks silently. FIX-861 asks for defaults "so the protection is on without per-flow configuration" |
| **Locks in** | The option name `timeout` on the generator config, with the SDK's own keys `firstChunkMs`, `chunkMs`, `stepMs`, and `false` to turn all three off. Every app that upgrades gets the limits. A model that sends nothing for 5 minutes now fails where it used to finish late |

![D1: whether a generator has limits when its author sets none. On by default, chosen, beside off until set. Decides it: a hung call today holds the turn forever and nobody sets a limit. Price: a model silent past 5 minutes fails until its generator raises the limit. Tie: an author can set any value either way. Flips if real models often go silent past 5 minutes before their first output](figures/d1-limits-on-by-default.svg)

It comes down to the hang being the default: off-by-default leaves every app hanging.

**What would change my mind:** a model we support that routinely sends nothing for more than
5 minutes before it answers (hidden reasoning at its highest effort). Then the first-output
default rises to match it, and the other two stay.

<a name="d2"></a>
## D2 · A model that sends nothing in time is skipped for the next on the list; one that stops mid-answer fails the turn

| | |
|---|---|
| **Instead of** | Skipping to the next model on any stall, or failing the turn on any stall |
| **Because** | A fallback list exists to ride out one provider going bad, and a model that sent nothing has cost the person only time. A model that stopped mid-answer has already shown part of an answer; the next model starts its own from the beginning, so the person would read the start of one answer followed by a whole second one. The stream path already guards a provider-load failure this way: it moves on only while nothing has been yielded. The stall case joins that guard and is keyed the same way, on whether a chunk was yielded, not on which limit fired. An unstreamed call shows nothing until it returns, and the unstreamed path already moves on from a non-retryable error, so its `stepMs` limit counts as "sent nothing" with no change |
| **Locks in** | A first-output stall and an unstreamed limit are failures the fallback list moves past. A mid-answer stall is not, so the turn fails with the partial text kept and an error naming the limit |

![D2: what a fallback list does when a model stalls. Skip it only when it sent nothing, chosen, beside skip on any stall. Decides it: a mid-answer skip shows half of one answer and then a second. Price: a mid-answer stall fails a turn the next model could have answered. Tie: a model that sent nothing is skipped either way. Flips if the person's view could drop the half answer before the next model starts](figures/d2-skip-only-before-output.svg)

It comes down to what the person reads: skipping mid-answer shows two answers, one cut off.

**What would change my mind:** the turn's items can retract a half answer cleanly when the
next model starts (one answer shown, not two). Then a mid-answer stall moves on too.

## Decided, not asked

- **The keys are the SDK's own names** (`firstChunkMs`, `chunkMs`, `stepMs`), passed through
  unchanged, so a reader of the AI SDK docs knows them. A key FSD does not pass is a type
  error, not a silent no-op: `totalMs` and `toolMs` are not offered.
- **A key an author sets replaces only that key's default.** `timeout: { stepMs: 20_000 }` keeps
  the other two defaults.
- **Where the values reach the SDK, the one convergence point:** the AI SDK adapter's request
  build (`buildAiSdkRequest` in `createAiSdkModelResolver.ts`). Every writer goes through it:
  the generator's SDK-driven `stream` and `generate`, the framework-owned per-step
  `streamStep` / `generateStep`, each fallback candidate, and the output-repair call. The
  streamed paths pass `firstChunkMs` and `chunkMs` only: the SDK's step clock is not reset by
  output, so `stepMs` on a stream would fail a long answer that streams steadily. The unstreamed
  paths pass `stepMs` only, because the SDK warns on the other two outside a stream (read in
  `ai` 7.1.16). The defaults are applied inside the adapter, so the repair call gets them too.
- **The wait before the stream exists.** The SDK's first-output clock starts only once the
  provider has answered the request (POC `headers.mjs`), so the adapter bounds that wait itself,
  with the same `firstChunkMs` and the same `TimeoutError`, around the provider's stream call.
- **The error.** The adapter recognises the SDK's `TimeoutError` by name in the cause chain and
  puts the limit and its length on the top-level message, keeping the `TimeoutError` as the cause.
  No new error class: the message and the cause are what a person and a handler read.
- **No same-model retry for a stall.** A model that sent nothing for 5 minutes is not tried again
  for another 5. The fallback list moves to the next model, and a list of one fails. So a stall is
  not made retryable in `isRetryableError`: the unstreamed path would retry the same model.
- **A person's stop wins.** The SDK merges the request's signal with its own clocks; a stop
  still reads as a cancel (`isAbortLike` reads `AbortError`, the clocks raise `TimeoutError`).
- **Not from mixins or prompt files.** `timeout` is set on the generator only. It is a property of
  the call, not of a reusable prompt or tool set.

## Considered and dropped

- **The simpler approach, exposing the SDK's `timeout` with no defaults and no fallback
  change.** It is the *smaller, and rejected* goal: nobody sets it, and a list with a working
  second model still fails.
- **One server-wide setting** (`createFlowState({ modelTimeout })`). Nobody has asked to tune the
  limits across a whole server, and the defaults plus a per-generator value cover the cases in
  the issue. Additive later.
- **`totalMs`** (one deadline for the whole multi-step call). A long agent loop with many tool
  calls is healthy; a ceiling on it is the run-wide deadline FIX-636 owns.
- **FSD's own timer around the whole stream.** The SDK already runs the clocks per model call and
  clears them between calls; a second timer would disagree with it at the edges. The one place
  FSD times the call itself is the gap before the stream exists, which the SDK does not cover.

## Open / Settled

**Open:** none.

**Settled (POC `poc/stall-behaviour/`, 2026-12-22, `ai` 7.1.16):**

- `stall.mjs`: with `timeout: { firstChunkMs: 200, chunkMs: 200 }`, a stream that sends nothing
  emits `abort`, and its `finishReason` rejects with `TimeoutError: First chunk timeout of 200ms
  exceeded`. One that sends one delta and stops rejects with `Chunk timeout of 200ms exceeded`.
  With `maxRetries: 2` the SDK still makes **one** model call: it does not retry a stall.
- `today.mts`: FSD's `wrapAiSdkModel` over the same stalling model is still streaming after 3s
  (no limit can be passed), and `isRetryableError` returns `false` for the wrapped `TimeoutError`,
  so the fallback list's stream path would not move on (its unstreamed path already does).

- `headers.mjs` (added after review): a provider that never answers the request is still pending
  after 3s with `firstChunkMs: 300`; only `stepMs` ends it. The SDK's first-output clock starts
  once the stream exists.
- `http-headers.mjs`: the same over real HTTP, with the `@ai-sdk/openai` provider calling a local
  server that accepts the connection and writes nothing. Same result: pending after 3s with
  `firstChunkMs` alone, and `stepMs` ends it at 600ms.

The premise held for a stream that opens: the SDK ends the call and FSD has to choose what the
list does with it. It did not hold before the stream opens, so the adapter covers that wait.

## Notes from review

For the implementer to weigh against the real code. Recorded verbatim, not folded into the design.

- cursor[bot], security review: *"keep `timeout` off caller input and `providerOptions`; reject non-finite limit values; do not mark a stall retryable in `isRetryableError` (the stream path already falls through on retryable errors after the first chunk)."*
- cursor[bot], on the goal's `default` leg: *"it is ~5 minutes wall-clock. Fine for implementer completion / slow tier; if this goal ever lands in default CI, tag it `@slow` or run it like other multi-minute goals so PR loops do not absorb it accidentally."*
- cursor[bot], on the repair call: *"if we care about judgments with custom `stepMs`, the implementer will need to thread generator `timeout` into the repair `generate` call (or explicitly document that repair is always default-bounded). Otherwise repair may fail earlier/later than the parent generator the author configured."*
- cursor[bot], on the stream guard: *"Stream fallback fix is likely a small `isStallTimeoutError` (walk cause chain like `isAbortLike`) OR'd into the existing `!yieldedFirstChunk` continue — **not** a change to `isRetryableError`."*

## Analysis

2026-12-22 · against `main` at the AI SDK 7.1 upgrade (FIX-3363). **Right approach, scoped
down.** Reuse: composes the SDK's own clocks and the fallback list's existing pre-output guard; no
new mechanism. Other shapes: an FSD-side timer and a server-wide setting, both dropped above.
Should it exist: yes; the hang is reproducible today (POC). Scope: FIX-861's `totalMs` and
`toolMs` halves go elsewhere (FIX-636, and the tool limit that exists).

## How it got here

- **Draft** — FIX-861 framed as a per-model-call limit: the SDK's 7.1 clocks with defaults on, a
  stall named in the error, and the fallback list moving past a model that sent nothing.
  Validation narrowed it before publishing: `stepMs` bounds unstreamed calls only (the SDK's step
  clock ignores output, so it would fail long streamed answers), and only the fallback list's
  stream path changes (its unstreamed path already moves on).
- **Review fold** — the adapter bounds the wait before the stream exists with `firstChunkMs`,
  because a review showed, and `headers.mjs` confirmed, that the SDK's first-output clock starts
  only once the provider answers the request.
