# FIX-3430 · Decisions

[Spec](SPEC.md) · **Decisions**

Three decisions are the sign-off. Everything else is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3430"] --> D1["D1 · a harness never uses a direct key"]
  D1 -.->|"rejected"| X1["one shared Anthropic key<br/>coding bills an account nobody chose"]
  I --> D2["D2 · we ship the model list, installs turn models off"]
  D2 -.->|"rejected"| X2["each install writes its own list<br/>every install repeats the work"]
  I --> D3["D3 · one provider order, then a backup model"]
  D3 -.->|"rejected"| X3["a hand-written list of routes<br/>one per model and provider"]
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
| **Locks in** | Plain names such as `claude-sonnet-5.6` become public and can't be reused for another model. A new model is allowed as soon as an install updates, though nothing switches to it by itself. We update the list with each release. The check runs on every model named to the app, a plugin's included |

![D2, who writes the list of allowed models. Chosen: we ship it and installs turn models off. Instead of: each install writes its own. Decides it: what happens when a new model comes out. Price: a new model is allowed before you have looked at it](figures/d2-model-list.svg)

It comes down to the day a model ships: with a list per install, everyone types it again.

**What would change my mind:** a team where someone must approve each model before anyone can pick it.

<a name="d3"></a>
## D3 · One provider order: own keys, OpenRouter, Vercel, then a backup model

| | |
|---|---|
| **Instead of** | FIX-3426's list of routes (`openrouter:anthropic/…`, then `vercel:…`), which needs a line per model and provider |
| **Because** | When an account runs out, you want the same model from another account, not a different model. An order says that once for every model. Own keys come first because you set them on purpose. OpenRouter before Vercel is a mild preference, and one drag changes it |
| **Locks in** | Spending moves to the next account without asking. Taking a provider out of the order is how you say never. A provider that is out of budget, refuses the key or never replies is skipped for a few minutes, so topping one up takes that long to show. The order belongs to the app, not to a teammate |

| The provider answers | Then |
|---|---|
| 402 out of budget · 401 or 403 bad key · no reply in time | Next provider, and skip this account for a few minutes |
| 404 no such model | Next provider |
| 408, 429, 5xx, connection failure | Retry as today, then next provider |
| 400 bad request · content refusal · cancel | Stop at once |

![D3, what happens when a provider hits its limit. Chosen: the same model at the next provider, then a backup model. Instead of: a hand-written list of routes. Decides it: Vercel hits its limit. Price: spending moves to another account without asking. A bad request is a tie](figures/d3-provider-order.svg)

It comes down to an account at its limit: the order keeps your model, a route list keeps it only where you wrote that line.

**What would change my mind:** you would rather a bad key stop the turn than move on. Then 401 and 403 leave the first row.

## Who owns each value

| Question | Keys (D1) | Model list (D2) | Order and backups (D3) |
|---|---|---|---|
| **Who owns it?** | The install | We own the list; the app owns what is off or added | The app |
| **Where is it kept?** | The install's one key file | Core; changes in `settings.json` | `settings.json` |
| **Who can change it?** | The folder's operator | The operator, in Settings | The operator, in Settings |
| **What reads it?** | Every app on the install | Every model call the app resolves | Every model call the app resolves |
| **What about today's values?** | `ANTHROPIC_API_KEY` stays, for direct calls only. `FSD_CLAUDE_CODE_AUTH` is refused by name | The `models` setting and `TEAMMATES_MODELS` are refused by name | A teammate saved with `openrouter:…` or `vercel:…` runs on the team's model, and Edit asks for a new one |

## Decided, not asked

- **Tokens.** Each attempt counts to the provider and key that served it, failed ones included when they report tokens. A key is known by its provider and last four characters, so a replaced key starts its own line. Only those characters are stored, and not on tasks. Use stays per person, as today, so on a shared server each person sees their own. Dollar figures stay as [FIX-2145 D2](../FIX-2145/DECISIONS.md#d2) decided.
- **The resolver is the one place** that checks the list and applies the order. Replies, helper calls, plugins, memory and evaluators all name their models to it.
- **Helper calls follow the order too.** Today they ask for `openai/gpt-6-luna`, so with an Anthropic key and a Vercel key they go to Vercel. The default becomes the small model on the earliest provider in the order. A helper model chosen in Settings wins.
- **A turn that moved stays moved.** Its later steps skip the provider that failed, so it doesn't switch back and forth.
- **`anthropic/claude-sonnet-5.6` still works.** It names the maker, not the account, so it means the plain name. Either spelling of a version is accepted.
- **The option is `routeOrder`,** not `providerOrder`, because `providerPreference` already orders makers. It takes the name of any gateway an app configures.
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

## Not settled yet

**Does a conversation survive a change of provider halfway through a turn?** After a tool call it carries ids and reasoning signatures from the first provider, and another may refuse them. Nobody has tried it here. Part 1 starts by trying it on real providers. If it fails, those are removed on a switch; if that fails too, a turn changes provider only on its first call.

## Settled

- **Anthropic refuses dotted names.** `claude-sonnet-5.6` answers 404 and `claude-sonnet-5-6` works, on the live API, 2026-12-24. Both gateways list the dotted form. So the list carries each provider's spelling.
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

**Open: none.**
