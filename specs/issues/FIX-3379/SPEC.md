# FIX-3379 · A streaming fallback list honours maxAttemptsPerModel

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **sets `retryPolicy: { maxAttemptsPerModel: 3 }` on an intent, and the first model returns 503 on every call** | The model gets 9 calls on `generate`, 3 when streamed before output, 2 when it fails mid-answer. The setting changes only the first count (POC `count.mts`) | The model gets 3 calls on every path, then the next model is tried ([D1](DECISIONS.md#d1)) |
| **leaves the default (2 attempts), and the first model is down** | `generate` makes 6 calls and waits about 13 s before the next model: the SDK retries twice, waiting 2 s and 4 s, under each of the list's two attempts | 2 calls and about 1 s, then the next model. A list of one model fails after 2 calls, not 6 |
| **streams an answer from a list, and the first model fails mid-answer, then answers on its next call** | The adapter retries once and clears the half answer; a second failure moves to the next model | The same model is retried up to `maxAttemptsPerModel` times. Each new call first clears the half answer, so the person sees one answer |
| **uses one model, not a list (`model: "openai/gpt-6-luna"`)** | 3 calls before output (the SDK's retries), 2 mid-answer (the adapter's one retry) | The same ([D2](DECISIONS.md#d2)) |

## The goal, and how we'll know it's met

**A fallback list's `maxAttemptsPerModel` is the number of calls one failing model gets, the same on `generate` and on a stream, before output or mid-answer, with no retry layer hidden under it; and a streamed retry shows one answer.**

| Is it the right goal? | |
|---|---|
| **The real need** | FIX-3379: *"Authors who set a retry policy on a model list: it means the same with or without streaming."* And: *"Retries live at one level only: if the AI SDK adapter already retries once (FIX-3375 D1), one failing model does not get adapter retries times list attempts."* |
| **Smaller, and rejected** | "Retry the stream path up to the setting, and keep the SDK's and the adapter's retries under it." Then the setting means the same on both paths only in that both multiply: 2 attempts would be 6 calls on `generate` and 4 mid-answer. The issue's own second bullet rules it out |
| **Bigger, and not this issue's** | One retry setting for a model that is not in a list (D2). Retrying a dropped connection or a stall mid-answer (FIX-3375 and FIX-861 keep both failing the turn) |
| **Not done if** | The check counts calls on a mock `GeneratorModel` instead of the real AI SDK adapter against an HTTP server · any path's count is not exactly the setting · a streamed retry ever shows two answers, live or stored · a step that ran something inside the failed call (a provider tool, or one that failed) is retried on the same model · the step after a local tool is not retried, though nothing ran inside it · a lone model's counts change · a 429 that names a wait is retried sooner than that wait · a 429 that asks for longer than `maxDelayMs` is retried on the same model instead of moving on · a list inside a list multiplies its attempts, or an exhausted inner list ends a stream before the next model is tried · cancelling the request during a wait still makes the next call · a stream retry waits a different time than `generate` with the same policy · the models reference still says a stream tries each model once |

```mermaid
flowchart LR
  S["local HTTP server · first model fails every call"] --> R["a real flow turn · an intent list · setting 1 and 3"]
  R --> O["calls the first server saw · the stored message · the live view"]
  O -->|"calls equal the setting on each path · one answer"| P["PASS · goal met"]
  C["control · the list's call mark dropped"] -.-> R
  O -.->|"under the control"| X["must FAIL · calls multiply"]
```

The check counts the calls the failing server receives, per path and per setting, and reads the answer the person gets. It never reads the list's or the adapter's internals.

| How we verify | |
|---|---|
| **Goal check** | `goals/model-failures/a-fallback-list-retries-each-model-as-set/` · real `fsdev run`, real AI SDK, `@ai-sdk/openai` with a `baseURL` against FIX-3375's local OpenAI-format server (`servers.mts`, reused) · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | Each leg runs at `maxAttemptsPerModel` 1 and 3 (an intent list, `models.retryPolicy` with `baseDelayMs: 10`, `maxDelayMs: 1000`). The count is the failing server's own call log.<br>`generate-503`: an unstreamed generator; the first server answers HTTP 503 every call. Calls = the setting; the second model answers.<br>`stream-503`: the same, streamed. Calls = the setting; the second model answers.<br>`stream-mid`: the first server streams a half sentence, then an `overloaded` error event, every call. Calls = the setting; stored, live and `fsdev run`'s joined lines hold the second model's sentence only, with no frame of the client's live item stream (read through `@flow-state-dev/client`) holding two sentences; the second model answers.<br>`recovers`: the first server fails mid-answer once, then answers (setting 3). Calls = 2; the second server sees none; one answer.<br>`retry-after`: on `generate` and on a stream, the first server answers 429 with `retry-after-ms: 600`, then answers: the second call comes no sooner than 600 ms after the first. This proves the header arrives over real HTTP; it asserts only a minimum gap.<br>`nested`: a generator model array whose first entry is an intent list (setting 3) of the failing model, then a second model; unstreamed and streamed. The failing server sees 3 calls in all, not 3 × the array's 2, and the second model answers.<br>`ran-inside`: FIX-3375's leg in a list: a provider search returns, then an error. One call, the turn fails, nothing ran twice.<br>The loop rules (backoff timing, a retry-after over `maxDelayMs`, cancel during a wait, the step after a local tool being retried with the tool run once, an exhausted inner list on each path) are vitest cases with fake timers in core, not goal legs: they are rules of the loop, and real-time gaps through a flow turn flake. A lone model is FIX-3375's `twice` leg, unchanged |
| **Input** | `pnpm tsx goals/model-failures/a-fallback-list-retries-each-model-as-set/run.mts`. Servers on free ports, started by the script, mode per leg in the URL path. Verdict through the goals `verdict` helper (PASS / FAIL / CAN'T TELL, exit 0 / 1 / 3) |
| **Anti-game** | Count calls on the server, never in FSD code. The errors are sent as a provider sends them (an HTTP status, an SSE error event) |
| **Control that must fail** | `GOAL_CONTROL=nested-retries` builds the list's models with a wrapper that drops the list's call mark before calling the adapter, so the SDK and the adapter retry under the list as they do today. `generate-503`, `stream-503` and `stream-mid` must FAIL on their call counts at setting 1 (3, 3 and 2 calls) and at setting 3 (9, 9 and 6). The clearing is FIX-3375's, held by its `no-withdraw` control |

## What changes

![Calls one failing model gets in a fallback list. Today, with the default setting of 2, 6 on generate, 3 on a stream that fails before output and 2 mid-answer; a setting of 3 changes only generate, to 9. After, the setting is the whole count on every path, and mid-answer the half answer is cleared before each new call](figures/what-changes.svg)

A fallback list makes every call its models get. When it calls a model it marks the call, and the AI SDK adapter then makes exactly one provider call: no SDK `maxRetries`, no mid-answer retry of its own. The list retries a retryable failure up to `maxAttemptsPerModel` times on `generate`, `generateStep`, `stream` and `streamStep`, waiting as its policy says, or as long as the provider's retry-after asks; a provider that asks for longer than `maxDelayMs` sends the list to the next model at once. On `streamStep`, a retry after output first yields `step_reset` (FIX-3375), so the half answer is cleared. The FIX-3375 no-restart rules hold for the same model as for the next one.

**What an author writes: nothing new.** The setting they already write starts to mean what it says:

```diff
  createModelResolver({
    intents: { chat: ["anthropic/claude-haiku-5-5", "openai/gpt-6-luna"] },
    retryPolicy: { maxAttemptsPerModel: 3 },
  });
- // a 503 on every call: 9 calls to claude-haiku on generate, 3 streamed, 2 mid-answer
+ // a 503 on every call: 3 calls to claude-haiku, on every path, then gpt-6-luna
```

**Docs:** update the models reference (`apps/docs/docs/reference/models.md` → *Fallback and retry*): the setting is the whole count for a list's model on every path; **Stream** gets the same attempts and waits as **Generate**, with the half answer cleared before a retry on the step path; the wait honours a provider's retry-after, and a longer ask than `maxDelayMs` moves to the next model; a model not in a list keeps the SDK's retries and the one mid-answer retry. The same "tries each model once" claim goes from `models.md` → *Lookups*, `reference/errors.md` (fallback errors) and `reference/generators.md` (the model-array note); the *Stream* table's "chunks already sent stay sent" is out of date since FIX-3375 and is fixed in the same pass. No new page. No contributor-doc change.

## How a list's call reaches the provider

```mermaid
flowchart LR
  L["fallback list · attempt n of the setting"] -->|"marked call"| A["adapter · one provider call · no SDK retries"]
  A -->|"answers"| D["done"]
  A -->|"retryable error"| W["list · waits · policy or retry-after"]
  W -->|"output was shown · streamStep"| R["yields step_reset"]
  W -->|"attempts left"| L
  R --> L
  W -->|"no attempts left"| N["next model, or the list fails"]
  U["a model not in a list"] -->|"unmarked call"| AS["adapter · SDK retries · one mid-answer retry"]
```

The list already holds the retry loop for `generate`. The stream loop gets the same loop, so one helper can serve both; the adapter's own mid-answer retry is that loop with one retry, for a model called without the mark.

## What stays as it is

- `retryPolicy`'s fields, defaults and where it is set. A generator's model array keeps its fixed `{ maxAttemptsPerModel: 2, baseDelayMs: 1000, maxDelayMs: 10000 }`.
- What is retryable (`isRetryableError`), and what happens to what is not, which differs by path today and stays so. A provider-load error and a message-prepare failure move to the next model at once on every path. Any other non-retryable error (a 400, an auth failure) moves to the next model on `generate`, and on a stream fails the call with the provider's own error (pinned by `fallback-model.test.ts`, "still surfaces an arbitrary non-retryable error"). The shared helper keeps that split; it only adds attempts for a retryable error.
- A multi-step call through a list (`generate` or `stream` with more than one step, used only by direct callers of `createFallbackModel`; the generator runs its own step loop) is not marked and behaves as today: the SDK retries inside each step, and restarting the whole call would run its tools again.
- A stall is FIX-861's: it is not retryable, so it is not retried on the same model.
- A model that is not in a list (D2).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Ways to try a model call again: the SDK's `maxRetries`, the adapter's mid-answer retry (`streamStepWithRetry`, FIX-3375), the list's `maxAttemptsPerModel` (`executeWithFallback`), a block's `retry` policy. Searched `retry`, `maxAttempts`, `attempt`, `backoff` across `packages/` | **Folds.** Inside a list, the list's loop is the only one that runs. There is no new author surface; the list's existing loop reaches the stream path, and the SDK's and the adapter's loops stand down for a marked call. Down from three nested layers to one inside a list |
| The list's stream loop (`executeStreamWithFallback`), one try per model | **Extends.** The same attempts and waits as the generate loop |
| `step_reset` and the no-restart rules (FIX-3375: `ranInside`, `isNoRestart`, `attemptUsageOf`) | **Reuses.** A retry on the same model obeys them as a move to the next model does |
| The adapter's retry-after reading (`retryDelayMs`), its own wait (`waitBeforeRetry`), and core's abortable `sleep` (`helpers/sleep.ts`, used by `runWithRetryPolicy`) | **Extends, one small refactor.** `retryDelayMs` can't serve the list as it is: it returns 2 s when no wait is named and caps a named one at 30 s. The rules move to an internal module beside `step-attempt.ts`: `isRetryableError`, and a reader that returns the provider's named wait, uncapped, or `undefined`, from the error or its cause (with `maxRetries: 0` the SDK throws the raw `APICallError`). The list and the adapter both import it, so there is no import cycle; the adapter keeps its own 2 s default and 30 s cap (D2). `waitBeforeRetry` and the list's bare `setTimeout` go, for `sleep`. `models/index.ts` keeps exporting `isRetryableError`. `runWithRetryPolicy` is promise-only, with no retry-after or `step_reset`, so it is not stretched |
| One provider call with `maxRetries: 0` (`evaluate.ts`) | **Same rule.** The adapter does for a marked call what the evaluator already does |
| A list inside a list (an intent entry in a generator model array, `PREPARE_EACH_CANDIDATE`) | **Extends.** The innermost list, the one that calls the real model, owns the count. An outer list calls a nested list once and moves on when it is exhausted, on every path, unless the no-restart rules forbid it. Today a nested list's `AggregateError` is retryable only when its text happens to match, and on `streamStep` it ends the turn before the next model; that goes |
| A call-option symbol a list puts on each model call (`CANDIDATE_PREPARE`, `prepared-model.ts`) | **Builds on the pattern.** One more symbol, the call mark, beside it |
| FIX-861 (#6776, open): stall limits, and the stream loop moving on after a stall before output | **Leaves alone.** It also changes `fallbackModel.ts` and `createAiSdkModelResolver.ts`; whichever lands second rebases both |
| FIX-3373 (a list that moved on records why) | **Leaves to it.** The attempt count it would record is now the setting |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| A call mark the list sets so the adapter makes one provider call | Setting `maxRetries: 0` on the model when the list is built · a second adapter method | A generator's model array and a custom model reuse the same instance a lone call gets, so a build-time setting would change lone calls too. Composed: a call option, like `CANDIDATE_PREPARE` |
| Retries on the list's stream loop | The generate loop's retries | Composed: the same loop, one helper for both paths |
| An internal module with the model-call retry rules (`isRetryableError`, the named-wait reader) | `retryDelayMs` and `waitBeforeRetry` in the adapter · `runWithRetryPolicy` | `retryDelayMs` hides "no wait named" behind a 2 s default and caps at 30 s; importing it into the list would make an import cycle. `sleep` replaces `waitBeforeRetry`. `runWithRetryPolicy` has no retry-after or `step_reset` |

| The debt | |
|---|---|
| **Removes** | Two hidden retry layers under every list model. The models reference's "a stream tries each model once" exception |
| **Adds** | One call-option symbol, internal, and with it two modes in the adapter (marked: one call; unmarked: today's retries): permanent by design while a lone model keeps its retries (D2) |
| **Leaves** | A model not in a list still has two layers (the SDK's, and the one mid-answer retry), and `retryPolicy` does not reach it (D2). A custom `GeneratorModel` in a list that retries internally still multiplies with the list: it does not read the mark. A multi-step call through a list keeps today's layers (What stays) |

**Net: down.** No new surface for authors; two nested retry layers removed inside a list, and one exception removed from the docs.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** in a list, the setting is the whole count on every path, and a streamed retry shows one answer. If wrong: we wanted the multiplied counts kept and only the stream path aligned; that is the rejected smaller goal, and D1's card prices it.

**[The debt](#whats-already-here-and-the-debt), net down:** one internal symbol in; two hidden retry layers and a docs exception out. If wrong: a custom model needs to read the mark too, which is additive.

1. **[D1](DECISIONS.md#d1) · In a list, `maxAttemptsPerModel` counts every call; the SDK's and the adapter's retries are off for the list's models.** If wrong: lists of one model fail after 2 calls where they used to get 6, until the author raises the setting; and a 429 asking for more than `maxDelayMs` moves on, where the SDK waited up to 60 s.
2. **[D2](DECISIONS.md#d2) · A model that is not in a list keeps today's retries.** If wrong: authors who expected `retryPolicy` to reach every model still find it doesn't.

**Open: none.** D1 is the one to weigh. The reasoning, what lost and what each locks in: [DECISIONS.md](DECISIONS.md).

*Size: one call mark read in the adapter, the list's retry loop shared by its generate and stream paths, the retry-after wait and abort on the list's waits. Improvement, core only. Blocked by FIX-3375 (merged). FIX-861 touches the same stream loop.*
