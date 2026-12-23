# Follow-ups

Paste your meeting notes. Follow-ups finds who promised what and by when, keeps it on one list, and tells you when later notes say it's done.

![Follow-ups as a page of its own: the list, and beside it what today's notes say about it](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/follow-ups --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/follow-ups-1.0.0.fsd-plugin`, approve it and restart.
3. Open **Follow-ups** on the left (a page, or a sheet where Teammates has no pages), then **Show me a sample**. Today's notes say Dana's numbers went out: press **Close it**.
4. Remove the sample. Paste notes of your own, give your name as the notes write it, and press **Find follow-ups**.

## What it does

- **Reads** notes, transcripts and emails, pasted or from a `.txt`, `.md`, `.vtt` or `.srt` file, up to 100,000 characters. The button **Find follow-ups** under a teammate's reply puts that reply in the paste box.
- **Asks you first.** Nothing joins your list, moves or closes until you say yes. A change shows the old sentence beside the new one.
- **Shows the words.** Every promise, date and change must stand in your notes, or it is left out, and the screen says how many were.
- **Sorts** by late, next 7 days, later and no date, for what you owe, what others owe, what has no owner, or one name.
- **Writes the nudge.** One message for everything a person owes you, to copy or open in your email. It sends nothing itself.
- **Reads a growing document once.** Paste the whole thing again and only the new part counts. Three lines in a row that match earlier notes count as old, so a single repeated line is read again.
- **Undoes the last thing** you closed, moved, added or skipped. A search box appears once the list is long.

## Good to know

- A model on your server's own keys reads the notes. It has no tools, so nothing in the notes can make it act.
- It can miss a promise, or take one that wasn't meant. The sentence beside each one is there to check.
- Notes can only change promises made on or before their own day, so set **Held on** when you paste late.
- Teammates can't see your list, and nothing reminds you by itself: open it to see what is late. Where Teammates has pages, its tab counts what waits for your yes.
- It holds 600 promises and 300 meetings.

## Take it with you, or remove it

**Notes and export** copies the open list, downloads everything as CSV, and deletes one meeting's notes, closed promises or everything. To remove the plugin, use **Settings**, **Plugins**, **Remove**. What you saved stays in the app's own store and nothing shows it, so press **Delete everything** first if you want it off the list. The app also keeps its own log of past requests, with the notes you pasted, and a plugin can't clear that.
