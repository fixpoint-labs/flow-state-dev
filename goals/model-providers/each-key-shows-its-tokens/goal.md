# model-providers › it counts tokens for each key

**Issue:** FIX-3430, part 4 (tokens per provider and key)
**Outcome:** Settings says beside each key how many tokens you used of it, and the number is the provider's own. A replaced key starts its own count.
**Input:** Workstation as it is started, over an empty folder. The provider stand-ins (`../providers.mts`) answer over HTTP and log every call with its key and the tokens they reported, different in each answer. Two Anthropic keys, one after the other, an OpenRouter key and Claude Code's own; their last four characters are new each run.

**Signal** (`usage`): one reply on the first Anthropic key, one that OpenRouter gives because Anthropic is out of budget, one coding run, then a restart with the second Anthropic key and one more reply.
- The usage view's tokens per provider and key are above zero and equal the providers' logs, with the two Anthropic keys counted apart.
- Settings, in a browser, says the same number beside each key, and the first key's on a line of its own. No whole key is on the page.

**Anti-game:** the expected numbers are summed from what the stand-ins logged, never from the app. Every call they answered is in them, the ones no reply shows included.
**Model:** stand-ins, no key needed
**Run:** from the repository root, after `pnpm --filter @flow-state-dev/workstation exec vite build`: `node --import tsx goals/model-providers/each-key-shows-its-tokens/run.mts` (under a minute)
**Control:** `GOAL_CONTROL=usage-by-model` counts by provider and model, whichever key paid, and must fail `usage:counted-apart`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-29 | b1e2174802 + this change | stand-ins | PASS | four keys, each equal to its provider's log |
| 2026-12-29 | same | stand-ins | FAIL (expected), CONTROL HELD | `usage-by-model`: one Anthropic key counted, `usage:counted-apart` red |
