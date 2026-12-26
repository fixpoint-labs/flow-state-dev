# FIX-3426 · When a model provider fails, a teammate falls back to the next configured model or route

**Spec** · [Decisions](DECISIONS.md) · [How it works today](assets/how-it-works-today.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **talks to a teammate whose gateway key is over budget (402)** | Every turn fails: *"Researcher couldn't finish: Model provider error (402): API key budget exceeded"*. Nothing tries another model, even with a working Anthropic or OpenRouter key on the machine | The turn runs on the team's next fallback model and completes. One line on the turn says what happened ([D1](DECISIONS.md#d1), [D2](DECISIONS.md#d2), [D3](DECISIONS.md#d3)) |
| **hits a connect timeout, a 429 or a provider 5xx** | Same model retried by the SDK, then the turn fails. A single model string is not a group, so nothing moves on | Same retries as today, then the next fallback model |
| **sends a request the provider rejects as malformed (400), or that is refused on content** | The turn fails at once | The same. A second provider would not fix it, so it does not move on ([D2](DECISIONS.md#d2)) |
| **switched one teammate's model by hand to get unblocked** | Works for that teammate only. The other teammates stay on the dead route. The person can't tell which key a teammate is actually using: Chief of Staff still runs on OpenRouter because of its own stored model | Fallback is one team-wide list, so a per-teammate model still has the same safety net behind it. Every turn records the model **and route** that answered |
| **is on a turn where every model fails** | The error names the first failure only | The error lists each model tried, the route it went through (direct key, Vercel AI Gateway, OpenRouter), and why it failed |

## The goal, and how we'll know it's met

**When the provider or route behind a teammate fails for a reason another provider could fix, the turn completes on the team's next configured model. The person is told which model answered and why the first one didn't. Errors another provider wouldn't fix still fail at once.**

| Is it the right goal? | |
|---|---|
| **The real need** | The owner, 2026-12-24: *"Are you still trying to run under the openrouter key? I switched your model to Anthropic. We likely need to build in a better system for this, so that we have fallbacks if one provider doesn't work."* The same day: `teammates.researcher` failed on a 402 from the Vercel AI Gateway, and an earlier run on a connect timeout to `ai-gateway.vercel.sh` |
| **Smaller, and rejected** | "Put a list in the team's `intent/chat`." FIX-3418 declares `intent/chat` as the team's model, but a teammate with its own model (Chief of Staff has one) bypasses the intent. A 402 or 401 in a streamed turn also throws instead of moving on (`fallbackModel.ts:297`), so the list would not help with the failure we actually saw |
| **Bigger, and not this issue's** | Remembering a dead route across turns (a cooldown, so each turn doesn't pay one failed call first). Fallback for coding harnesses (Claude Code, Codex, Cursor), which call their own providers. Spend-aware routing before the budget runs out |
| **Not done if** | The check runs against a mock `GeneratorModel` instead of the real AI SDK adapter · a 400 or a content refusal moves on · a teammate with its own model gets no fallback · the turn completes but nothing on it says a fallback happened · the "all failed" error doesn't name each route · a fallback mid-answer shows two answers (FIX-3375's rule must still hold) |

```mermaid
flowchart LR
  S1["stand-in server A · answers 402, gateway error body"] --> R["a real teammate turn · teammates start, real resolver"]
  S2["stand-in server B · answers with a nonce"] --> R
  R --> O["turn end · stored message · model identity on the turn · server A and B logs"]
  O -->|"completes on B · identity names A and 402 · one line shown"| P["PASS"]
  C["control · 402 not in the move-on rule"] -.-> R
  O -.->|"under the control"| X["must FAIL · turn errors on A"]
```

The check reads the turn through the public client and the stand-in servers' own logs, never the resolver's internals.

| How we verify | |
|---|---|
| **Goal check** | `goals/model-failures/a-teammate-falls-back-when-its-provider-fails/`, run by the implementer at completion. Verdict in the implementation PR |
| **Signal** | `budget`: A answers every call with HTTP 402 and the Vercel gateway's error body. The turn completes with B's nonce. The turn's model identity names B as `actual` and A with reason `402` in `fellBackFrom`. The conversation shows the one-line notice. A's log shows one call, with no same-model retry.<br>`own-model`: the same, for a teammate whose stored `model` is A. It still lands on B.<br>`timeout`: A accepts and never answers. Completes on B after the configured timeout.<br>`bad-request`: A answers 400 `invalid_request_error`. The turn fails at once, and B's log shows zero calls.<br>`all-fail`: both 402. The turn fails, and its error names both models, each route, and `402` |
| **Input** | `pnpm tsx goals/model-failures/a-teammate-falls-back-when-its-provider-fails/run.mts`. Two local servers on free ports, registered as two named routes, with the team's fallback list set to `[B]`. The nonce is new each run |
| **Anti-game** | The errors are sent the way the provider sends them, as HTTP status and body, not thrown in FSD code |
| **Control that must fail** | `GOAL_CONTROL=no-budget-move-on` removes 402 from the move-on rule. `budget` and `own-model` must FAIL |

## What changes

```mermaid
flowchart LR
  W["teammate's model · its own, or the team's"] --> RS["resolver · model + team fallback tail"]
  RS --> G["group · [model, ...fallback]"]
  G -->|"move-on error (402 · 401/403 · 404 model · 408/429/5xx · timeout)"| N["next model"]
  G -->|"stop error (400 · refusal · abort)"| F["turn fails at once"]
  N --> I["model identity · actual + fellBackFrom (model, route, reason)"]
  I --> U["Teammates · one line on the turn"]
```

The resolver gains one app-wide fallback tail, appended to whatever a block asks for: a model string, a named route or an intent. A failure that another provider could fix moves on to the next entry. The turn records what it skipped and why, and Teammates shows that as one line. Teammates exposes the tail as one setting.

```diff
  // .flow-state/settings.json
  {
    "teammates": {
      "model": "anthropic/claude-sonnet-5.6",
+     // tried in order when a teammate's own model, or the team's, fails for an outage-class reason
+     "fallbackModels": ["openrouter:anthropic/claude-sonnet-5.6", "openai/gpt-6.1-sol"]
    }
  }

  // any app: fsdev.config.ts
  createFlowState({
    models: {
      default: "openai/gpt-6-luna",
+     fallback: ["vercel:anthropic/claude-sonnet-5.5"],
    },
  });
```

**Docs:** update the models concept page (`apps/docs/docs/concepts/models.md` → *When a model fails*: the fallback tail, and which errors move on) and the models reference (`apps/docs/docs/reference/models.md` → *Fallback and retry*: the `fallback` option row, the move-on table, `fellBackFrom`). Update the Teammates README's Settings section for `fallbackModels`. No new page. Contributor docs in the same PR: `docs/architecture/` model resolution, if it names the retryable rule.

## What stays as it is

- Same-model retries: the SDK's `maxRetries` before output, FIX-3375's one mid-answer retry, and `maxAttemptsPerModel` on generate. `isRetryableError` keeps meaning *"worth trying the same model again"*.
- Mid-answer moves are unchanged. After output has started, the list moves on only for a retryable error, on the step path, with `step_reset` (FIX-3375).
- A named route (`openrouter:...`) still never re-resolves to another route by itself. It falls back only to the tail the app configured.
- Resolve-time direct-then-gateway choice (FIX-609).
- Coding harnesses are not covered.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Ways to try another model: `createFallbackModel` (`packages/core/src/models/fallbackModel.ts`) via intent lists and a generator's `model: [...]`. Searched `fallback`, `retry`, `maxAttempts`, `isRetryable`, `preferProvider` across `packages/` | **Extends.** The tail is appended to the group the resolver already builds. No second fallback loop |
| `isRetryableError` (`fallbackModel.ts:50`), which decides both "retry this model" and "move on" | **Splits.** A new `shouldMoveOn(error)` covers the move-on decision, and `isRetryableError` stays for same-model retries. Today the two paths disagree: generate moves on for every error, including a 400 (`:206`), while stream throws on every non-retryable one, including a 402 (`:297`) |
| `ModelIdentity { actual, requested, gateway }` (`packages/contracts/src/types/model-identity.ts`) on items | **Extends** with `fellBackFrom`. FIX-3373 (*a fallback list that moved on doesn't record why*) is folded in |
| `describeModelRoute` (`providerDetection.ts`, FIX-2865) | **Reuses** to name the route in `fellBackFrom` and in the all-failed error |
| `onResolved` on `createFallbackModel` (wired by no caller) | **Reuses** as the seam that records the winner |
| Engine `classifyProviderError` (`packages/engine/src/errors/classify-provider-error.ts`) | **Leaves alone.** It classifies after the fact for display. The move-on rule lives in core, beside the loop |
| FIX-3418 / PR #6902: the team's model as `intent/chat`, models by type of work, and the runtime building its resolver from the declared models | **Depends on it.** Without it, Teammates' resolver is `createModelResolver({})` (`server/app.ts:115`), and no `models` option reaches it |
| FIX-3379 (streaming list honours `maxAttemptsPerModel`) | **Independent.** It concerns same-model attempts. Whichever lands second rebases on `fallbackModel.ts` |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `models.fallback` / `createModelResolver({ fallback })` | Intent lists · a generator's `model: [...]` | Both are per call site. A teammate's own model string (any per-worker setting) is outside the intent. Composed: the same group, with a longer list |
| `shouldMoveOn(error)` | `isRetryableError` | Same-model retry and move-on answer different questions: a 402 should not be retried, but should move on. Composed: reads the same fields (`isRetryable`, `statusCode`, cause chain) |
| `ModelIdentity.fellBackFrom` | `requested` | `requested` says what was asked, not what failed or why |
| Teammates `fallbackModels` setting + a one-line turn notice | Settings' `models` picker list | That list is what the picker offers, not an order to try. Composed: feeds `models.fallback` |

| The debt | |
|---|---|
| **Removes** | The generate/stream disagreement on which errors move on. FIX-3373 |
| **Adds** | One resolver option, one predicate, and one optional identity field, each permanent by design |
| **Leaves** | No memory of a dead route across turns, so each turn pays one fast failed call first (a follow-up if it shows up in practice). Generator `model: [...]` arrays keep their hard-coded retry policy (`generator.ts:702`). A checkout routes `anthropic/*` through a gateway even with `ANTHROPIC_API_KEY` set, because core can't resolve `@ai-sdk/anthropic` (filed as FIX-3427, see [How it works today](assets/how-it-works-today.md)) |

**Net: about even.** Three small public additions, one inconsistency and one open issue removed.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** an outage-class provider failure moves a teammate's turn to the team's next model, and the person is told. If wrong: the owner wanted per-teammate fallback lists (additive: a worker setting that overrides the tail).

**[The debt](#whats-already-here-and-the-debt), about even.** If wrong: the tail turns out to need per-intent overrides, an additive map.

1. **[D1](DECISIONS.md#d1) · One app-wide fallback tail on the resolver, exposed in Teammates as one team setting.** If wrong: a teammate that must never leave its provider (data residency) falls back anyway, until a per-worker opt-out exists.
2. **[D2](DECISIONS.md#d2) · Budget (402), auth (401/403), unknown model (404), rate limit, timeout and 5xx move on. Bad request, refusal and abort don't.** If wrong: a misconfigured key quietly runs on the fallback for weeks. D3's line is what keeps that visible.
3. **[D3](DECISIONS.md#d3) · A fallback is recorded on the turn and shown as one line, not a toast or a block on the turn.** If wrong: the person misses a line and keeps paying for the fallback model.

**Open: none.** D2 is the one to weigh, because auth moving on is the judgment call. Reasoning and what lost: [DECISIONS.md](DECISIONS.md).

*Size: core (resolver option, predicate, fallback loop, identity field), contracts (one field), Teammates (one setting, one line renderer), one goal. Feature. Blocked by FIX-3418 (PR #6902).*
