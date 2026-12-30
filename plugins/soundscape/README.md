# Soundscape

Hear when your team's work finishes or needs you, without watching the screen. It is silent while work goes well. When something is stuck, you hear a short tune that stops before its last note, and it comes back until you sort it out. If you like sound while you work, turn on the music too.

![A stuck tune, missing its last note](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/soundscape --out /tmp`
2. In Workstation, open **Settings**, then **Plugins**. Add `/tmp/soundscape-1.4.0.fsd-plugin`, approve it and restart.
3. Turn your sound on. In the panel beside the conversation, pick **Soundscape**, the tab with a speaker, then **Hear a sample**, and close your eyes. One teammate finishes after 5 seconds, and one gets stuck after 9.
4. Press **Answer Writer** and hear the last note land. **Listen to my own team** goes on with the real thing.

## What you hear

| Sound | It means |
| --- | --- |
| A chime | A task or a reply is finished. |
| A tune without its last note | Something waits on you, or a task failed in the last 12 hours. Each teammate has their own tune. It comes back after 30 seconds, then after a minute, then every 2 minutes. |
| The last note alone | What was stuck goes on: you answered, or its question was called off. |

**With music** adds the work under way: a tune of five notes for each teammate at work, over slow, warm chords. A stuck tune then comes back every 12 seconds, later every 20, with quiet around it.

The picture shows the same: a bar is a note, its height is the pitch, and the missing note is an outline. Mute keeps the picture running.

- **What happened** lists what finished and what needed you while you listened or had the tab open, with the time and how long work waited on you. It is kept until you reload.
- It is off until you press Listen, also after a reload. Browsers don't let a page start sound by itself.
- Later, start and pause it with the button in its sidebar row. It goes on when you fold the panel or open another tab. Only one window sounds at a time.
- You can answer a teammate's question in the tab, beside your conversation. **Stop hearing this** leaves one thing out until something new holds it.
- It covers the first 4 pieces of work, stuck ones first. The music never has more than about a note a second.

Volume, mute, music and what you left out are kept in this browser. Nothing is stored on the server, and no teammate gets a new tool.

## Remove it

**Settings**, **Plugins**, **Remove**. The sound stops and nothing is left running.
