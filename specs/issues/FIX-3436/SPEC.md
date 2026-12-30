# FIX-3436 · A turn fails when the provider cuts off the answer

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **is mid-conversation when the provider's stream stops partway through the answer** (the provider or a proxy closes the stream before the end-of-answer signal) | The turn completes. The half answer is the reply, stored and shown, and the next turn's history carries it. Nothing says it is incomplete (POC `probe.mts`) | The step is tried once more and the person sees one answer. If the second try is cut off too, the turn fails naming the cut-off, with the half answer handled as FIX-3375 handles one ([D1](DECISIONS.md#d1)) |
| **streams from a fallback list, and the first model's stream is cut off** | The turn completes with the first model's half answer; the list never moves on | The list treats it as a retryable failure: the same model is tried again or the next model answers, with the half answer cleared first |
| **gets a reply that stopped at the output token limit (`maxTokens`)** | The turn completes. Nothing on the reply says it was cut short | The turn still completes, and the reply's `message` item says `finishReason: "length"`, so an app can show "cut off" or offer to continue ([D2](DECISIONS.md#d2)) |
| **gets a normal reply** | Completes | The same. The item carries no `finishReason` |

## The goal, and how we'll know it's met

**A reply the provider cut off is never passed off as a whole answer: an interrupted answer is retried or fails the turn, and a reply stopped at the token limit or by the provider's content filter says so on the reply, while a normal reply is unchanged.**

| Is it the right goal? | |
|---|---|
| **The real need** | From the AI SDK review: the SDK now reports `interrupted` (*"provider stream ended without a completion signal; output may be incomplete"*) and FSD acts on no finish reason but `error` (FIX-3375 fails or retries it), so `length` and `interrupted` finish as complete. The pick (coordinator, not yet Jake's): *"Interrupted answers fail the turn, as errors now do, and length-limited answers still complete with the reason shown."* |
| **Smaller, and rejected** | "Fail the turn on `interrupted`, and do nothing for `length`." A reply cut at the token limit would still read as whole, which is half the problem the review found |
| **Bigger, and not this issue's** | Continuing a cut-off reply on its own (a second call that asks the model to go on). A built-in renderer that draws "cut off" (Leaves). Reading a dropped stream on provider packages that report it as `other` (Leaves). The `error` finish reason: FIX-3375 already fails or retries an error part, and the SDK reports `error` only with one |
| **Not done if** | The check runs on a mock `GeneratorModel` instead of the real AI SDK adapter and provider over HTTP · an interrupted answer completes the turn · a retried step shows two answers, live or stored · a cut-off makes more calls than one retry (or than a list's rules) allow · the turn fails without naming the cut-off · a failed turn's half answer reaches the next turn's history as a whole reply · an earlier step's text or tool result is lost when a later step is cut off · a reply stopped at the limit or by the content filter fails, loses its text, or is unmarked in any reading · `finishReason` appears on a normal reply in any reading · `finishReason` reaches the model in the next turn's history · a step that ran something inside the cut-off call is retried |

```mermaid
flowchart LR
  S["local server · Anthropic stream format · drops or stops per leg"] --> R["a real flow turn · real AI SDK adapter"]
  R --> O["the stored request · the live view · fsdev run lines · the server's call log"]
  O -->|"cut-off retried or failed by name · length marked · stop unmarked"| P["PASS · goal met"]
  C["control · the provider's finish reason rewritten to stop"] -.-> R
  O -.->|"under the control"| X["must FAIL · half answer completes · length unmarked"]
```

The check reads what the person and the next turn get, never the adapter's internals.

| How we verify | |
|---|---|
| **Goal check** | `goals/model-failures/a-cut-off-answer-is-never-passed-off-as-whole/` · a new local Anthropic-format server beside FIX-3375's `servers.mts`, the real adapter over `@ai-sdk/anthropic` 4.0.126 (the goals' pin, which reports `interrupted`) · run by the implementer · verdict in the implementation PR |
| **Readings** | FIX-3375's four (its `goal.md` → Input): **stored** (the request's items through `client.sessions.requests`), **live** (a client request store fed from the SSE response, each frame recorded), **ndjson** (`fsdev run`'s lines, joined as a reader joins them), **next** (the next turn's request body, from the server's log). Every leg runs its turn in-process and through a real `fsdev run` |
| **The server** | The model id picks the script (`<script>.<reading>`, as FIX-3375). A cut: `message_start`, `content_block_start`, a `content_block_delta` with half a sentence, then the response closes, with no `content_block_stop`, `message_delta` or `message_stop`. A limit: the same, then `content_block_stop`, `message_delta` with `stop_reason: "max_tokens"`, `message_stop`. A filter: the same with `stop_reason: "refusal"` (the provider maps it to `content-filter`). Every sentence carries a nonce new each run, and a half carries its call number |
| **Signal** | `precondition`: raw `streamText` on this server and pin reports `interrupted` for the cut, `length` for the limit, with no `error` part. Else the run is CAN'T TELL.<br>`cut-once`: the first call is cut, the second answers. The turn completes; stored, ndjson and the last live frame equal the answer; no frame holds the half and the answer together; exactly 2 calls.<br>`cut-twice`: both calls cut. The turn fails, in-process and with `fsdev run` exiting non-zero; its error code is `provider_unavailable_error` and its message holds the fixed text the spec's error names (`stopped the answer before it finished`); exactly 2 calls; next does not carry the half as an assistant reply.<br>`multi-step`: step 1 says a sentence and calls a local tool; step 2 is cut once, then answers. Step 1's sentence and tool result stay in stored, ndjson and next; the tool ran once.<br>`cut-in-list`: `model: [cut, answering]`, the first cut on every call. The turn completes; stored, live and ndjson hold the second model's sentence only; the first server's calls are what the list's rules allow (2 under FIX-3375; the setting once FIX-3379 lands).<br>`length` and `content-filter`: the turn completes; stored, the last live frame and ndjson carry `finishReason` (`"length"`, `"content-filter"`) and the text; next carries the text and no `finishReason` key.<br>`stop`: a normal end; no reading carries a `finishReason` key.<br>A step that ran something inside a cut-off call is not retried: a core vitest case on the adapter (FIX-3375's `ran-inside` leg holds the rule on the real path; the cut joins the same rule) |
| **Input** | `pnpm --dir goals exec tsx model-failures/a-cut-off-answer-is-never-passed-off-as-whole/run.mts`. Verdict through the goals `verdict` helper (PASS / FAIL / CAN'T TELL, exit 0 / 1 / 3) |
| **Anti-game** | The server cuts the stream as a provider does: it closes the response, with no error event; nothing in FSD is told. Every leg reads stored, live, ndjson and next, and the server's call log, never the adapter's or the generator's internals |
| **Control that must fail** | `GOAL_CONTROL=finish-hidden` wraps the Anthropic language model in AI SDK middleware (`wrapLanguageModel`) that rewrites every stream's finish reason to `stop`, so FSD never gets the signal. `cut-once`, `cut-twice` and `cut-in-list` must FAIL (the half answer completes), and `length` and `content-filter` must FAIL on their marker; `stop` stays green. Checks with no red state today, each shown able to fail by a probe the implementer reverts: always stamping `finishReason` reddens `stop`; passing the field into history reddens `length:next`; a retry with no `step_reset` reddens `cut-once:live`. Before the change, on `main`, `cut-once`, `cut-twice`, `cut-in-list`, `length` and `content-filter` fail too |

## What changes

![What a turn does on each finish reason a provider gives. Today each completes the turn and none is shown. After: interrupted is retried once, then fails the turn naming the cut-off; length and content-filter complete with finishReason on the reply; stop, tool-calls and other are unchanged](figures/what-changes.svg)

The AI SDK adapter reads the finish reason of each streamed call it settles. An `interrupted` finish is a provider failure: the adapter ends the call with a `ModelStreamError` whose cause is retryable, so it takes FIX-3375's path for a provider error mid-answer. `streamStep` clears the half answer (`step_reset`) and tries once more while nothing ran inside the call; a fallback list moves on or retries as its rules say; otherwise the turn fails with a `provider_unavailable_error` that names the cut-off. `classifyProviderError` reads through a `ModelStreamError` to its cause, so a provider error mid-answer (FIX-3375's) gets that same code and `retryable` too, where today it is `execution_error`. A `length` or `content-filter` finish completes as today, and the generator stamps it on the reply's `message` item as `finishReason`.

**What an author writes: nothing.** What an app can read is new:

```diff
  const reply = items.find((i) => i.type === "message" && i.role === "assistant");
+ if (reply?.finishReason === "length") showNote("The reply hit its length limit.");
```

**Docs:** update the generators reference (`apps/docs/docs/reference/generators.md`): *A model call that fails partway* gains the cut-off answer (retried once, then the turn fails with `provider_unavailable_error`); the `maxTokens` option row says a reply that reaches it completes with `finishReason: "length"` on its message. Update the items reference (`apps/docs/docs/reference/items.md`, the `message` item's fields): `finishReason`, its two values, absent on a normal reply, never sent to a model. Update the errors reference (`apps/docs/docs/reference/errors.md`): *A provider error reported while a reply streams* now classifies by its cause (`provider_unavailable_error`, `rate_limit_error` or `timeout_error`, retryable), and a cut-off is listed beside it. No new page. Contributor docs: `docs/architecture/items.md`'s message row, in the same PR.

## How a step's finish reason is read

```mermaid
flowchart LR
  P["provider stream ends"] --> F{"finish reason"}
  F -->|"interrupted"| E["adapter · ModelStreamError · retryable cause"]
  E -->|"nothing ran inside · first time"| R["step_reset · same call again"]
  E -->|"in a fallback list"| L["the list's rules · same model or next"]
  E -->|"retried already, or ran inside"| X["turn fails · provider_unavailable_error · names the cut-off"]
  F -->|"length · content-filter"| M["completes · message.finishReason"]
  F -->|"stop · tool-calls · other"| N["as today"]
```

The adapter owns the retry, so the rule sits where the adapter settles a call's finish, beside FIX-3375's error-part check. The generator stamps the reply because it emits the `message` item.

## What stays as it is

- `stop`, `tool-calls` and `other` finishes. A provider package that reports a dropped stream as `other` (`@ai-sdk/openai` 4.0.84, the goals' pin) still completes with the half answer (Leaves).
- A `length` finish on a generator with an `outputSchema`: the cut JSON fails to parse, and repair runs as today.
- What happens to a failed turn's half answer: FIX-3375's rule (kept on the failed turn, as for an error part).
- The model's history: built from the message's content; the new field is never sent.
- The request's status vocabulary: a turn that fails here is `failed`. `interrupted` stays the status of a request a server restart lost (FIX-2377).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Ways a model call is judged failed: an error part after output (FIX-3375's `midAnswerErrors`), a thrown error, a stall (FIX-861's `modelStallOf`), a structured-output parse failure. Searched `finishReason`, `interrupted`, `incomplete`, `truncat`, `stopReason` across `packages/` | **Extends one.** An `interrupted` finish joins the error-part path; no new retry, no new error class. Today the adapter reads only `error` (with an error part, `createAiSdkModelResolver.ts:1311`); `generator.ts` records the reason on its internal `steps` and checks only `tool-calls` (`isTerminalStep`); contracts, engine, client, react, fsdev and the DevTool never read it |
| FIX-3375's mid-answer retry (`streamStepWithRetry`, `step_reset`, the no-restart rules) and FIX-3379's list retries (spec merged as #6910) | **Reuses.** A cut-off is one more retryable mid-answer failure. Whichever of this and FIX-3379 lands second rebases the adapter |
| `isRetryableError` (one rule for every retry layer) | **Reuses.** The cut-off's cause is marked retryable, so the existing rule says yes without a new branch |
| `classifyProviderError` (engine), which reads core markers off the cause chain (`modelStallOf`) but the AI SDK marker on the top-level error only, while `isRetryableError` reads through `ModelStreamError` to its cause | **Extends, to one rule.** The classifier reads through `ModelStreamError` to its cause, and through a list's `AggregateError` to its attempts as `modelStallOf` does; the cut-off's marker sits beside that. Both mid-answer failures then end with the same code and `retryable`. It changes the code of an existing failure (FIX-3375's, documented in `reference/errors.md`), so the build PR carries a changeset |
| Ways to say a reply is short: item status `incomplete` (a turn stopped first or failed; conversation lines draw it so), a `status` item (`ctx.emit.status`, the token-budget warning), request status `incomplete` (a token budget's `stop`) | **Considered, not used** (D2): each says the turn or the item did not finish, where a `length` reply did finish |
| Prior designs: FIX-3375 (`specs/issues/FIX-3375/DECISIONS.md` → D1 retry a mid-answer error once, D3 a list clears and moves on, and its rule that the legacy `stream` path fails mid-answer) | **Kept, and extended to one more failure.** On the legacy `stream` path a cut-off fails, as an error part does there |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The adapter's check for an `interrupted` finish | A new error class; a retry loop of its own | Composed: it raises the `ModelStreamError` the error-part path already raises, with a retryable cause |
| `MessageItem.finishReason?: "length" \| "content-filter"` | `MessageItem.metadata` · item status `incomplete` · a `status` item · request status `incomplete` · the trace row | See D2: a field on the reply is the one an app reads where it draws the reply, and it says the reply finished on purpose |

| The debt | |
|---|---|
| **Removes** | A silent half answer passed off as the reply, on providers that report `interrupted` |
| **Adds** | One optional public field on `message`: permanent by design |
| **Leaves** | A connection reset mid-answer is a thrown read error, not `interrupted`: it still fails the turn with no retry (FIX-3375 kept it so, `SPEC.md` → people table). To the person the two cut-offs look alike; retrying a reset too is FIX-3375's named later call. A provider package that reports a drop as `other` keeps passing it off (upgrading the package fixes it; FSD can't tell `other` from a normal oddity). A custom `GeneratorModel` that returns `interrupted` itself is not read: the rule is the AI SDK adapter's. `generate` and `generateStep` are not checked: no provider reports `interrupted` there today, and a check there would have no retry and no test that can fail; add it with its retry rule when a provider does. No built-in renderer draws `finishReason` yet |

**Net: flat.** One optional field in; one silent failure out; no new mechanism.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a cut-off is retried or fails by name, and a limit-stopped reply says so. If wrong: we wanted only the cut-off handled; the field is then unused, not harmful.

**[The debt](#whats-already-here-and-the-debt), net flat:** one optional field in, no new mechanism. If wrong: an app needs `other` marked too, which is additive.

1. **[D1](DECISIONS.md#d1) · An interrupted answer is a provider failure: retried like an error mid-answer, else the turn fails naming it.** If wrong: a turn that used to complete with a half answer now fails after one retry, on a provider that cuts streams often.
2. **[D2](DECISIONS.md#d2) · A reply stopped at the limit or by the content filter completes, and its `message` item says `finishReason`.** If wrong: apps wanted the turn's status to say it, and read the item instead.

**Open: none.** Both are the coordinator's picks, not yet Jake's approval: merging this spec is that approval, and either can be turned down here. D1 is the one to weigh. The reasoning: [DECISIONS.md](DECISIONS.md).

*Size: one finish-reason check on the adapter's stream path beside the error-part check, one field stamped by the generator, and `classifyProviderError` reading through `ModelStreamError` with one more marker. Improvement, core, contracts and engine. Related to FIX-3375 (merged) and FIX-3379 (spec merged), which touch the same retry path.*
