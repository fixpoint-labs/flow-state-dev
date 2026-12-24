# FIX-3426 · How model choice, routing and fallback work today

[Spec](../SPEC.md) · [Decisions](../DECISIONS.md) · **How it works today**

The research behind the spec, as of `main` at `09ee0956c9` (2026-12-24). **V** = verified: the code was read, or the live install was checked. **A** = assumed. No key values were read or printed. Only variable names are given.

## 1. How a teammate's model and provider are chosen

| | | |
|---|---|---|
| Team model | `.flow-state/settings.json` → `teammates.model`. A `TEAMMATES_MODEL` launch variable overrides it, and the default is `openai/gpt-6-luna`. `packages/teammates/server/kit.ts:15,39-50,92-112`. `TEAMMATES_*` is read from the launch environment only, never from `.flow-state/.env` (`server/app.ts:7-9,63-64`) | V |
| Per-teammate model | The worker's `model` setting defaults to the team model (`packages/teammates/host.mts:141`; `packages/workforce/src/agent-worker-flow.ts:135,505`). Each turn reads `turnConfig(ctx).model` (`agent-worker-flow.ts:1251`) from the stored worker row, otherwise from its `WORKER.md` (`packages/workforce/src/workers/installation.ts:866-933`) | V |
| Helper models | Helper calls run on `openai/gpt-6-luna`, and the reviewers' check on `typesafe-ai/jev`, each only if this machine's keys reach it, otherwise on the team model (`server/app.ts:112-114,121`) | V |
| Resolver | `server/app.ts:115` passes `modelResolver: opened.models()`, which is `createModelResolver({})` (`packages/app/src/host/cli/folder.ts:168`). That replaces the `models: { default, intents }` that `host.mts:187` declares (`packages/engine/src/flowstate/createFlowState.ts:1071-1073`). PR #6902 (FIX-3418) removes this override | V |
| Routes and keys | `anthropic` → `ANTHROPIC_API_KEY`, `openai` → `OPENAI_API_KEY`, `google` → `GOOGLE_GENERATIVE_AI_API_KEY`. Gateways: `vercel` → `AI_GATEWAY_API_KEY` (`@ai-sdk/gateway`, at `ai-gateway.vercel.sh`), `openrouter` → `OPENROUTER_API_KEY`. `packages/core/src/models/providerDetection.ts:9-19`; `createModelResolver.ts:126-138` | V (gateway host: A, the package default) |
| `provider/model` | Runs direct only if the key is set **and** the provider package resolves from core's own directory or `process.cwd()` (`createModelResolver.ts:148-186`). Otherwise it falls through to a gateway, Vercel before OpenRouter (`:1094-1124`). This is decided once, at resolve time, so one string has one route | V |
| `name:model` | Pinned to that route, never falls through (`createModelResolver.ts:683-686`) | V |

**Why the researcher hit the Vercel gateway (V, checked 2026-12-24):** `@ai-sdk/anthropic` does not resolve from `packages/core` or from the repository root, only from `packages/teammates`. So `anthropic/claude-sonnet-5.6` cannot go direct in a checkout and falls to the gateway, even with `ANTHROPIC_API_KEY` in `.flow-state/.env`. The dotted id (`5.6`) is also the gateway's spelling; Anthropic's direct API writes `5-6` (FIX-1152). Filed as **FIX-3427**. That `AI_GATEWAY_API_KEY` was in the launch shell is inferred from the 402 coming from the Vercel gateway (it is not in `.flow-state/.env`) (A).

## 2. Where a per-teammate change is saved, and who it affects

| | | |
|---|---|---|
| Saved where | The Edit dialog sends only changed fields as `settingsPatch` to `workforce.edit` (`packages/teammates/src/components/TeammateForms.tsx:14-16,302-311`). The handler merges and writes resource `workforce/workers/<id>`, user scope, `replace: true` (`packages/workforce/src/workers/hire-blocks.ts:304-361`). The first edit of a built-in teammate makes a copy under the same id; `model` is not locked (`copy-settings.ts:29-33`) | V |
| Affects others? | No. Each edit writes only that worker's row. A teammate with no `model` of its own follows the team model, so changing the team model moves all of those | V |
| From chat | A teammate cannot change its own or another's model. Its roster tools are `hire` and `fire` only (`packages/workforce/src/workers/roster-tools.ts:119,132`) | V |

## 3. What Chief of Staff, researcher and writer run on

| Teammate | Source | Model | Route | |
|---|---|---|---|---|
| Chief of Staff | Stored row `workforce/workers/teammates.chief-of-staff` (version 7) | `openrouter:anthropic/claude-sonnet-5.6` | OpenRouter, pinned | V |
| Researcher | No stored row; `WORKER.md` sets no model | team: `anthropic/claude-sonnet-5.6` | Vercel gateway in a checkout (above) | V (route: V for resolution, A for the launch key) |
| Writer | No stored row; `WORKER.md` sets no model | team: `anthropic/claude-sonnet-5.6` | same as researcher | V |
| Plugin Builder | Stored row | `openrouter:anthropic/claude-sonnet-5.5` | OpenRouter, pinned | V |

The team model comes from the live `.flow-state/settings.json`. `.flow-state/.env` names `TEAMMATES_MODEL=openrouter:anthropic/claude-haiku-5.5`, but `TEAMMATES_*` is not read from `.env`, so it has no effect (V). **The answer to "still on the OpenRouter key?":** Chief of Staff is, through its own stored model. Researcher and writer are not, but they are on the Vercel gateway, not the Anthropic key.

## 4. What retry or fallback exists today

| | | |
|---|---|---|
| Fallback groups | `createFallbackModel` (`packages/core/src/models/fallbackModel.ts:343`), built from an intent list (`createModelResolver.ts:1153-1210`, configured `retryPolicy`) or a generator `model: [...]` (`packages/core/src/blocks/generator.ts:685-705`, hard-coded policy at `:702`). A single string is not a group | V |
| Generate path | Retries a retryable error up to `maxAttemptsPerModel`, then moves on. **Any** non-retryable error also moves on, including a 400 (`fallbackModel.ts:206`) | V |
| Stream path | Each model is tried once. A non-retryable error **throws**, with no move-on (`:297`), so a 402 or 401 never falls back on a chat turn. A move after output has started happens only on `streamStep`, with `step_reset` (FIX-3375) | V |
| Retryable rule | `isRetryableError` (`:50-92`): the SDK's `isRetryable`, then status 429/500/502/503, then `fetch failed`/`ECONNREFUSED`/`ETIMEDOUT`. The Vercel gateway sets `isRetryable` only for 408, 409, 429 and ≥500, so its 402 is `false` (`@ai-sdk/gateway` 4.0.177, `GatewayError`) | V |
| Same-model retries | The SDK's `maxRetries` before output (default 2: A). One mid-answer retry (`createAiSdkModelResolver.ts:1223-1260`). The block `retry` policy (`packages/core/src/types/block.ts:1098`) | V |
| Telling the user | No item or event says a list moved on. `onResolved` is wired by no caller. `ModelIdentity { actual, requested, gateway }` (`packages/contracts/src/types/model-identity.ts:17-34`) is stamped on items. A failed turn shows *"<Name> couldn't finish this turn"*, and a failed task *"<Name> couldn't finish: <title>"* (`packages/teammates/src/components/lines.tsx:406-423`) | V |
| Harnesses | No model or provider fallback in claude-code, codex or cursor | V |
| Workforce / Teammates | No production `model: [...]` arrays. Teammates' `models` setting is the picker list (`server/config-schema.ts:43`) | V |
