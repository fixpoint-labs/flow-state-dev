# FIX-3426 · Decisions

[Spec](SPEC.md) · **Decisions** · [How it works today](assets/how-it-works-today.md)

What was considered, what was chosen, why, and what each choice locks in. Three decisions are the sign-off surface.

## The tree

```mermaid
flowchart TD
  I["FIX-3426 · a provider fails, the teammate stops"] --> D1["D1 · one app-wide fallback tail on the resolver"]
  D1 -.->|"rejected · a teammate with its own model gets no fallback"| X1["a list in intent/chat only"]
  D1 -.->|"rejected · every worker hand-edited, drifts"| X1b["a fallback list per teammate"]
  I --> D2["D2 · move on for outage-class errors, incl. 402 and 401/403"]
  D2 -.->|"rejected · the 402 we saw still fails the turn"| X2["move on only for isRetryableError"]
  I --> D3["D3 · record on the turn, show one line"]
  D3 -.->|"rejected · a quiet fallback hides a dead key for weeks"| X3["trace only"]
  I --> F["folded in · FIX-3373"]
  I --> S["split out · FIX-3427 (checkout routes anthropic/* via a gateway)"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · One app-wide fallback tail on the resolver, exposed in Teammates as one team setting

| | |
|---|---|
| **Instead of** | (a) Putting the list in Teammates' `intent/chat` (FIX-3418 declares it as the team's model). (b) A fallback list on each teammate. (c) Teammates wrapping each worker's model string into `[model, ...fallbacks]` itself |
| **Because** | The failure is about the *route*, not the teammate. When the gateway's budget runs out, every teammate on it is down. (a) misses every teammate with its own model: today that is Chief of Staff and Plugin Builder. (b) makes the person do the same repair on each teammate, which is the hand-switching the owner wants gone. (c) works, but only in Teammates, and every other app on FSD has the same gap. A tail on the resolver applies to any model string any block names, so a per-worker model, an intent and a helper call all get it, with one loop (`createFallbackModel`) and no new one. Tenet 2: the framework absorbs what serves every app |
| **Locks in** | `models.fallback` / `createModelResolver({ fallback })`: an ordered list of model strings appended after whatever a call resolves to, de-duplicated, with unusable entries (no key, no route) dropped as intents drop them today. A call that resolved to a single model now becomes a group whenever the tail is non-empty. The tail is not applied to evaluators with a pinned model, which parse at build time. The implementer confirms that and says so in the PR. Teammates `fallbackModels` (settings, and a `TEAMMATES_FALLBACK_MODELS` launch override, like `TEAMMATES_MODELS`) feeds it. Default: empty, so nothing changes until someone sets it |

**What would change my mind:** a real need for one teammate to never leave its provider (data residency, or a model whose output another can't stand in for). That is an additive per-worker `fallback: false`, not a reason to move the list per teammate.

<a name="d2"></a>
## D2 · Which failures move on

| Error | Moves on? | Same-model retry first? |
|---|---|---|
| 402 payment required / budget exceeded | **Yes** | No |
| 401 / 403 auth, `LoadAPIKeyError` | **Yes** | No |
| 404 model not found (the route doesn't serve it) | **Yes** | No |
| 408 / 429 / 500 / 502 / 503 / 504, connect timeout, `ECONNREFUSED`, `fetch failed` | **Yes** | Yes, as today |
| Provider package failed to load, message prepare failure | Yes, as today | No |
| 400 invalid request, content refusal or safety block | **No**: fails at once | No |
| Context too long | As today (`ContextLengthError` after the group) | No |
| Abort / cancel | **No** | No |

| | |
|---|---|
| **Instead of** | Keeping `isRetryableError` as the move-on rule, which the stream path uses today. Under it, 402 and 401 throw on a chat turn, so the failure we actually saw still fails. Or "everything moves on", which the generate path does today, so a malformed request is sent to every model in turn |
| **Because** | "Retry the same model" and "try another provider" are different questions. A 402 is pointless to retry and exactly what another route fixes. A 400 is what another provider would reject too. One predicate, `shouldMoveOn(error)`, beside `isRetryableError`, used by both the generate and stream paths, removes today's disagreement between them. Auth moves on because a revoked or mistyped key is, from the person's chair, the same outage as an empty budget. D3 keeps it from going unnoticed |
| **Locks in** | The table above, as one exported predicate in core. Before output only, for the new rows: after output has started, the list still moves on only for a retryable error, on the step path, with `step_reset` (FIX-3375, unchanged). A provider that reports budget exhaustion as a 429 is treated as a rate limit: retried, then moved on. Same end state |

**What would change my mind:** evidence that auth failures are mostly misconfiguration the person would rather see fail loudly than run on a fallback. Then 401/403 drop out of the move-on rows, and the fallback works for budget and outages only.

<a name="d3"></a>
## D3 · A fallback is recorded on the turn and shown as one line

| | |
|---|---|
| **Instead of** | (a) The trace only. (b) A toast. (c) A banner on the teammate until the route recovers |
| **Because** | The owner had to *ask* which key a teammate was on. A fallback is information the person acts on: top up the budget, fix a key, or accept the fallback model. It belongs with the turn it changed. A trace-only record is invisible in Teammates. A toast is gone before anyone reads the conversation. A banner needs route health state across turns, which this spec does not add |
| **Locks in** | `ModelIdentity.fellBackFrom?: { model: string; route: string; reason: string }[]` (contracts), filled from `createFallbackModel`'s errors and `onResolved`, with the route named by `describeModelRoute` (*direct*, *Vercel AI Gateway*, *OpenRouter*, or a named route). The reason is a status and short phrase (`402 budget exceeded`), passed through the existing secret redaction. Teammates renders one muted line under the turn: *"Answered on openai/gpt-6.1-sol. anthropic/claude-sonnet-5.6 via Vercel AI Gateway failed: 402 budget exceeded."* A task's result line carries the same text. The all-failed `AggregateError` message names the route on each line. This folds FIX-3373 (*a fallback list that moved on doesn't record why*) |

**What would change my mind:** a person who wants one alert rather than a line on every turn while the route is down. That is the banner, a follow-up that reads the same field.

## Decided, not asked

- **Convergence point.** Every model call reaches a provider through `createFallbackModel` once the tail is non-empty. The single-model path in `createModelResolver` is the one writer that has to start building a group when a tail exists. Generator `model: [...]` arrays get the tail too, appended after the array.
- **De-duplication** by resolved model id **and** route, so `anthropic/x` direct and `vercel:anthropic/x` stay two entries. That is how "same model, other key" is written.
- **No cooldown.** Each turn tries the first model again. A 402 fails fast, and the cost is one round trip. A cooldown is a follow-up if it shows up in practice.
- **Teammates rebases on FIX-3418** (PR #6902). That PR is what lets `models` reach the runtime at all.
- **Harnesses** (Claude Code, Codex, Cursor) are out: they hold their own provider connections.

## Considered and dropped

- **Gateway-side fallback** (Vercel AI Gateway's `providerOptions.gateway.order`/`models`). It covers only the case where the gateway itself is up and paid for, and the 402 we hit was the gateway's own budget.
- **Making the resolver try direct, then gateway, at call time** for every `provider/model`. It would hide FIX-3427 rather than fix it, and fall back across keys the person never listed.

## Open

None.

## Settled

No POC. Every claim the design rests on was read in the code or checked on the live install. See [How it works today](assets/how-it-works-today.md), V rows.

## How it got here

- **Draft** — Framed from the 402 and timeout outages on 2026-12-24. Chose a resolver-level fallback tail over a Teammates-only list, with a move-on rule split from the same-model retry rule. Builds on `createFallbackModel`, `ModelIdentity` and `describeModelRoute`.
