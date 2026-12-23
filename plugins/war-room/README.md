# War Room

Say what's broken and paste the error or the log you have. One teammate traces how it breaks through your code, others check that answer and its rivals, and you call the cause. The timeline, a status update and the postmortem come from the record while you work.

![A closed room: the cause that was called, the postmortem and the timeline](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/war-room --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/war-room-1.0.0.fsd-plugin`, approve it and restart.
3. Open **War Room**: its tab on the left rail, or its row in the sidebar on a Teammates without plugin pages. **Show me a sample** plays a made-up incident in about twelve seconds.
4. Type what's broken in your project, paste an error or a log, and press **Open the room**. Or tell Chief of Staff, "Checkout is down."
5. When a theory holds up, press **Call it the cause**. The postmortem is there. **Copy as text** takes it with you. Before that, **Copy status update** gives you a few lines for whoever is waiting.

## How it works

- **Incident Lead** follows the failing path through your project until it can say how it breaks. It puts that up as the first theory, with a rival for any other cause it saw signs of, three at most. It can hand work to three teammates only. **Tracer** checks a theory by following the code. **Digger** looks at settings, data and records. **Lookout** checks public pages about the services and packages outside.
- A teammate says **Holds up** or **Unlikely** about its own theory, only after it logged something it found, with the source. The card says how it breaks, with files and lines. Only you rule a theory out. They can be wrong both ways, so read the reason before you act on it.
- They see your project **as of its last commit**. Changes you haven't committed, and files git ignores, such as most logs, aren't there. Paste those, or the output of `git log -p -3`. A room takes five pasted texts of up to 20,000 characters. They go to the AI model, so take passwords and keys out first.
- They can't run anything or see live systems. Only Lookout opens web pages, and it has no tool that reads your project or what you pasted. That makes it harder for a planted line in a log to send your code out. Web search needs a search key in Teammates.
- Added something after a verdict? The card says it wasn't weighed. Press **Look again**.
- When only you can know something, the teammate asks on its card and goes on once you answer.
- You decide the cause. You can rule a theory out, put it back, or add your own.
- The postmortem is put together from the timeline, not written by a model. You add what fixed it and what you'll change.
- When nothing holds up, press **Check that** on a card that points to a cause, and its teammate takes it as a new theory. Or press **Ask for new theories**. The next ones start from what was found.
- Close a room and reopen it days later: the same timeline goes on.

One room is open at a time. War Room keeps 12 rooms, each with up to 6 theories.

## Remove it

Close the open room first, so nobody keeps working on it. Then **Settings**, **Plugins**, **Remove**. Your rooms stay in the app's own store and nothing shows them.
