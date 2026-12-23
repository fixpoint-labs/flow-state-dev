# Soundscape

Your team's work as quiet sound. Each teammate at work has a short tune. When something is stuck, its tune stops before the last note and everything around it goes quiet, so you hear it with your eyes closed.

![A stuck tune, missing its last note](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/soundscape --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/soundscape-1.0.0.fsd-plugin`, approve it and restart.
3. Turn your sound on. Press **Soundscape** in the sidebar, then **Hear a sample**, and close your eyes. One teammate finishes after 5 seconds, and one gets stuck after 9.
4. Press **Answer Writer** and hear the last note land. **Play my own team** goes on with the real thing.

## What you hear

| Sound | It means |
| --- | --- |
| A tune of five notes | Someone is working, on a task or on a reply to you. Each teammate has their own tune. |
| A chime | A task or a reply is finished. |
| A tune without its last note, then quiet | Something waits on you, or a task failed in the last 12 hours. It comes back every 12 seconds, later every 20. |
| The last note alone | What was stuck goes on. |
| A slow, warm chord and no tune | Nobody is working. |

The picture shows the same: a bar is a note, its height is the pitch, and the missing note is an outline. Mute keeps the picture running.

- It is off until you press Play, also after a reload. Browsers don't let a page start sound by itself.
- It keeps playing when you close the sheet. Only one window plays at a time.
- You can answer a teammate's question in the sheet. **Stop hearing this** leaves one thing out until something new holds it.
- It plays the first 4 pieces of work, stuck ones first, and never more than about a note a second.

Volume, mute and what you left out are kept in this browser. Nothing is stored on the server, and no teammate gets a new tool.

## Remove it

**Settings**, **Plugins**, **Remove**. The sound stops and nothing is left running.
