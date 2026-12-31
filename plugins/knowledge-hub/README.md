# Knowledge Hub

Put a thought, a decision or a goal down as it comes up, in your own words. The Librarian files what you kept into notes, your team looks things up in them, and what needs doing waits for you to hand over.

![Knowledge Hub](screenshot.png)

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/knowledge-hub --out /tmp`
2. In Workstation, open **Plugins** on the left rail, press **Install plugin**, choose `/tmp/knowledge-hub-1.0.0.fsd-plugin`, then **Approve and restart**.
3. Press **Knowledge Hub** on the left rail, then **Show me a sample**. The first thing you keep takes the sample's place.

## What it does

- **Inbox.** What you write there, the replies you keep with the button under them, and what a teammate passes on. Everything stays word for word.
- **Filing.** Press **File now**, or have it done every hour or once a day. The Librarian reads what waits together, adds to the notes there are, starts new ones, and sets aside what nobody will look up again, with the reason. What couldn't be filed keeps waiting.
- **Notes.** Each shows the captures it was made from, related notes and its last ten versions. You can edit, restore, join and delete them. When you change a note while the Librarian writes in it, your text stays and the new captures go under it.
- **To do.** What you said should be done, with the teammate who fits it best. Nothing starts until you press **Hand over**. The result comes back to the inbox.
- **Your team.** Any teammate can tell the Librarian (`knowledge-hub.librarian`) something to keep, or ask it what you know. It answers with the notes that fit, with no model.
- **Files.** Notes go out as a zip of Markdown files and come in the same way.
- **Other programs.** In a Workstation that serves plugins over MCP, Claude, Cursor and others can keep things here and look them up. **Import and connect** shows how, or says that yours doesn't.

## Good to know

- Filing sends the waiting captures, short lines about up to 60 notes, your teammates' names and descriptions, and the text of each note it changes to your team's model. Nothing else uses a model.
- A capture holds 20,000 characters and a note 40,000. The hub holds 5,000 captures and 2,000 notes.
- A note over 12,000 characters isn't rewritten. New captures go under it as they are.
- Search looks for words, not meanings.
- Text you delete here can still be in Workstation's own record of past requests.

## Remove it

**Plugins → Knowledge Hub → Remove**. Notes stay in Workstation's data and are there again if you add it back.
