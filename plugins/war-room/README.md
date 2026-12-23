# War Room

Say what's broken, paste the error or the log you have, and three teammates each check a different cause. You see what they found and where, rule causes out, and call the one it was. The timeline and the postmortem are written from the record while you work.

![A closed room: the cause that was called, the postmortem and the timeline](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/war-room --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/war-room-1.0.0.fsd-plugin`, approve it and restart.
3. Open **War Room**: its tab on the left rail, or its row in the sidebar on a Teammates without plugin pages. **Show me a sample** plays a made-up incident in about twelve seconds.
4. Type what's broken in your project, paste an error or a log, and press **Open the room**. Or tell Chief of Staff, "Checkout is down."
5. When a theory holds up, press **Call it the cause**. The postmortem is there. **Copy as text** takes it with you. Before that, **Copy status update** gives you a few lines for whoever is waiting.

## How it works

- **Incident Lead** takes a short look at what you pasted and at the project, picks three rival causes and gives each to a teammate, as a task. It can hand work to these three only. **Tracer** follows what fails through the code. **Digger** goes through logs, data and settings. **Lookout** checks the services outside.
- They can read the project's files, including log files in it, and public web pages. They can't run anything or see live systems, so add what you know to the timeline, or paste a log, an error or the output of `git log -p -3`: all of them read it. A room takes five pasted texts of up to 20,000 characters. They go to the AI model, so take passwords and keys out first. Web search needs a search key in Teammates.
- A teammate can only settle its own theory, and only after it logged something it found, with the source. Finding nothing doesn't rule a theory out. If it finds the real cause while striking its own theory, the card says what it points to.
- When only you can know something, the teammate asks on its card and goes on once you answer.
- You decide the cause. You can also rule a theory out, put it back, or add your own.
- The postmortem is put together from the timeline, not written by a model. You add what fixed it and what you'll change.
- When every theory is out, press **Check that** on a card that points to a cause, and its teammate takes it as a new theory. Or press **Ask for new theories**. The next ones start from what was found.
- Close a room and reopen it days later: the same timeline goes on.

One room is open at a time. War Room keeps 12 rooms, each with up to 6 theories.

## Remove it

Close the open room first, so nobody keeps working on it. Then **Settings**, **Plugins**, **Remove**. Your rooms stay in the app's own store and nothing shows them.
