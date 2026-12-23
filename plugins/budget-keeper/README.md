# Budget Keeper

See what each teammate costs, find a cheaper model, and compare the two blind before you switch.

![Writer costs 64% of your spend, with a cheaper model to compare. After a blind pick: You picked the one that costs 98% less.](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/budget-keeper --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/budget-keeper-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Budget Keeper** in the sidebar. If your team has worked before, you see your own numbers. If not, a sample is open.
4. Press **Compare them blind**, then **Get both answers**. Pick the better one, or **I can't tell**. Then you see which was which and what each cost.

To compare cheaper models with your own team, list them in **Settings**, under **Models a teammate can be given**. With one model there is nothing to compare, and **See a sample** shows how it works.

## Where the numbers come from

- **Tokens** are what Teammates recorded for each teammate, model and day, from before you added this too. Days are counted in UTC.
- **Costs** are those tokens at list prices. The prices came from the AI Gateway's public list on the day shown on the screen. **Get today's prices** reads it again, and you can type a price of your own. Your bill can differ: repeated text is often cheaper to read.
- **What has no price** is shown in tokens and left out of the total, and the screen says so. A coding tool's cost counts only when the tool reported one.
- **A task's cost** reads "up to" when more than one model may have worked on it, since a task records one sum.
- **"As good or better in 2 of 3 comparisons"** counts the times you picked the cheaper model or couldn't tell. It is your judgement on those jobs, not a test of quality.

A blind comparison sends one job to both models with the teammate's instructions, but without its tools or files. Both calls cost money, and are added to your total on a line of their own once you pick. Only models on the public price list can be compared, up to $10 read and $50 written for a million tokens.

**Switch** changes the teammate's model, as editing the teammate does. **Switch back** gives it the model it ran on before. If it had none of its own, it now has that one by name, and won't follow a later change to the team's model.

The budget is a line to watch. It doesn't stop anyone.

## Remove it

First put back any teammates you switched. Budget Keeper lists them all near the top, each with **Switch back**, and with **Switch all back** when there are two or more. Removing the plugin doesn't do this for you. Then press **Settings**, **Plugins**, **Remove**. Its records stay in the app's own store and nothing shows them.
