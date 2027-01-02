# Models Gallery

See the latest and the top-ranked models you don't have yet, add one to Workstation, and give it to the teammates that should run on it.

![Models Gallery](screenshot.png)

## What it shows

- **Worth trying:** up to four models you don't have, each with the reason it was picked. The reasons are facts from the list: a newer version of a model you use, the highest score, a higher score than your team's model for no more money, the most used, or new and already near the top.
- **Top ranked, Most used, Newest:** every model that can run a teammate, ranked by test score for a type of work, by use on OpenRouter last week, or by the day it was listed. Search it, or hide the ones you have.
- **Free:** every free model on OpenRouter that can run a teammate, the ones that are up first. Each says how much of the last half hour it was up, and whether its provider keeps what you send. The tab also gives OpenRouter's limits on free use. A model that is up can still refuse while it is busy: OpenRouter's figure doesn't count that.
- **Yours:** the models Workstation is set up with and who runs on each. Take off one nobody uses.
- **One model:** what it costs, what it reads, and its scores beside your team's model. Add it, then choose which teammates run on it. A model none of your keys reach says which key would.

Nothing changes unless you press a button. The team's model and the models for each type of work stay in **Settings**.

An added model is ready at once, or after a restart where Workstation needs one. An open model from OpenAI beside an OpenAI key needs one, for example: until then the OpenAI key would be asked first. The page marks such a model “On after a restart”.

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/models-gallery --out /tmp`
2. In Workstation, open **Settings → Plugins**, add `/tmp/models-gallery-1.1.2.fsd-plugin`, approve it and restart.
3. Press **Models Gallery** on the left rail, and add a model.
4. Restart from **Settings**, open the model again, and give it to a teammate.

## Where the facts come from

[OpenRouter](https://openrouter.ai/models)'s public list, which carries scores by [Artificial Analysis](https://artificialanalysis.ai) and [Design Arena](https://designarena.org), and the Vercel AI Gateway's public list for its model ids. Both are read without a key when the page opens on a list more than a day old, or when you press Refresh. How the free models are doing is read again when you open their tab, if it is more than 15 minutes old. The requests are the same for everyone and carry nothing about you.

It leaves out models that can't use tools, that also make pictures or sound, or that pick another model for you, since a teammate can't run on those.

## Remove it

**Settings → Plugins → Remove**. The models you added stay on, and so does each teammate's choice.
