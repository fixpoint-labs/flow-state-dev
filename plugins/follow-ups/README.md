# Follow-ups

Paste your meeting notes. Follow-ups finds who promised what and by when, keeps it on one list, and tells you when later notes say it's done.

![Follow-ups as a page of its own: the list, and beside it what today's notes say about it](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/follow-ups --out /tmp`
2. In Workstation, open **Plugins** on the left, press **Install plugin**, choose `/tmp/follow-ups-1.5.0.fsd-plugin`, then **Approve and restart**.
3. Open **Follow-ups** on the left, then **Show me a sample**. Today's notes say Dana's numbers went out: press **Close it**.
4. Remove the sample. Paste notes of your own, give your name as the notes write it, and press **Find follow-ups**.

## What it does

- **Reads** notes, transcripts and emails, pasted or from a `.txt`, `.md`, `.vtt` or `.srt` file, up to 100,000 characters. The button **Find follow-ups** under a teammate's reply puts that reply in the paste box.
- **Asks you first.** Nothing joins your list, moves or closes until you say yes. A change shows the old sentence beside the new one.
- **Shows the words.** Every promise, date and change must stand in your notes, or it is left out, and the screen says how many were.
- **Sorts** by late, next 7 days, later and no date, for what you owe, what others owe, what has no owner, or one name.
- **Writes the nudge.** One message for everything a person owes you, to copy or open in your email. It sends nothing itself.
- **Reads a growing document once.** Paste the whole thing again and only the new part counts. Three lines in a row that match earlier notes count as old, so a single repeated line is read again.
- **Undoes the last thing** you closed, moved, added or skipped. A search box appears once the list is long.

## Through Chief of Staff

- **Ask it** "what is due?" or "what does Dana owe me?". It puts the question to Follow-ups and answers in the same turn. The list it gets is written by code, not by a model.
- **Give it notes.** Paste them in the conversation and ask it to keep track of them. It files them as a task, with the day of the meeting, and tells you what was found.
- **You still say yes.** What it brings in waits on the Follow-ups page like notes you paste. No teammate can add, move or close a promise.
- What comes out of notes is marked for Chief of Staff as other people's words, not as yours. A mark lowers the risk that a model follows a request planted in some notes. It doesn't rule it out.
- For long notes, paste them on the Follow-ups page. Chief of Staff types notes out again to send them, which is slow and can change a word.

## In My Work

With the My Work plugin (1.8.0 or newer), an open promise shows there under **Needs you** from the day it is due, yours and other people's. Press **Open** to see it here. Close it or move its date, and it goes. Follow-ups works the same without My Work.

## Good to know

- The model you picked for the team in **Settings** reads the notes. It has no tools, so nothing in the notes can make it act.
- It can miss a promise, or take one that wasn't meant. The sentence beside each one is there to check.
- Notes can only change promises made on or before their own day, so set **Held on** when you paste late.
- Any teammate that can ask another one a question can ask for your list. Nothing reminds you by itself: open it, or ask, to see what is late. Its tab on the left counts what waits for your yes.
- It holds 600 promises and 300 meetings.

## Take it with you, or remove it

**Notes and export** copies the open list, downloads everything as CSV, and deletes one meeting's notes, closed promises or everything. To remove the plugin, open **Plugins** and press **Remove**. What you saved stays in the app's own store and nothing shows it, so press **Delete everything** first if you want it off the list. The app also keeps its own log of past requests, with the notes you pasted, and a plugin can't clear that.
