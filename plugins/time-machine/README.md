# Time Machine

See what your team decided, finished and failed since any day, find when something was decided, and go back to how things stood then.

![What changed in the last seven days: one failed task with the answer given before it, what was decided, and what finished](screenshot.png)

## What it's for

- **A stand-up or a weekly review.** Pick **Yesterday** or **7 days**, read what changed, and press **Copy as an update** to paste it into a message or a document. The copy also lists what is under way and what waits on you.
- **"When did we decide that?"** Type a word or two. It searches your messages, your answers, open questions and tasks of the last 30 days, and each match opens the day it happened.
- **"Why did this fail?"** Each failed task shows what you last told the team before it. Press **Go to that day** to see everything that was open and under way at that moment.

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/time-machine --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/time-machine-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Time Machine** in the sidebar, or its tab on the left rail where Teammates gives plugins a page of their own. A sample month is open, with the last seven days listed. Press **Go to that day** under the failed task and land on the day the backup was skipped, eight days before the customer list was lost.
4. Search for `region`, or drag the handle to any day. **Remove sample** takes the sample away, and your own history replaces it once a teammate has work.

## Where the past comes from

- Your conversations already record each step of a task, each question and each answer, with its time. Time Machine reads those. So it goes back to before you added it.
- It shows only what was recorded. A deleted conversation takes its part with it, and two steps inside one turn can show as one. It reads your 5,000 most recently used conversations.
- "Decided" means your own words: answers to questions, a yes or a no to a request, a review's verdict, and what you told a teammate while it worked. Nothing is guessed from other messages. The search does cover those.
- What it shows before a failure is your last answer in the same task, or in the task it was part of. If there is none, it is the message that started the task. That is what came before, which isn't always the cause, so **Choose something else** lets you link the message that was. Your links are the only thing the plugin stores.
- A try that failed and was taken up again by itself shows as "try 2", not as a failure.

## Keyboard

On the slider: left and right go to the previous or next change, Page Down and Page Up move a day, Home and End go to the first day and to now. Esc drops a drag.

## Remove it

**Settings**, **Plugins**, **Remove**. Your work and conversations aren't touched. The links you made stay in the app's own store, and nothing shows them.
