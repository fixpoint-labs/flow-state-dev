# FIX-3436 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Two decisions are
the sign-off surface. Everything else here is context for them.

**Whose pick these are.** Both decisions follow the recommendation made to the coordinator on
2026-12-22 (fail on `interrupted`, keep `length` complete with the reason shown). The
coordinator picked it on 2026-12-28 and asked for this spec. **That is the coordinator's
pick, not Jake's approval.** Jake approves or turns down either one in reviewing this spec:
merging it is the approval.

## The tree

```mermaid
flowchart TD
  I["FIX-3436 · a cut-off reply is never passed off as whole"] --> D1["D1 · interrupted is a provider failure · retried, else the turn fails"]
  D1 -.->|"rejected · the half answer still reads as the reply to the next turn"| X1["complete, and mark the reply incomplete"]
  D1 -.->|"rejected · one dropped packet costs the turn"| X1b["fail at once, no retry"]
  I --> D2["D2 · length and content-filter complete · message.finishReason"]
  D2 -.->|"rejected · the reply did finish; incomplete means failed or stopped"| X2["item or request status incomplete"]
  D2 -.->|"rejected · a second item an app has to pair with the reply"| X2b["a status item"]
  I --> S["scoped out · other · custom models · a renderer · auto-continue"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · An interrupted answer is a provider failure: retried like an error mid-answer, else the turn fails naming it

| | |
|---|---|
| **Instead of** | (a) Completing the turn and marking the reply incomplete, so the person sees the half answer flagged. (b) Failing the turn at once, with no retry |
| **Because** | `interrupted` means the provider broke off: the SDK's own words are *"output may be incomplete"*, and there was no error to report. That is the same event as an error part mid-answer, minus the error, so it gets the same answer FIX-3375 gave that one: one more try where nothing ran inside the call, one answer shown, else the turn fails by name. (a) keeps a half answer in the conversation, where the next turn's model reads it as its own finished reply. (b) turns a stream that closed early, often a proxy or a provider cutting a long response, into a failed turn when a retry would finish it. Philosophy tenet 3: no new mechanism, one more input to the one that exists |
| **Locks in** | A turn on a provider that cuts streams often now fails after one retry where it used to complete. The error is `ProviderUnavailableError` (code `provider_unavailable_error`), its message names the cut-off. In a fallback list it is a retryable failure, so the list's rules apply (FIX-3375 D3; FIX-3379 when it lands). On the legacy `stream` path it fails, with no retry, as an error part does there |

![D1: what a turn does when the provider's stream stops partway. Retry once, then fail naming it, chosen, beside completing with the reply marked incomplete. Decides it: the person and the next turn never take a half answer as the reply. Price: a turn on a flaky provider fails after one retry where it used to complete. Tie: a normal reply is unchanged either way. Flips if: apps would rather keep half answers](figures/d1-a-cut-off-is-a-failure.svg)

It comes down to the next turn: a half answer kept as the reply is one the model builds on.

**What would change my mind:** apps that would rather show a half answer than none (a long
report where most of it is useful). Then (a) is the better default, perhaps behind a setting;
this choice leaves that additive.

<a name="d2"></a>
## D2 · A reply stopped at the limit or by the content filter completes, and its `message` item says `finishReason`

| | |
|---|---|
| **Instead of** | (a) Item status `incomplete` on the reply, or request status `incomplete`. (b) A `status` item emitted after the reply. (c) The reason on the block trace only. (d) A key in `MessageItem.metadata` |
| **Because** | A `length` reply finished: the model wrote up to the limit the author set, and the turn did what it was asked. `incomplete` already means "failed or was stopped first" (conversation lines draw it so, and a token budget's `stop` ends a request `incomplete`), so (a) would tell an app the turn broke. (b) is a second item an app has to pair with the reply it qualifies. (c) reaches the developer in the DevTool and not the app that draws the reply. (d) `metadata` belongs to the package that emits a message and is absent on every generator reply by contract; a framework key there would share a bag the author owns. OpenAI's Responses API chose (a)'s words (`status: "incomplete"` with `incomplete_details.reason`), but FSD's `incomplete` already means failed or stopped. A field on the reply, as `model` already is, is read where the reply is drawn, and it is absent on a normal reply, so nothing changes for apps that ignore it |
| **Locks in** | A public optional field, `MessageItem.finishReason?: "length" \| "content-filter"`, named as the AI SDK and core's `GeneratorModelResult` already name it. Only these two values: `stop` and `tool-calls` are normal, and `other` is the SDK's catch-all for a reason a provider does not map, so it says nothing an app can act on. A new value later is additive. The field is never sent to a model |

![D2: where a reply stopped at the limit says so. A field on the message, chosen, beside item status incomplete. Decides it: an app reads it where it draws the reply, and the turn still reads as completed. Price: one optional public field. Tie: the text is kept either way. Flips if: apps want the turn's status to carry it](figures/d2-the-reply-says-why-it-stopped.svg)

It comes down to the reply having finished: the field says why, without saying it failed.

**What would change my mind:** apps that decide at the turn level (a queue that retries
`incomplete` requests) and would need the reason there. Then the request's ending can carry it
too; the field on the reply stays.

## Decided, not asked

- **The convergence point.** Every streamed call the AI SDK adapter settles passes through one
  finish check, beside FIX-3375's error-part check (`stream`'s settled finish). The producers:
  `stream` and `streamStep`; a fallback list's calls reach the provider through the same
  adapter. `generate` and `generateStep` are not checked: only a stream reports `interrupted`
  today, and the one retry lives in `streamStepWithRetry` (Leaves).
- **Before or after output.** The rule does not wait for output: OpenAI's packages report
  `interrupted` for a stream that closed with nothing in it, too. An interrupted `streamStep` is
  retried once whether or not text had shown; `step_reset` with nothing shown is harmless.
- **The retry gate.** The new error joins `midAnswerErrors` even when no text had shown, since the gate reads it; the wait before the retry is the adapter's 2 s default. A cut-off never says a retry-after.
- **One classification rule for both mid-answer failures.** D1 says a cut-off is the same event as an error part mid-answer, so both end with the same code. `classifyProviderError` reads through `ModelStreamError` to its cause, as `isRetryableError` already does, and through a fallback list's `AggregateError` to its attempts, as `modelStallOf` does. FIX-3375's mid-answer error then classifies by its cause (a 529 is `provider_unavailable_error`, `retryable: true`) where today it is `execution_error`, `retryable: false`. Only error parts that carry a status or a timeout message change. That changes an existing failure's code, so the build PR carries a changeset and the docs line names `reference/errors.md`.
- **Retryable by its cause.** The `ModelStreamError` carries a cause marked retryable, so
  `isRetryableError` says yes with no new branch, and FIX-3379's module move carries it.
- **Classification.** `classifyProviderError` reads the cut-off's core marker beside the
  read-through above, as it reads `modelStallOf`, and returns `ProviderUnavailableError`. Its message is fixed text the
  goal check pins: *The provider stopped the answer before it finished (finish reason:
  interrupted).*
- **Usage.** The cut-off attempt's usage is counted, as FIX-3375 counts a failed attempt's.
- **The stamp.** The generator stamps `finishReason` on the reply it emits from the last step's
  finish, on the streamed and the unstreamed loop. A reply with no text (tool calls only) emits
  no message, so nothing is stamped.
- **Glossary.** `finishReason` is the AI SDK's field name, not a framework term; no glossary
  entry is coined or retired.

## Considered and dropped

- **Leave `interrupted` to the SDK.** The SDK stops its own loop on it and reports it; it does
  not fail or retry. Its `streamRetries` covers only an error part (FIX-3375 found), so it does
  not see a cut-off at all.
- **Treat `other` as a cut-off.** That would catch a drop on older provider packages, but `other` is
  the catch-all for any reason a provider does not map, so it would fail turns that finished. Left, and
  named in the spec's Leaves.
- **A setting to choose fail or complete.** No one has asked; D1 leaves it additive.

## Open / Settled

**Open:** none.

**Settled** — *What a cut-off looks like today* (POC `poc/finish-reasons/probe.mts`, a local
server, `ai` 7.1.16, `@ai-sdk/openai` 4.0.142 chat and `@ai-sdk/anthropic` 4.0.126). A stream
that sends half a sentence and closes with no finish:

| Through | finish reason | text | error part | FSD |
|---|---|---|---|---|
| `streamText`, OpenAI chat | `interrupted` | the half | no | |
| `streamText`, Anthropic | `interrupted` | the half | no | |
| FSD `streamStep` (`wrapAiSdkModel`), both | `interrupted` on `finish` | the half | no | no throw: completes |
| the same stream ending with `length` / `max_tokens` | `length` | the half | no | completes, nothing marks it |

`@ai-sdk/openai` 4.0.84 starts every stream's finish reason at `other` (read in its
`dist/index.js`), so a drop there reads as `other`; 4.0.142 starts it at `interrupted`. The
premise held: FSD passes a cut-off answer off as the reply today.

## Analysis

2026-12-29 · watermark: `main` at 04d761b0e (FIX-3379 spec merged) · **Right approach, with
changes.** Reuse: the cut-off check extends FIX-3375's settled-finish check; the classifier
marker extends the `modelStallOf` pattern; `finishReason` is new, with `model` as the precedent
for a field the generator stamps. Other shapes: none needed (no new kind or scope). Necessity:
right size; `content-filter` is the same line as `length`. Findings, all folded or recorded:
a connection reset is a thrown error, not `interrupted`, so the people table and D1 no longer
claim it (named in Leaves); the error code is `provider_unavailable_error`; the adapter already
reads `error`; `metadata` and OpenAI's `incomplete` vocabulary added to D2; the retry gate and
the classifier parity recorded under Decided, not asked.

Goal validation (blind to the approach) widened the check: readings defined, the server's event
order stated, a precondition leg, `multi-step`, `content-filter` and `cut-in-list` readings, the
failed turn's half checked in next, and the control moved to a finish-reason rewrite in AI SDK
middleware, with probes for the checks that have no red state.

## Notes from review

- **One failed-attempt helper (second look, for the implementer).** The adapter's settled-finish
  path builds a failed attempt twice today (the settle rejection, and the `error` finish): wrap
  as `ModelStreamError`, record usage, add to the retry set, `markNoRestart` if something ran
  inside. The cut-off would be a third copy, and a missed `markNoRestart` can run a provider tool
  twice. Fold the three into one local helper. Rename `midAnswerErrors` to say what it now holds
  (a failure the SDK has not already retried, e.g. `stepRetryable`) and fix its doc comment.
- **Not done if, by decision (Cursor).** Kept as one list: D1 and D2 ship in one build PR.

## How it got here

- **Draft** — framed as "FSD reads no finish reason", from the AI SDK 7.1 review; the cut-off
  joins FIX-3375's mid-answer failure path, and a limit-stopped reply is marked on its message
  item; both are the coordinator's picks of the earlier recommendation, not Jake's approval.
- **Second look** — one classification rule for both mid-answer failures (the classifier reads
  through `ModelStreamError`), in place of a marker for the cut-off only; the finish check is on
  the stream path only.
