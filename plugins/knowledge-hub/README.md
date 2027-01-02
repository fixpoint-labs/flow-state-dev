# Knowledge Hub

A living wiki of what you decide, want and learn. It fills itself as you work, every teammate knows what it covers and asks it for the rest, and a map shows how it all hangs together.

![Knowledge Hub](screenshot.png)

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/knowledge-hub --out /tmp`
2. In Workstation, open **Plugins** on the left rail, press **Install plugin**, choose `/tmp/knowledge-hub-1.0.0.fsd-plugin`, then **Approve and restart**.
3. Press **Knowledge Hub** on the left rail, then **Show me a sample**, and open **Map**. The first thing you keep takes the sample's place.

## What it does

- **Listens.** When a turn in a conversation or a task ends, it is written down. Once an hour a model is asked about each by itself: is any of this worth finding again in a month? Most isn't, and is forgotten. What you said and what a teammate said are kept apart. You can also write something down, or keep a reply with the button on it.
- **Files.** Once a day, every hour, or when you press **File now**, the Librarian reads what was kept, adds to the notes there are, starts new ones, and sets aside what nobody will look up again, with the reason. What you said and what a teammate passed on of it go in one note. What couldn't be filed keeps waiting.
- **Tells your team what it covers.** Each teammate starts with a short list of topics and note titles, and asks the Librarian (`knowledge-hub.librarian`) for the rest. It answers with the notes that fit, whose word each is, and what they lead to, with no model. **Settings** shows the exact text they get.
- **Talks with you.** Beside the page is one ongoing conversation with the Librarian. Ask why you decided something and it looks that up, answers from your notes alone, and gives a button to each note it names. With a note open, your question is about that note, unless you press ×. Tell it something new and it keeps your message in the inbox, word for word. It can't change or delete a note.
- **Comes along into any conversation.** Type `@` and a note's name, or press **Use in a conversation** on the note. The teammate gets the note's text as it is then, and your message keeps a link to it.
- **Draws the map.** Once a day, or when you press **Update now**, new and changed notes are put under topics and linked, with a few words on why. Two notes on one subject are joined when the Librarian wrote both. When you wrote in either, you are asked.
- **Notes.** Each shows what it was made from, what it leads to and its last ten versions. You can edit, restore, join and delete them. When you change a note while the Librarian writes in it, your text stays and the new captures go under it.
- **To do.** What you said should be done, with the teammate who fits it best. Nothing starts until you press **Hand over**. The result comes back to the inbox.
- **Files and other programs.** Notes go out as a zip of Markdown files and come in the same way. In a Workstation that serves plugins over MCP, Claude, Cursor and others can keep things here and look them up.

## What it trusts

- Text on a web page can reach a teammate's answer, and from there the hub. So each exchange is judged alone, and one that tries to steer whoever reads it is set aside, where you can see it.
- What you said and what teammates or programs said are sorted and mapped apart. A note or topic that got its name from theirs isn't named to the team, also when something of yours joins it, until you edit the note or press **It's right**. Nothing a teammate said becomes something to do.
- A reply you keep with the button counts as yours, because you chose it.
- Tasks and turns that Workstation marks as started by someone outside your team aren't listened to.
- An exchange with what looks like a password or a key is never kept or sent to be judged. This goes by common patterns, so it can miss one.
- What a plugin's page sends to a teammate on your behalf counts as said by you, because Workstation doesn't tell the two apart.
- A model makes these judgements, and it can be wrong. Every note shows the words it came from.

## What it costs

- **Listening** asks Workstation's evaluation model (`typesafe-ai/jev`), when it is on in your list of models and there is a Vercel AI Gateway key. Otherwise it asks your model for small jobs. It asks once for each exchange, at most 200 a day, with up to 8,000 characters of each side. Short and trivial exchanges are dropped first, by code.
- **Filing** uses your team's model: once to sort up to 40 captures, once more when both you and your team left some, and once for each note it changes. It gets those captures, short lines about up to 60 notes, your teammates' names and descriptions, and the text of each note it changes.
- **The conversation** uses your team's model for each answer: once, and once more each time it looks something up or keeps what you said. It gets your last 30 messages with it, the topics and titles, the note you have open, and the notes it finds, up to 4,000 characters of each. What a teammate asks is still answered with no model.
- **The map** uses your model for synthesis: one call for each 60 new or changed notes, yours and your team's apart, with titles and short descriptions only.
- **Each teammate's turn** is longer by the list of topics, at most about 3,000 characters.
- Listening and the list can each be turned off in **Settings**. With filing set to "Only when I ask", the map waits for you too.

## Good to know

- A capture holds 20,000 characters and a note 40,000. The hub holds 5,000 captures and 2,000 notes.
- A note over 12,000 characters isn't rewritten. New captures go under it as they are.
- Search looks for words, not meanings.
- Coding agents don't get the list of topics. The teammate who hands them work does.
- Text you delete here can still be in Workstation's own record of past requests.

## Remove it

**Plugins → Knowledge Hub → Remove**. Notes stay in Workstation's data and are there again if you add it back.
