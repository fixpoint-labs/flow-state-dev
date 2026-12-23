# Evidence Board

Weigh a decision before you make it. List the possible answers to a question, judge each piece of evidence against every answer, and see which answer it favors, what that depends on and what is still missing.

![A question with its answers, the evidence for and against each, and what the lead depends on](screenshot.png)

Use it for a choice between options, or for a "why did this happen" with several possible causes.

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/evidence-board --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/evidence-board-1.0.0.fsd-plugin`, approve it and restart.
3. Open **Evidence Board** from the left rail. A Teammates without plugin pages shows it in the sidebar instead, and opens it over the conversation. A sample is open. Set the doubted evidence aside and the favored answer changes.
4. Type a question of your own, press **Start**, then **Have Analyst start**. Or add the answers and evidence yourself.

## What it does

- **Weighs.** Strong evidence counts 3, weak evidence 1, for or against each answer. The highest sum above zero is favored, and every sum is shown. A fact can also rule an answer out, such as a requirement it breaks: that answer can't lead, whatever else speaks for it. Press a cell to change what a piece of evidence does to an answer.
- **Says what the answer depends on.** It names the evidence that would change the answer if it turned out wrong.
- **Lists what is missing:** answers without evidence, evidence without a source, answers ruled out without a requirement to show for it, doubts to settle and whether they would change the answer, and a favorite nobody has argued against.
- **Remembers the decision.** Press **Decide** and say why. If the evidence turns against it later, or speaks against it more than it did, the board says so, and counts it among what waits for you.
- **Copy write-up** gives you the question, the decision, the reasons, the sources, the doubts and what Analyst added, in Markdown.

**Weigh the evidence**, under a teammate's reply, takes that reply to a question: Analyst checks it, or you add it as weak evidence.

## Analyst

One teammate comes with the plugin.

- **Find evidence** has Analyst look in your project's files and on the web for facts that tell the answers apart, each with its source and the source's own words. Web search needs a search key in Teammates; without one, Analyst can still open pages it knows and read your project. It reads project files as they were last committed.
- **Challenge the answer** has it try to prove the favored answer wrong, starting with the requirements it has to meet, in a conversation that hasn't seen the search, so it doesn't defend its own work.

Analyst can add answers, evidence and doubts. Setting evidence aside and deciding stay with you. Chief of Staff knows about Analyst, and can hand it a question from the chat.

How strong a piece of evidence is, what it says about an answer and whether it rules one out are judgments, Analyst's too. The words Analyst quotes are looked up in the file or page it opened, and the board shows them as they stand there, with the lines around them and the headings they come under. “…” marks where something is left out. Evidence without such words is marked **Not confirmed**, and can't rule an answer out. Whether the words prove the point, or are a requirement of yours, is not checked. Read the sources before you rely on it.

The board holds 20 questions, each with 5 answers and 30 pieces of evidence.

## Remove it

**Settings**, **Plugins**, **Remove**. Analyst goes with it. Your questions stay in the app's own store, and nothing shows them.
