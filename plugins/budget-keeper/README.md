# Budget Keeper

See what each teammate and task costs, what each of your models is good at, and compare two on a real job before you switch.

![Costs: this month's total with a table of teammates and cheaper models. Beside it, Models: each model with its score for a kind of work, its price, and the month's cost on it.](screenshot.png)

Use it once a week or before a bill arrives: read the total and where the month is heading, open the costliest teammate, and check whether a cheaper model does its work well enough. **Download CSV** takes the numbers to a spreadsheet, for teammates and for tasks.

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/budget-keeper --out /tmp`
2. In Workstation, open **Settings**, then **Plugins**. Add `/tmp/budget-keeper-1.0.0.fsd-plugin`, approve it and restart.
3. Open **Budget Keeper** from the left rail. If your team has worked before, you see your own numbers. If not, a sample is open.
4. Under **Cheaper models**, press **Compare**, then **Run comparison**. Pick the better answer, or **No difference**. Then you see which model wrote which and what each cost.

To compare cheaper models with your own team, list them in **Settings**, under **Enabled models**. With one model there is nothing to compare, and **See a sample** shows how it works.

Every comparison you judged stays under **Your comparisons**, up to the last 20. An open comparison has its own address, so you can go back to it or reload. The tab counts the comparisons that wait for your pick, and a budget you passed until you have seen it. **Stop** ends one that is running, and **Delete comparison** takes one away with its verdict.

## Pick a model for the work

**Models** lists every model Workstation is set up with, and what uses each: the team, a teammate, a type of work in Settings, or a backup. Choose a kind of work, such as coding, legal or websites, and the list sorts by how well each model scores at it, next to its price and what your whole month would have cost on it. Open a model for its other scores, what it can read and how much it takes at once, and to compare it or give it to a teammate.

- **Better fits on your team** are models you have that score higher for no more money, or about the same for at least 30% less. One that is stronger but dearer, or cheaper but weaker, isn't called a better fit: the table shows the trade.
- **Worth adding** does the same with up to three models you don't have. Whether your keys reach one shows in Workstation once you add it.

The scores are others' tests, not Budget Keeper's. They come through [OpenRouter's public model list](https://openrouter.ai/models): indexes by [Artificial Analysis](https://artificialanalysis.ai/methodology/capability-indices), out of 100, and ratings by [Design Arena](https://designarena.org), where people pick the better of two results. An index is a model's best result at any reasoning level, so yours may do less at a lower one. Up to 3 points on an index, or 30 on a rating, count as level. A model without a score says so. No test there covers everyday writing or your own work, which is what **Compare** is for.

Workstation's server reads the list when you open **Models** and the last read is over a day old. The request carries nothing about you, your team or its work, and the screen shows the day it was read.

## Ask from any conversation

Ask Chief of Staff "What did we spend this month?" and it asks Budget Keeper, which isn't in your team list. It says what was spent, by whom, on which models and through which gateway, and how your budget stands. You can also ask about today, yesterday, the last 7 days, last month, a month by name, or days written as YYYY-MM-DD, up to 92 at a time. It only answers, from the same records as the page, and uses no model of its own. Setting a budget, comparing models and switching one stay on the page. What it says becomes part of the conversation, so the model that teammate runs on gets those numbers.

## Where the numbers come from

- **Today** and **Yesterday** are UTC days, since that is how Workstation records usage. In California a day here begins at 4:00 PM, or 5:00 PM in summer. The screen says which hours of your own time each one covers.
- **By provider** adds up the same costs by the company that makes the model, however it was reached. This month, with a budget set, it also says how much of the budget each took. Claude Code counts under Anthropic and Codex under OpenAI.
- **By gateway** adds them up by what the calls went through, so whose bill they are on: OpenRouter, the Vercel AI Gateway, your own keys with the companies, or a coding tool's own sign-in or key. It names a gateway that nothing went through. Usage from before Workstation kept this shows as **Not recorded**.
- **Everything else** is what no teammate used: other plugins, and small jobs of the app's own. It counts from when Workstation began to record it.
- **Tokens** are what Workstation recorded for each teammate, model and day, from before you added this too.
- **Costs** are those tokens at list prices. The prices came from the AI Gateway's public list on the day shown on the screen. **Get today's prices** reads it again, and you can type a price of your own. Your bill can differ: repeated text is often cheaper to read, and some models cost more for very long prompts. The screen says so where it suggests one of those.
- **What has no price** is shown in tokens and left out of the total, and the screen says so. A teammate that is only partly priced reads "or more". A coding tool's cost counts only when the tool reported one, and work on your subscription isn't counted.
- **Where the month is heading** is the total so far carried on at the same pace. It appears from the fourth day.
- **A task's cost** is an estimate. A task records its tokens in one sum, not by model, so they are priced at the mix of models its teammate used on the days it ran. When those had different prices, as on the day you switch one, you see the least and the most it can have cost.
- **"As good or better in 2 of 3 comparisons"** counts the times you picked the cheaper model or saw no difference. It is your judgement on those jobs, not a test of quality.

A comparison sends one job to both models with the teammate's instructions, but without its tools, attached files or earlier conversation. A job can have up to 12,000 characters. Both calls cost money, and are added to your total on a line of their own once you pick. Only models on the public price list can be compared, up to $10 read and $50 written for a million tokens.

**Switch** changes the teammate's model, as editing the teammate does. **Switch back** gives it the model it ran on before. If it had none of its own, it now has that one by name, and won't follow a later change to the team's model.

The budget only warns: on this screen, and on Budget Keeper's tab. It doesn't stop anyone.

## Remove it

First put back any teammates you switched. Budget Keeper lists them all near the top, each with **Switch back**, and with **Switch all back** when there are two or more. Removing the plugin doesn't do this for you. Then press **Settings**, **Plugins**, **Remove**. Its records stay in the app's own store and nothing shows them.
