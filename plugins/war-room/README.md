# War Room

Say what's broken and a room opens. Three teammates each take a rival theory and try to knock it down. Theories get struck out one by one while the timeline writes itself, and the postmortem is ready when you call the cause.

![Two theories struck out and one called the cause](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/war-room --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/war-room-1.0.0.fsd-plugin`, approve it and restart.
3. Press **War Room** in the sidebar. A sample incident plays by itself in about twelve seconds.
4. Type what's broken in your project and press **Open the room**. Or tell Chief of Staff, "Checkout is down."
5. When a theory holds up, press **Call it the cause**. The postmortem is there. **Copy as text** takes it with you.

## How it works

- Chief of Staff picks three rival theories and gives each to a teammate, as a task. **Tracer** follows what fails through the code. **Digger** goes through logs, data and settings. **Lookout** checks the services outside.
- They can read the project's files, including log files in it, and public web pages. They can't run anything or see live systems, so add what you know to the timeline: all of them read it. Web search needs a search key in Teammates.
- A teammate can only settle its own theory, and only after it logged something it found, with the source. Finding nothing doesn't rule a theory out. If it finds the real cause while striking its own theory, the card says what it points to.
- When only you can know something, the teammate asks on its card and goes on once you answer.
- You decide the cause. You can also rule a theory out, put it back, or add your own.
- The postmortem is put together from the timeline, not written by a model. You add what fixed it and what you'll change.
- When every theory is out, press **Check that** on a card that points to a cause, and its teammate takes it as a new theory. Or press **Ask for new theories**. Chief of Staff starts from what was found.
- Close a room and reopen it days later: the same timeline goes on.

One room is open at a time. War Room keeps 12 rooms, each with up to 6 theories.

## Remove it

Close the open room first, so nobody keeps working on it. Then **Settings**, **Plugins**, **Remove**. Your rooms stay in the app's own store and nothing shows them.
