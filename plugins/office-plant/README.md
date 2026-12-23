# Office Plant

A small plant in your sidebar. It grows when your team finishes work and droops when questions wait on you.

![The plant drooping under three questions, in the sidebar and up close](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/office-plant --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/office-plant-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Office Plant** in the sidebar, then **Try it with three questions**. Answer them and watch each leaf open. **End the sample** takes it away.
4. For the real thing, ask Chief of Staff to hand Writer a small task, and to have Writer put three questions to you first.

## How to read it

- **Drooping:** each question or approval that waits on you curls a leaf. Answer it in the plant's sheet or in its conversation, and the leaf opens. With three or more the stem hangs as low as it goes.
- **Leaves:** a sprout has 3. New ones open at 1, 4, 10, 25, 60 and 150 finished tasks.
- **Flowers:** one for each task finished today, up to five. They close while questions wait, and go at midnight.
- Hover over the plant, or move to it with the keyboard, and it says why it looks that way.

Failed and cancelled tasks change nothing. If you delete a conversation, the tasks it held no longer count, so the plant can get smaller.

A review or a form is answered in its conversation, not here. In a narrow window Teammates folds the sidebar away, so open it to see the plant.

The plant stores nothing of its own. It draws what Teammates already knows, so it is the same in every window and after a restart. An answer you have started to write is kept until you close the tab.

## Remove it

**Settings**, **Plugins**, **Remove**. Nothing is left behind.
