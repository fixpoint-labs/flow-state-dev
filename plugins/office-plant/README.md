# Office Plant

Your team's day on one screen: every question that waits on you from any teammate, what failed, what is under way, and what was finished. The small plant in your sidebar droops while questions wait, so you know when to look.

![Three questions to answer, a list of finished tasks, and the plant drooping in the sidebar](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/office-plant --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/office-plant-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Office Plant** in the sidebar, then **Try it with three questions** (offered until your team has finished a task). Answer them and watch each leaf open. **End the sample** takes it away.
4. For the real thing, ask Chief of Staff to hand Writer a small task, and to have Writer put three questions to you first.

## What it's for

- **Answer everything in one place.** A question stays in the conversation it came from, so with several teammates at work you would have to go and look. Here they are all in one list, oldest first, with how long each has waited and how many other tasks can't start until it is answered.
- **See what failed.** Tasks that failed in the last 7 days, with the reason. One goes from the list when it is tried again.
- **See what is under way,** and for how long.
- **Write your update.** Pick **Today**, **Yesterday** or **Last 7 days** and press **Copy update**. You get Markdown with what was finished and by whom, what failed, what is under way, and what waits on you. No model is used, so nothing in it is made up.

## How to read the plant

- **Drooping:** each question or approval that waits on you curls a leaf. Answer it here or in its conversation, and the leaf opens. With three or more the stem hangs as low as it goes.
- **Leaves:** a sprout has 3. New ones open at 1, 4, 10, 25, 60 and 150 finished tasks.
- **Flowers:** one for each task finished today, up to five. They close while questions wait, and go at midnight.
- Hover over the plant, or move to it with the keyboard, and it says why it looks that way.

Failed and cancelled tasks don't change the plant. If you delete a conversation, the tasks it held no longer count or show, so the plant can get smaller.

A review or a form is answered in its conversation, not here. In a narrow window Teammates folds the sidebar away, so open it to see the plant.

Where Teammates has room for a plugin's own page, this opens in the main area, with a tab on the left rail. Where it doesn't yet, it opens as a sheet over the conversation.

The plant stores nothing of its own. It shows what Teammates already knows, so it is the same in every window and after a restart. An answer you have started to write is kept until you close the tab.

## Remove it

**Settings**, **Plugins**, **Remove**. Nothing is left behind.
