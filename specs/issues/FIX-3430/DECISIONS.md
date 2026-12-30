# FIX-3430 · Decisions

[Spec](SPEC.md) · **Decisions**

The owner chose D1, D2 and D3 as recommended on 2026-12-24, and D4 on 2026-12-27. On 2026-12-28 the owner amended D2: an install can still write its own list. Everything else is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3430"] --> D1["D1 · a harness never uses a direct key"]
  D1 -.->|"rejected"| X1["one shared Anthropic key<br/>coding bills an account nobody chose"]
  I --> D2["D2 · we ship the model list, installs turn models off"]
  D2 -.->|"rejected"| X2["each install writes its own list<br/>every install repeats the work"]
  I --> D3["D3 · one provider order, then a backup model"]
  D3 -.->|"rejected"| X3["a hand-written list of routes<br/>one per model and provider"]
  I --> D4["D4 · a model can try one provider first, within the order"]
  D4 -.->|"rejected"| X4["try-first also lets in a provider<br/>the order leaves out"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A harness uses its own sign-in or its own key, never a direct key

| | |
|---|---|
| **Instead of** | Claude Code using `ANTHROPIC_API_KEY`, as today: in Teammates when it finds no sign-in, in other apps always |
| **Because** | You asked to be very clear about which keys are for harnesses. A shared key can't be: who pays for a coding run depends on whether a sign-in was found when the server started. Codex and Cursor already have their own keys, so Claude Code is the exception |
| **Locks in** | A new key name, `CLAUDE_CODE_API_KEY`, for every app on the package, not only Teammates. A saved harness key wins over a sign-in, as an explicit choice should. Anyone running Claude Code on the shared key must act once, in Shift Manager and Kitchen Sink too. The rule holds where the process starts, so no setting can hand a direct key over: `pass` refuses one by name |

![D1, what pays for a Claude Code run. Chosen: its own sign-in or key. Instead of: the Anthropic key it shares with direct calls today. Decides it: whether you can tell who pays. Price: people on the shared key set up Claude Code once. Codex and Cursor are a tie](figures/d1-harness-keys.svg)

It comes down to knowing who pays: with a shared key, the answer changes with the sign-in.

**What would change my mind:** you want one Anthropic bill for replies and coding, with no second setup.

<a name="d2"></a>
## D2 · We ship the model list with everything on, and each install turns models off

| | |
|---|---|
| **Instead of** | A list each install writes, as the `models` setting is today. Or a shipped list with new models off until allowed |
| **Because** | You asked for a default list so installs don't each add models. If an install saved its own copy, it would miss every update, so it saves only what it turned off and what it added. A model that is neither listed nor added can't run |
| **Locks in** | Names keep the form apps use today, `anthropic/claude-sonnet-5-6`: the maker, then the model. A new model is allowed as soon as an install updates, though nothing switches to it by itself. We update the list with each release. The check runs on every model named to the app, a plugin's included |

![D2, who writes the list of allowed models. Chosen: we ship it and installs turn models off. Instead of: each install writes its own. Decides it: what happens when a new model comes out. Price: a new model is allowed before you have looked at it](figures/d2-model-list.svg)

It comes down to the day a model ships: with a list per install, everyone types it again.

**What would change my mind:** a team where someone must approve each model before anyone can pick it.

**Amended 2026-12-28.** [PR 6970](https://github.com/fixpoint-labs/flow-state-dev/pull/6970) removed the `models` setting, and the owner asked for it back beside the rest. When `models` (or `TEAMMATES_MODELS`) is set, it takes the shipped list's place as the starting point. `modelsAdded` goes on top, and `modelsOff` wins over both. Settings writes only those two and leaves `models` as written. An install that writes `models` gives up the updates D2 is for, by choice.

<a name="d3"></a>
## D3 · One provider order: own keys, OpenRouter, Vercel, then a backup model

| | |
|---|---|
| **Instead of** | FIX-3426's list of routes (`openrouter:anthropic/…`, then `vercel:…`), which needs a line per model and provider |
| **Because** | When an account runs out, you want the same model from another account, not a different model. An order says that once for every model. Own keys come first because you set them on purpose. OpenRouter before Vercel is a mild preference, and one drag changes it |
| **Locks in** | Spending moves to the next account without asking. Taking a provider out of the order is how you say never. An account that is out of budget, a bad key, or a provider that never replies is skipped for a few minutes, so topping one up takes that long to show. The order belongs to the app, not to a teammate |

| The provider answers | Then |
|---|---|
| Out of budget, [however it says so](#settled) · 401 bad key, unless its code names a policy · no reply in time | Next provider, and skip this account for a few minutes |
| 404 no such model | Next provider |
| 408, any other 429, 5xx, connection failure | Retry as today, then next provider |
| Any other 400 or 403, and a 401 for a policy such as `ip_not_authorized`: bad request, no permission, blocked by a policy or moderation · content refusal · cancel | Stop at once. Another account must not answer what one refused |

![D3, what happens when a provider hits its limit. Chosen: the same model at the next provider, then a backup model. Instead of: a hand-written list of routes. Decides it: Vercel hits its limit. Price: spending moves to another account without asking. A bad request is a tie](figures/d3-provider-order.svg)

It comes down to an account at its limit: the order keeps your model, a route list keeps it only where you wrote that line.

**What would change my mind:** you would rather a bad key stop the turn than move on. Then 401 leaves the first row.

<a name="d4"></a>
## D4 · A model can name a provider to try first, and the order still decides who is allowed

| | |
|---|---|
| **Instead of** | Letting a model's try-first provider in even when the order leaves it out |
| **Because** | You asked to prefer a provider for one model and to fall back *"to our natural order as if the provider was never specified"*. So it changes only where a call starts. [D3](#d3) says that taking a provider out of the order means never, and that should have no exceptions to remember |
| **Locks in** | The try-first provider is asked first, then the rest of the order without it, then the backup model. What moves on and what stops is D3's table, unchanged. A provider that is out of the order, or has no key, is skipped, and Settings says so on that model. The choice is kept, so putting the provider back restores it. A provider you want for one model stays in the order for all of them, last |

![D4, may a model try a provider that the order leaves out. Chosen: no, the order decides who is allowed. Instead of: yes, for that one model. Decides it: you take a provider out of the order. Price: a provider wanted for one model only must stay in the order. Falling back is a tie](figures/d4-try-first.svg)

It comes down to taking a provider out: with the order in charge, one change stops all spending there.

**What would change my mind:** you want a provider used for one model and never for the others, not even last.

## Who owns each value

| Question | Keys (D1) | Model list (D2) | Order, backups and try-first (D3, D4) |
|---|---|---|---|
| **Who owns it?** | The install | We own the list; the app owns what is off or added | The app |
| **Where is it kept?** | The install's one key file | Core; changes in `settings.json` | `settings.json` |
| **Who can change it?** | The folder's operator | The operator, in Settings | The operator, in Settings |
| **What reads it?** | Every app on the install | Every model call the app resolves | Every model call the app resolves |
| **What about today's values?** | `ANTHROPIC_API_KEY` stays, for direct calls only. `FSD_CLAUDE_CODE_AUTH` is refused by name | The `models` setting and `TEAMMATES_MODELS` still work, as the starting list ([D2](#d2), amended) | A teammate saved with `openrouter:…` or `vercel:…` runs on the team's model, and Edit asks for a new one. Helper calls that went to a gateway move to your own key |

## Decided, not asked

- **Tokens.** Each attempt counts to the provider and key that served it, failed ones included when they report tokens. A key is known by its provider and last four characters, so a replaced key starts its own line. Only those characters are stored, and not on tasks. Use stays per person, as today, so on a shared server each person sees their own. Dollar figures stay as [FIX-2145 D2](../FIX-2145/DECISIONS.md#d2) decided.
- **The resolver is the one place** that checks the list and applies the order. Replies, helper calls, plugins, memory and evaluators all name their models to it.
- **One set of options.** `routeOrder`, `routeFirst`, `backupModels` and `allow` on `createFlowState` are the only thing the resolver reads. Teammates fills them from `settings.json`, with `allow` as the starting list (`models`, else the shipped one), plus added, minus off. Other apps set them in code. An app that brings its own `modelResolver` is outside this, and Settings says so.
- **Opt-in for other apps, not for Teammates.** An app that sets none of the options keeps today's behavior. Teammates always sets them.
- **Settings shows what the resolver will do.** `describeModelRoute`, which names the provider in Settings and at hire, reads the same order as the call.
- **Helper calls follow the order too.** Today they ask for `openai/gpt-6-luna`, so with an Anthropic key and a Vercel key they go to Vercel. The default becomes the small model on the earliest provider in the order. A helper model chosen in Settings wins.
- **A turn that moved stays moved.** Its later steps skip the provider that failed, so it doesn't switch back and forth.
- **A name keeps its maker, and either version spelling works.** `anthropic/claude-sonnet-5-6` and `anthropic/claude-sonnet-5.6` are the same model. The prefix keeps names unique, matches what OpenRouter and Vercel use, and leaves today's settings as they are. It never picks the account: only `openrouter:…` or `vercel:…`, in code, does that.
- **The option is `routeOrder`,** not `providerOrder`, because `providerPreference` already orders makers. It takes the name of any gateway an app configures.
- **Try-first is its own setting, `routeFirst`:** a model's name, then a provider from `routeOrder`. Either spelling of the version matches, as in every other setting. Naming the provider that is already first changes nothing. It sits beside `modelsOff` and `modelsAdded`, which stay plain lists of names, so most installs never see it. It isn't written into the model's name, because `openrouter:…` already means that provider and nothing else. A provider the app doesn't know is refused by name. In Settings it is a choice on the model's row.
- **Try-first belongs to the model,** so it applies wherever that model is used: a reply, a helper call, a plugin, an evaluator or a backup.
- **Four minutes without output counts as no reply** (FIX-861). It is long because a model can think that long. Connection failures move on at once.
- **The GitHub key** gets its own row under Other services.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Let Vercel or OpenRouter do the fallback | Neither helps when the account at its limit is theirs |
| An order per teammate | The limit is on the account, so every teammate would need the same change |
| Fetch the model list live from providers | Lists differ by provider and carry hundreds of entries nobody vetted |
| A new Usage screen | Settings already lists the accounts, and Budget Keeper covers use by teammate |
| Moving evaluator calls to the next provider | They have no fallback loop. The next call skips the failed provider, which is enough |

## Settled

- **A conversation survives a change of provider after a tool call.** Tried on live APIs, 2026-12-24, with reasoning and a tool call in the history: Anthropic to OpenRouter, OpenRouter to Anthropic, and Anthropic to a GPT model through OpenRouter each answered with the tool's result. Vercel is untried, because its key was over budget (402). Part 1 tries it before building, and if it fails, reasoning is dropped on a switch to Vercel.
- **A spent account has no single status.** The rule reads the provider's error code, and the message only where there is no code:

| Provider | Out of budget looks like |
|---|---|
| Anthropic | 402 · 429 with `enforced_spend_limit_reached` · 400 for a limit you set yourself or for no credit left, told apart [only by its message](https://platform.claude.com/docs/en/api/rate-limits#setting-your-own-spend-limit) |
| OpenAI | [429](https://developers.openai.com/api/docs/guides/error-codes) with `credit_balance_exhausted`, `organization_usage_limit_exceeded` or a `…_spend_limit_exceeded` code |
| OpenRouter | 402 · [403](https://openrouter.ai/docs/api/reference/errors-and-debugging) whose `limit_source` is a key, workspace or guardrail budget |
| Vercel | [402](https://vercel.com/docs/ai-gateway/faq) |

- **AI SDK sends a name as written.** Through its Anthropic provider, `claude-sonnet-5.6` answers 404 and `claude-sonnet-5-6` works. OpenRouter takes both. Tried on the live APIs, 2026-12-24; Vercel, which lists the dotted form, was over budget. So the resolver does the spelling.
- **Grok Build can't be a try-first provider.** Cursor is now Grok Build, and its agent does run Gemini. But [its SDK](https://docs.grok.com/build/agents-window/sdk/typescript.md) is *"an agent SDK, not a standalone model-inference or chat-completions API"*, so it can't answer a direct call. xAI's own [model list](https://docs.grok.com/developers/models.md) has no Gemini. A worker on that harness picks Gemini there, on that harness's account, and nothing falls back from a harness to a direct call. Gemini in a direct call comes from a Google key, OpenRouter or Vercel. Read on 2026-12-27.
- **A set key doesn't mean it is used.** With an Anthropic key and a gateway key, calls went to the gateway while Settings said otherwise (FIX-3427; fix in #6938, not merged yet). So the check reads the providers' logs.

## Analysis

2026-12-24 · watermark 2026-12-17 · **Right approach, with changes.**

1. **Reuse** — the list is new; the order, backups, key and usage fields extend what exists ([table](SPEC.md#whats-already-here-and-the-debt)). The no-reply limit reuses FIX-861. Folded.
2. **Prior art** — [LiteLLM](https://docs.litellm.ai/docs/router/learn/reliability) tries the providers of one model in order before another model, and rests a failing one. [OpenRouter](https://openrouter.ai/docs/guides/routing/provider-selection) orders providers and models separately. [Mastra](https://mastra.ai/models) lists routes by hand. D3 matches LiteLLM; the rest period was folded.
3. **Other shapes** — FIX-3426's list of routes, rejected in D3.
4. **New factors** — #6902, #6776, #6910 and #6814 touch the same ground. The first two are dependencies. "Retry as today" means after #6910.
5. **Necessity** — all four asks are the owner's. Too big for one finish line, so four parts. Folded.
6. **Ergonomics** — `providerOrder` beside `providerPreference` confused; renamed. Folded.
7. **Concerns** — an unlisted model could run, and `pass` could hand a direct key to a harness. Both folded.

## How it got here

- **Draft** — Framed from the owner's four asks. One resolver walks a provider order over a shipped model list; harness keys split out; usage extended. Takes in FIX-3426.
- **Analysis and validation** — a failed provider is skipped for a while; only listed or added models run; no setting can hand a direct key to a harness; use is shown in Settings instead of a new screen; built in four parts.
- **Review, round 1** — D3 moved on for every 403, which would have sent a call one provider had blocked to the next. Now only a spent account or a bad key moves on, and a spent account is recognized by its code. The change of provider mid-turn was tried. One set of options is named.
- **Owner's review** — names keep their maker, `anthropic/…`. The draft had dropped it.
- **Amendment, 2026-12-27** — the owner asked for a provider to try first on a model ([D4](#d4)). It joins part 3. Part 1, already built, doesn't wait for it. The owner chose D4 as recommended the same day.

**Open: none.**
