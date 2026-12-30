# model-providers › it a spent account hands the call on

**Issue:** FIX-3430, part 1 (order and backup models)
**Outcome:** When the account paying for a model runs out of budget, the turn goes on: the same model is asked of the next account in the app's order, then a backup model answers. The answer records who was passed over and why. A request a provider refused is not sent to anyone else.
**Input:** Stand-ins for Anthropic, OpenAI, OpenRouter and Vercel's gateway (`../providers.mts`) on one free loopback port, each answering in its own format over HTTP. The app (`app/host.mts`) uses the real provider packages at their real addresses; the run rewrites the host of each outgoing call. A turn is a helper call (not streamed), then a streamed answer that may call a tool. Every answer carries the account's name and a nonce new each run.

**Signal:** three readings: the calls the stand-ins got (account and model, as sent), the stored answer's text, and the `gateway` and `fellBackFrom` on the stored answer.
- **healthy**: the helper, the tool step and the answer all go to Anthropic. Nothing says it moved.
- **limit**: Anthropic answers 402. OpenRouter gets the same model in its own spelling and its nonce is the answer; Vercel gets nothing. Anthropic is asked once in the whole turn. The answer names both.
- **limit-mid-turn**: the 402 comes after a tool call. OpenRouter answers with the tool's result.
- **reversed**: `openai/gpt-6-luna` with the order reversed. Vercel is spent, OpenRouter answers, OpenAI's own key is never asked.
- **backup**: Anthropic and both gateways answer 402. `openai/gpt-6.1-sol` answers on the OpenAI key, and the answer lists all three.
- **spent**: Anthropic's spend cap (429), own limit and no credit (400s), OpenAI's two 429 codes, and OpenRouter's three budget 403s each move on after one call.
- **stalled**: Anthropic takes the request and never answers it, first on the helper's call, then on the streamed answer. With the no-reply limit at 500 ms, OpenRouter answers both times and Anthropic is not asked again.
- **refused**: a 400 bad request, a 403 policy block and two 401s that name a rule, not the key (an address that isn't allowed, data that must stay in its region), each fail the turn after one call in total.
- **real**: Anthropic is the stand-in and spent; OpenRouter is the real one. It answers for `anthropic/claude-haiku-5-5` with the nonce the tool found.

**Anti-game:** Errors arrive as HTTP answers, never thrown in our code. "Moved on" is read from the stand-ins' own logs and the stored answer, not from the resolver. An empty log fails `calls`, since every leg names the calls it expects in full.
**Model:** real for `real` (Claude Haiku 5.5 through OpenRouter, needs `OPENROUTER_API_KEY`); the rest use the stand-ins
**Run:** from the repository root, `node --import tsx goals/model-providers/a-spent-account-hands-the-call-on/run.mts` (about 10 seconds). Not from `goals/`: its `tsconfig.json` points `@ai-sdk/gateway` at a type file, which tsx then tries to run. Plain `node` keeps `NODE_PATH` unset.
**Controls:** `GOAL_CONTROL=any-403-moves` treats every 403 as a spent account and must fail `refused:policy:one-call`. `GOAL_CONTROL=first-provider-only` never moves on and must fail `limit:nonce`.

Settings and the line on the turn are Workstation's half.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-26 | cd95f82b3 + this change | stand-ins; Claude Haiku 5.5 through OpenRouter for `real` | PASS | all eight legs |
| 2026-12-26 | same | stand-ins | FAIL (expected), CONTROL HELD | `any-403-moves`: `refused:policy:one-call` red (also red: `refused:policy:failed`) |
| 2026-12-26 | same | stand-ins | FAIL (expected), CONTROL HELD | `first-provider-only`: `limit:nonce` red (also red: `limit:calls`, `limit:names-both`) |
| 2026-12-26 | with main's no-reply limit (#6776) | stand-ins; Claude Haiku 5.5 through OpenRouter for `real` | PASS | all nine legs, `stalled` added |
