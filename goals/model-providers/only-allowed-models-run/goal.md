# model-providers › it runs only allowed models

**Issue:** FIX-3430, part 3 (the list of models, and who to try first)
**Outcome:** An app runs the models it allows and no others, whoever asks. A new install has the shipped list without setting it up. A model can start at another provider than the order's first, and falls back to the order.
**Input:** Two hosts. The app of `../a-spent-account-hands-the-call-on`, in this process, with `allow` as the shipped list without one model, and a kit whose own flow names a model, as a plugin's does. And Workstation as it is started, over an empty folder. The provider stand-ins (`../providers.mts`) answer over HTTP and log every call; each answer carries a nonce new each run.

**Signal:**
- **off**: a teammate's model, a helper's, a plugin's, the backup slot and an `openrouter:…` name each ask for a model that is off (in the other spelling than the list's) and for one nobody listed. Each is refused with the model's name, and no provider gets a call for it.
- **first**: a model set to OpenRouter first is answered there, and another model still by Anthropic. On a 402 from OpenRouter, Anthropic answers and OpenRouter was asked once. On a 400 the call stops. With OpenRouter out of the order it gets nothing, and Settings says so on that model.
- **fresh**: a new Workstation install with one key lists the shipped models in a browser, all on, and answers on one of them. Turning one off saves only that; a teammate hired on it answered before, and is then refused with no call.

**Anti-game:** calls are counted at the providers, not in the app. Refused by name with a call made is a failure, and so is no call with nothing said.
**Model:** stand-ins, no key needed
**Run:** from the repository root, after `pnpm --filter @flow-state-dev/workstation exec vite build`: `node --import tsx goals/model-providers/only-allowed-models-run/run.mts` (about a minute; `GOAL_LEGS=off`, `first` or `fresh` for one)
**Controls:** `GOAL_CONTROL=hide-only` keeps the list out of the call and must fail `off:teammate:off:no-call`. `GOAL_CONTROL=first-is-only` drops the rest of the order and must fail `first:moves-on:nonce`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-28 | fb014a076a + this change | stand-ins | PASS | all three legs |
| 2026-12-28 | same | stand-ins | FAIL (expected), CONTROL HELD | `hide-only`: `off:teammate:off:no-call` red; `first-is-only`: `first:moves-on:nonce` red |
