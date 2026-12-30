# FIX-3379 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Two decisions are
the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3379 · a list's retry setting means the same streamed or not"] --> D1["D1 · in a list the setting counts every call"]
  D1 -.->|"rejected · the setting multiplies with hidden retries"| X1["keep the SDK and adapter retries under the list"]
  I --> D2["D2 · a model not in a list keeps today's retries"]
  D2 -.->|"rejected · changes every single-model app"| X2["give a lone model the list's policy"]
  I --> S["scoped out · dropped connections and stalls mid-answer · FIX-861"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · In a list, `maxAttemptsPerModel` counts every call; the SDK's and the adapter's retries are off for the list's models

| | |
|---|---|
| **Instead of** | Keeping the SDK's `maxRetries` (2) and the adapter's one mid-answer retry under each of the list's attempts, and only giving the stream path the list's attempts. Then the default of 2 means 6 calls on `generate` and before output, and 4 mid-answer |
| **Because** | The issue asks for retries at one level, and an author reading `maxAttemptsPerModel: 2` reads two calls. A list exists to move on: today a model that is down holds the turn for about 13 s of SDK waits before the next model gets a chance (POC `count.mts`; the SDK waits 2 s, then 4 s). With one level, the list's wait honours the provider's retry-after, the job the SDK's loop did, so a rate limit is still respected. Philosophy tenet 3: subtract the hidden layers instead of adding a third rule beside them |
| **Locks in** | The setting is the whole count for a list's model, on `generate`, `generateStep`, `stream` and `streamStep`. A list of one model fails after 2 calls by default, not 6. The list's wait is the policy's, or the provider's retry-after when it asks for longer; a retry-after over `maxDelayMs` moves to the next model at once (the SDK waited up to 60 s on the same model). A request cancelled during the wait makes no further call. A custom `GeneratorModel` in a list keeps any retry of its own |

![D1: how many calls a model in a list gets when it keeps failing with 503. Exactly maxAttemptsPerModel, chosen, beside the setting times the SDK's retries. Decides it: 2 calls and about 1 s before the next model, not 6 calls and about 13 s on generate. Price: a list of one model fails after 2 calls, not 6, unless the author raises the setting. Tie: a model that answers is called once either way. Flips if: authors rely on the hidden retries in lists of one model](figures/d1-the-list-owns-every-call.svg)

It comes down to the model that is down: the list should give up on it after the calls the author set, and try the next one.

**What would change my mind:** apps that run one-model lists in production and count on the
six hidden calls to ride out a flaky provider. Then the default should rise with this change,
or the smaller goal wins.

<a name="d2"></a>
## D2 · A model that is not in a list keeps today's retries

| | |
|---|---|
| **Instead of** | Giving a lone model the list's default policy, so `maxAttemptsPerModel` means the same for every model |
| **Because** | The issue is about lists. A lone model has no `retryPolicy` today (the reference says so), and changing it changes the calls and timing of every app that names one model, for a rule no one asked for. Its two layers do not nest under a third, so the "retries times attempts" problem is not there |
| **Locks in** | `retryPolicy` stays a list setting. A lone model keeps 3 calls before output (the SDK's) and 2 mid-answer (the adapter's one retry). Giving it a policy later is additive |

![D2: what a model that is not in a list does. Keep today's retries, chosen, beside giving it the list's policy. Decides it: no app that names one model sees a change. Price: two rules stay, the setting for a list and the SDK's count for a lone model. Tie: a model that answers is called once either way. Flips if: authors want one retry setting for every model](figures/d2-one-model-keeps-its-retries.svg)

It comes down to not moving apps the issue does not touch.

**What would change my mind:** authors asking for one retry setting on a lone model. That is
its own issue, and this change leaves it a small one.

## Decided, not asked

- **The convergence point.** Every call a list makes to a model passes through one retry
  helper the generate and stream loops share. It sets the call mark, counts the attempts,
  waits, yields `step_reset` before a restart after output on `streamStep`, and applies the
  FIX-3375 no-restart rules (`tool_result` seen, `isNoRestart`) to the same model as to the
  next. Every producer of a list call goes through it: `generate`, `generateStep`, `stream`,
  `streamStep`.
- **The call mark** is a call-option symbol beside `CANDIDATE_PREPARE`. The adapter reads it:
  `maxRetries: 0` on the SDK call, and no mid-answer retry in `streamStep`. Wrappers that copy
  call options (`withPreparedMessages`) keep it. A model that ignores it is unchanged.
- **The adapter's own retry.** For an unmarked call it stays one retry (D2). It can be the same
  helper run with one retry, so the no-restart rules live once; that is the implementer's call.
- **A list inside a list.** The innermost list, the one that calls the real model, owns the
  count, so the author's setting on an intent holds inside a model array. An outer list calls a
  nested list (marked by `PREPARE_EACH_CANDIDATE`) once, and moves on when it is exhausted, on
  `generate` and on streams, unless the no-restart rules forbid it. The mark does not pass
  through lists. An outer list never runs a whole inner list again.
- **Multi-step calls are not marked.** `generate` or `stream` with more than one step, from a
  direct caller of `createFallbackModel`, keeps today's layers: a list restart would run its
  tools again, and the SDK's in-step retry does not. The generator's own step loop is marked.
- **The wait.** `min(maxDelayMs, baseDelayMs * 2^(n-1))`, or the provider's `retry-after-ms` /
  `retry-after` when that asks for longer. An ask over `maxDelayMs` is not waited out: the list
  moves to the next model. The named wait comes from one reader in a small internal module
  beside `step-attempt.ts` (with `isRetryableError`), uncapped, or `undefined` when none is
  named; it reads the error or its cause. The wait is core's `sleep`, cut short by the request's
  abort signal. The adapter keeps its 2 s default and 30 s cap for an unmarked call.
- **After a local tool.** The generator runs local tools between `streamStep` calls, so the
  next step is a fresh call with nothing run inside it: it is retried like any step, and the
  tool runs once.
- **Usage.** Each failed attempt's usage is counted, as FIX-3375 does for a move to the next
  model (`attemptUsageOf` on the reset or the thrown error).
- **When every attempt fails**, the error lists one line per attempt, as the generate path
  already does.

## Considered and dropped

- **`maxRetries: 0` on the model when the list is built.** A generator's model array and a
  custom model reuse the instance a lone call gets, so the setting would leak into lone calls.
- **Counting the adapter's retry as one of the list's attempts.** Keeps two loops that must
  agree on every rule; one loop is simpler.
- **Raising the default to 3 to keep lists of one model near today's count.** A change to
  every list for one case; the setting is there for it. Named on D1 as what would change my mind.

## Open / Settled

**Open:** none.

**Settled** — *Today's counts* (POC `poc/call-counts/count.mts`, real `wrapAiSdkModel` and
`createFallbackModel` over the SDK's mock model, `ai` 7.1.16). A model failing with a retryable
503 on every call, the next model answering:

| Path | setting 2 | setting 3 |
|---|---|---|
| list, `generate` | 6 | 9 |
| list, `streamStep`, before output | 3 | 3 |
| list, `streamStep`, mid-answer | 2 | 2 |
| lone model, `streamStep`, mid-answer | 2, then fails | |
| lone model, `generate` | 3, then fails | |

The SDK's waits are 2 s then 4 s (`DEFAULT_INITIAL_RETRY_DELAY_IN_MS = 2e3`, `backoffFactor = 2`,
read in `ai` 7.1.16). The premise held: the setting moves only the `generate` count today.

## Analysis

2026-12-23 · watermark: `main` at e99ba14b9 (FIX-3375 merged) · **Right approach.**

- **Reuse.** No new mechanism: the list's existing loop reaches the stream path, and FIX-3375's
  `step_reset` and no-restart rules are reused; the retry-after reading moves to a shared module
  and the wait to core's `sleep`. The call mark
  follows `CANDIDATE_PREPARE`; one provider call is what `evaluate.ts` already does.

Validation (2026-12-23, technical and scope, then goal, blind):

- A list inside a list would still multiply. *Folded:* a marked list tries each candidate once;
  a `nested` leg.
- A retry-after over `maxDelayMs` would waste an attempt. *Folded:* it moves to the next model.
- A multi-step call restarted by the list would run its tools again. *Folded:* not marked.
- The docs line missed three pages with the same claim. *Folded.*
- The goal check had no leg for backoff, cancel or a local tool result, and no control for the
  clearing or the wait. *Folded:* as vitest cases (review round 1).
- **Other shapes.** Counting the adapter's retry as a list attempt, and a build-time
  `maxRetries`, were weighed and dropped above.
- **New since.** FIX-3375 merged and shipped `step_reset`. FIX-861 (#6776) is open on the same
  stream loop.
- **Necessity.** The setting does not mean what it says on any path today; no user-space code
  can switch off the SDK's retries under a list.
- **Concerns.** Lists of one model lose hidden retries. *Recorded* on D1.

## How it got here

- **Draft** — framed from the issue's two outcomes; a POC counted today's calls and showed
  that the generate path already multiplies the setting with the SDK's retries, so "one level"
  covers both paths, not only the stream. Built on FIX-3375's `step_reset` and the list's
  generate loop.
- **Review round 1** (Jake) — the innermost list owns the count, and an outer list calls a
  nested list once and moves on ("outermost counts" could not give an intent's setting inside a
  fixed-2 array, and an exhausted inner list ended a stream). The step after a local tool is
  retried, as FIX-3375 already does. The retry-after reader and `isRetryableError` move to one
  internal module, and the wait to core's `sleep`. The loop-rule legs move to vitest.
