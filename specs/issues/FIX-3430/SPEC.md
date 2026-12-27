# FIX-3430 · Model keys, allowed models, provider order and token tracking

**Spec** · [Decisions](DECISIONS.md)

## Seven people, before and after

| Someone who… | Today | After |
|---|---|---|
| **opens Settings to sort out their keys** | One flat list. "Anthropic (also Claude Code)" is the only hint that a key does two jobs | Two sections. **Direct API** holds the keys model calls use. **Harnesses** holds Claude Code, Codex and Cursor, each with its own sign-in or key ([D1](DECISIONS.md#d1)) |
| **gives a teammate a model** | Types a name by hand. `openrouter:…` or `vercel:…` also picks who is paid, and `anthropic/…` doesn't say | Picks *Claude Sonnet 5.6* from a list we keep up to date. They turn off the ones they don't want, and those can't run ([D2](DECISIONS.md#d2)) |
| **has Anthropic, OpenRouter and Vercel keys** | Can't see which is used. Vercel comes before OpenRouter, and nothing says so | One order in Settings, theirs to change: own keys, then OpenRouter, then Vercel ([D3](DECISIONS.md#d3)) |
| **wants one model to come from a particular provider** | Types `openrouter:…`, and when that account fails the turn fails | Sets *try OpenRouter first* on that model. If it can't serve the call, the normal order takes over ([D4](DECISIONS.md#d4)) |
| **talks to a teammate when a provider is at its limit** | *"Model provider error (402): API key budget exceeded"*, every turn | The same model answers through the next provider. If none can, a backup model does. One line on the turn says what happened |
| **wants to know what each account is spending** | Tokens by worker and model. Teammates records them and doesn't show them | Tokens beside each key in Settings, with harnesses in their own section |
| **ran Claude Code on the shared Anthropic key** | Works, billed to the direct key. In Shift Manager and Kitchen Sink the key wins even over a sign-in | Coding stops until they sign in to Claude Code or give it a key. The app says so |

## The goal, and how we'll know it's met

**A person can see in Settings which account pays for each model call and each harness, and what it has used. They choose which models run from a list the app ships, without saying which account serves them, and keep working when one provider stops.**

| Is it the right goal? | |
|---|---|
| **The real need** | The owner, 2026-12-24: *"I've got Vercel and OpenRouter both at their limits, some things using my Anthropic keys, some not… I want to be very clear about keys used for Harnesses, and keys used for direct API… designate which models are allowed to run on the app… those models shouldn't require us to specify the provider… be clear about fallbacks and the order… tracking tokens towards each provider/key as well"* |
| **Smaller, and rejected** | FIX-3426 alone: a backup model when a provider fails. Nobody could say who paid, or stop a model running |
| **Bigger, and not this issue's** | Stopping before a budget runs out. Reading balances from providers. Keys per organization (FIX-3231) |
| **Not done if** | Only teammates' replies follow the order, while helper calls or a plugin's calls go elsewhere · a model that is off still runs, as a backup or on a teammate already set to it · a coding run still receives a direct key · a new install has to add its own models · the order works but can't be seen or changed in Settings · a switch goes unsaid |

```mermaid
flowchart LR
  K["real app · all keys set · stand-in providers"] --> T["a turn, a helper call, a plugin call, a coding run"]
  T --> L["each provider's own log · the turn · the usage view"]
  L -->|"order kept, off model never called, usage equals the logs"| P["PASS"]
  C["controls · one per part, each breaks one rule"] -.-> T
  L -.->|"under a control"| F["must FAIL · on that rule's signal"]
```

The check reads what each stand-in provider received.

| How we verify | |
|---|---|
| **Goal check** | `goals/model-providers/`, one check per [part](#built-in-four-parts) · stand-in providers, plus one real-model run of `limit` · run by the implementer as each part lands · verdict in its PR. The Settings steps need a browser |
| **Signal** | `healthy`: every direct call, helper and plugin calls included, reaches Anthropic and no gateway.<br>`limit`: Anthropic answers 402, at the first call and again after a tool call. OpenRouter receives the same model in its own spelling and its nonce is the answer. Vercel gets nothing. The turn names both. Later calls in the turn skip Anthropic. Repeated with a second model and the order reversed.<br>`backup`: Anthropic and both gateways answer 402. The backup model answers on the OpenAI key, and the turn says why.<br>`stalled`: Anthropic accepts and never replies. OpenRouter answers.<br>`refused`: a 400 bad request, a 403 blocked by policy, and a 401 for an address that isn't allowed, each fail at once with one call in total.<br>`spent`: each provider's [other ways of saying out of budget](DECISIONS.md#settled) move on as a 402 does.<br>`off`: a teammate, a helper, a plugin, the backup slot and an `openrouter:…` name each ask for a model that is off, and for one nobody listed. Each is refused by name, with no call anywhere.<br>`first`: a model set to try OpenRouter first reaches OpenRouter while the Anthropic key is healthy, and other models still reach Anthropic. When OpenRouter answers 402, Anthropic answers and OpenRouter was asked once. When it answers 400, the call stops. With OpenRouter out of the order, it gets nothing and Settings says why.<br>`fresh`: a new install with one key shows the shipped list, and a model from it answers.<br>`harness`: a stand-in `claude` completes a run on its own key. No direct key is in its environment, also when the `pass` setting names one.<br>`settings`: the two sections are separate, and changing the order there changes who gets the next call.<br>`usage`: tokens per provider and key are above zero and equal the providers' logs, with two keys on one provider counted apart |
| **Input** | Order: direct keys, OpenRouter, Vercel. Keys for Anthropic, OpenAI and both gateways. Backup: an OpenAI model, so its direct key is an account that never failed. The plugin is a fixture that asks for a model by name. Nonces are new each run |
| **Anti-game** | Don't throw errors inside our code: send them as HTTP, as providers do. Run the app as installed, without `NODE_PATH`, which hid FIX-3427 |
| **Controls that must fail** | `any-403-moves` fails `refused` on *one call*. `first-provider-only` fails `limit` on *its nonce is the answer*. `hide-only` fails `off` on *no call anywhere*. `leak-direct-key` fails `harness` on *no direct key*. `usage-by-model` fails `usage` on *counted apart*. `first-is-only` fails `first` on *Anthropic answers* |

## What changes

![Settings before and after. Today one Keys list mixes eight keys, and models are typed as provider and name. After: a Direct API section with the provider order, a Harnesses section, and a list of models with switches](figures/settings.svg)

On the right, each key sits under the job it does, with what it has used. The order of the Direct API rows is the order calls try.

```diff
  // .flow-state/settings.json
  { "teammates": {
    "model": "anthropic/claude-sonnet-5-6",
-   "models": ["openrouter:openai/gpt-6.1-sol"]
+   "backupModels": ["openai/gpt-6.1-sol"],
+   "modelsOff": ["openai/gpt-6.2-astra"],
+   "modelsAdded": [],
+   "routeOrder": ["direct", "openrouter", "vercel"],
+   "routeFirst": { "google/gemini-4-carbon": "openrouter" }
  } }

  // any app; Teammates fills these from its settings
  createFlowState({ models: {
    default: "anthropic/claude-sonnet-5-6",
+   routeOrder: ["direct", "openrouter", "vercel"],
+   routeFirst: { "google/gemini-4-carbon": "openrouter" },
+   backupModels: ["openai/gpt-6.1-sol"],
+   allow: ["anthropic/claude-sonnet-5-6", "openai/gpt-6.1-sol", "google/gemini-4-carbon"],
  } })
```

**Docs:** update the models concept and reference pages (what `anthropic/` means, the order, what moves on); the Claude Code harness page, harness runs and environment references, and the Vercel deploy page (its own key); and the Teammates starter page and README (Settings). No new page.

## How a call finds its provider

```mermaid
flowchart LR
  A["anthropic/claude-sonnet-5-6"] -->|"allowed?"| L["model list"]
  L -->|"off, or not listed"| R["refused by name"]
  L -->|"on"| F["this model's try-first provider, if it has one"]
  F --> O["the rest of the provider order"]
  O --> P1["direct key"]
  P1 -->|"out of budget, bad key, busy, no reply"| P2["OpenRouter"]
  P2 -->|"same"| P3["Vercel"]
  P3 -->|"same"| B["backup model, same order"]
```

`anthropic/` says who makes the model, not who is paid: the order decides that. A model with a try-first provider starts there, then goes through the order without it. Each provider gets the name in its own spelling. A bad request, a block or refusal, or a cancel stops at once. A provider that is out of budget, rejects the key as bad or never replies is skipped for a few minutes, so a turn pays for that once.

## Built in four parts

| Part | Gives you | Signals |
|---|---|---|
| **1. Order and backup**, as FIX-3426 | Work goes on when an account is at its limit | `healthy`, `limit`, `backup`, `spent`, `stalled`, `refused` |
| **2. Keys** | Two sections; harnesses on their own | `harness`, `settings` |
| **3. Models** | The shipped list, on and off, and a provider to try first | `off`, `fresh`, `first` |
| **4. Tokens** | Use beside each key | `usage` |

Part 1 comes first because the owner is blocked on it now, and brings each provider's spelling with it. Each part ships on its own.

## What stays as it is

- Keys stay in the install's one key file ([keys per install](../../epics/FIX-3165/DECISIONS.md#keys-per-install)).
- The models a harness offers come from that harness and its account. This list doesn't govern them, and neither does a try-first provider: Gemini through Grok Build (formerly Cursor) is chosen on that harness ([why](DECISIONS.md#settled)).
- In code, `openrouter:…` still means that provider and nothing else. It never moves on, and the list still applies to it.
- A plugin that brings its own model client and its own key is outside all of this. We can't see its calls.
- Recovering in the middle of an answer (FIX-3375).
- Apps that set none of the new options behave as today: any model string, Vercel before OpenRouter. Teammates always sets them.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `createModelResolver` picks one provider when a model is resolved; a gateway is a second choice only when there is no key or package (`findGatewayForProvider`) | **Extends.** The order is walked per call. Evaluators resolve on a parallel path, which reads the same order |
| `createFallbackModel`, the one loop that tries another model | **Extends.** Providers and backups become one flat list of its entries. No second loop |
| The no-reply limit (FIX-861, #6776, 4 minutes) | **Depends on it** for `stalled`. No second timer |
| `isRetryableError` decides both "retry" and "move on", and the two call paths disagree | **Splits**, as FIX-3426 proposed |
| [FIX-3426's spec](https://github.com/fixpoint-labs/flow-state-dev/pull/6932), in review | **Supersedes the spec; the issue delivers part 1.** Its move-on rule and its line on the turn are kept. Its hand-written list of routes becomes the order plus backup models |
| `ModelIdentity` on each answer (`actual`, `requested`, `gateway`) | **Extends** with what failed first and why. Pays FIX-3373 |
| Usage per worker and day (`worker-usage`, [FIX-2145](../FIX-2145/DECISIONS.md)) | **Extends** each entry with provider and key, and counts calls that belong to no teammate, which today are dropped. Stays per person |
| Budget Keeper (#6814), usage by teammate and model | **Leaves alone.** It answers who spent; Settings answers which account |
| `FSD_CLAUDE_CODE_AUTH`, which decides whether Claude Code gets the shared key | **Removes**, with its cached sign-in check. Nothing is shared, so there is nothing to decide |
| The `pass` setting, which can hand any key to a coding run | **Tightens.** It refuses direct keys by name |
| `providerPreference`, which orders an intent's models by maker | **Leaves alone.** It picks between models; the order picks between accounts for one model |
| #6902 (FIX-3418): a model for each type of work, in Settings | **Depends on it.** Those settings take names from the same list |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| The model list, in core | `model` · `DEFAULT_MODEL_LOOKUP`; the `models` setting | One matches fragments for prices; the other is typed per install. The list feeds the resolver |
| `models.routeOrder`, `backupModels`, `allow` | `model` · `gateways` order, `intents` | Gateways can't be placed against a direct key, and an intent misses a teammate's own model |
| `models.routeFirst` | `openrouter:…` in a name; `routeOrder` | The first never moves on; the second is one order for every model. Composed: it only changes where a model starts in the order's own walk |
| A short memory of a provider that failed | `createFallbackModel` | It starts again at the first entry on every step, so a stalled provider would cost its full wait each time |
| `CLAUDE_CODE_API_KEY` | `CODEX_API_KEY`, `CURSOR_API_KEY` | Same pattern; Claude Code was the one without its own |
| Provider and key on a usage entry, shown in Settings | `worker-usage` sources; Shift Manager's Usage | Composed: two fields on the same record, read through the same view |

| The debt | |
|---|---|
| **Removes** | `FSD_CLAUDE_CODE_AUTH` and its cached sign-in check. The `models` setting. The two paths' disagreement. FIX-3373. FIX-1152, since each provider gets its own spelling |
| **Adds** | A list someone must update when a model ships. Permanent by design; a check compares it with the providers' own lists |
| **Leaves** | `providerPreference` stays a second ordering setting. An evaluator call that fails isn't moved; the next one skips that provider |

**Net: slightly up.** Two settings and two open issues go. Four options, a short memory and a list we maintain are added.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** all four asks, in one design. If wrong: we build four parts where one would do. Part 1 stands alone, so stopping there is cheap.

**[The debt](#whats-already-here-and-the-debt), slightly up.** If wrong: the model list goes stale, and people type ids again.

1. **[D3](DECISIONS.md#d3) · Try the same model at each provider in one order, own keys first, then a backup model.** If wrong: a dead key moves spending to another account until someone reads the line.
2. **[D1](DECISIONS.md#d1) · A harness never uses a direct key.** If wrong: people who relied on one Anthropic key, in any of our apps, set up Claude Code once for nothing.
3. **[D2](DECISIONS.md#d2) · We ship the model list, everything on, and each install turns models off.** If wrong: a new, expensive model can be picked before anyone chose to allow it.

4. **[D4](DECISIONS.md#d4) · A model can name a provider to try first, and the order still decides who is allowed.** If wrong: someone who wants OpenRouter for one model only has to keep it in the order for all of them, last.

**Open: D4**, added on 2026-12-27 at the owner's request. The owner chose D1, D2 and D3 as recommended on 2026-12-24. What lost, and why: [DECISIONS.md](DECISIONS.md).

Feature · `core`, `contracts`, `engine`, `claude-code`, `orchestration`, `workforce`, `teammates` · large, four parts · no epic · blocked by FIX-3418 (#6902) and, for `stalled`, FIX-861 (#6776)
