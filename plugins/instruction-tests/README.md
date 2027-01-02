# Instruction Tests

See what a change to a teammate's instructions breaks before it goes live.

You save a few requests you really make of a teammate, and what a good answer to each must do. When you want to change its instructions or its model, Instruction Tests has every saved request answered both ways, several times, and shows what got better, what got worse and the answers that show it. Then you apply the change, edit it or drop it.

![A tested change: one request got worse, with both answers side by side](./screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/instruction-tests --out /tmp`. In Workstation, open **Settings**, then **Plugins**, add `/tmp/instruction-tests-1.0.0.fsd-plugin`, approve it and restart.
2. Open **Instruction Tests** on the left. The first screen holds a sample result to look around in.
3. Press **Add your first request**. Write "Tell a customer their order is late", add a **Word limit** of 60, and save.
4. Under **Additional instructions**, write "Be warm, and show that you understand how the customer feels." Press **Test this change**.
5. Read the result, worst first. Open a request to compare the answers.
6. **Apply** it, **Edit the change**, or choose **Don't use it**. An applied change can be put back.

You can also press **Save as test**, the flask, on any reply. The request, the talk before it and what the teammate's tools read are filled in for you.

## How it decides

- **Exact checks.** Word limits and words that must or must not appear are decided by code.
- **Judged checks.** For anything else, such as "Names a price", a model judges one answer at a time: the one under **Hard questions** in Workstation's settings, or your team's model when that is empty. It isn't told which version wrote it. If it quotes words that aren't in the answer, the check counts as "couldn't tell".
- **More than one answer.** Each version answers every request three times. Where any check differs, each answers three more times.
- **Better or worse** means a check moved in at least half of the answers. Less than that is "Too close to call". A check that got worse, slipped or couldn't be told outweighs others that got better.
- **Chance.** Three to six answers show large effects, not small ones. If a check fails in one answer of three with either version, about one request in ten looks better or worse by chance alone. **Get more answers** asks both versions up to 12 times. Five in twelve are then enough to say better or worse, and chance alone gets there about half as often. If you stop it, the result stands on what came in.
- **Exact words** are whole words: "refund" doesn't find "refunds". A mark by itself, such as an em dash, is looked for exactly as typed. In languages without spaces between words, they are found anywhere.
- **Your call wins.** You can mark any request better, the same or worse. What the checks said stays beside it.

## What a test leaves out

Both versions answer without tools, files, memory, skills or the team's shared instructions, so a test shows what the instructions do, not everything the teammate can. Paste the facts an answer needs. Teammates that hand their work to a coding tool, and those that manage plugins, can't be tested.

Tests use your model keys: 6 to 12 answers for each saved request, plus one judging call for each answer that has a judged check. **Get more answers** goes up to 24 for one request. After a failure, only what failed is asked for again. A teammate on your team's model is tested on that model, whichever it is. One with a model of its own is tested on that. You can compare any two models that are on in Workstation's settings and that one of your keys reaches.

## Where things are kept

Saved requests, results and answers are kept with your Workstation data, for you alone. The newest 30 results of each teammate are kept, and the one you applied last. Half-written changes stay in the browser. **Copy result** gives you a result as Markdown. A teammate changes only when you press **Apply** or **Put the old version back**, and not if it was changed since the test. A change saved elsewhere in the very moment you press can still be replaced.

**Put the old version back** gives a teammate the model it ran on before. If it had none of its own, it now has that one by name, and won't follow a later change to the team's model.

## Remove it

Press **Settings**, **Plugins**, **Remove**. Its page and reply button go. Changes you applied stay, so put back any you don't want first. Its records stay in the app's own store and nothing shows them.
