# Time Machine

Drag a slider back through the last 30 days and see your team's work, your decisions and the open questions as they stood that day. When a task fails, follow it back to what you said before it.

![December 6, the day the backup was skipped, with the failure it came before](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/time-machine --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/time-machine-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Time Machine** in the sidebar. A sample month is open. Press **Follow it back** and land on the day the backup was skipped, eight days before the customer list was lost.
4. Press **Now**, then drag the handle back onto the leftmost diamond: the same card opens under your hand. **Remove sample** takes the sample away, and your own history replaces it once a teammate has work.

## Where the past comes from

- Your conversations already record each step of a task, each question and each answer, with its time. Time Machine reads those. So it goes back to before you added it.
- It shows only what was recorded. A deleted conversation takes its part with it, and two steps inside one turn can show as one. It reads your 5,000 most recently used conversations.
- "Decided" means your own words: answers to questions, a yes or a no to a request, and what you told a teammate while it worked. Nothing is guessed from other messages.
- **Follow it back** goes to your last answer in the same task, or in the task it was part of. If there is none, it goes to the message that started the task. That is what came before, which isn't always the cause, so **Choose something else** lets you link the message that was. Your links are the only thing the plugin stores.
- A try that failed and was taken up again by itself shows as "try 2", not as a failure.

## Keyboard

On the slider: left and right go to the previous or next change, Page Down and Page Up move a day, Home and End go to the first day and to now. Esc drops a drag.

## Remove it

**Settings**, **Plugins**, **Remove**. Your work and conversations aren't touched. The links you made stay in the app's own store, and nothing shows them.
