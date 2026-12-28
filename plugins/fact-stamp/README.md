# Fact Stamp

Check a draft before it goes out. Every claim in it is matched, word for word, to a sentence in your notes, your project or on the web. You see what is wrong, what nothing confirms, and what to say instead.

![A follow-up email with two claims checked, one disputed with the sentence that says otherwise, and one without a source](screenshot.png)

Use it for a summary against the meeting transcript, an email against the call notes, release notes against the project, or a post against the web.

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/fact-stamp --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/fact-stamp-1.2.0.fsd-plugin`, approve it and restart.
3. Open **Fact Stamp** from its tab on the left rail. The sample shows a finished check. Press **Use this and check again**.
4. Paste a summary you wrote, with one number changed. Choose **A source of yours**, paste the notes or open a text file, and press **Check this draft**.

Under a teammate's reply, **Check the facts** checks that reply against the web and the project.

## Working through a draft

- **Checked:** the source says the same. **Disputed:** it says something that can't be true if the claim is. **No source:** nothing found settles it. You see the closest sentence when there was one.
- For a disputed claim, use the suggested correction, which changes only the wrong words and shows which, write your own, or keep it as it is. New words are checked again, and only those. With several suggestions waiting, one press uses them all. **Show changes** marks what changed in the draft.
- A checked claim can be reworded too. **Stop** ends a check and keeps what it found.
- **Keep as is** is for what you know and the source doesn't. You can note what it rests on. It is never shown as checked.
- **Copy with sources** copies the draft with a number after each checked claim, the sentence behind it, and a list of every claim that isn't confirmed.

## How far to trust it

- **Checker** looks for a sentence. The plugin refuses any that isn't, word for word, in your source, or on a page or in a file Checker opened for this draft.
- A second model then reads that sentence where it stands and decides between checked and disputed. The draft names it. When you send a reply, it is another model than the one the reply was written on, unless your team uses only one or the app doesn't know which wrote it.
- Both models are your team's, chosen in **Settings**. A new team often has just one, and the draft then says so. To add a second, choose another model for **Small helper jobs**, or else for **Hard questions**, and restart. It counts for drafts you send after that.
- **No source** is Checker's own word. Without a source of yours, it has to have looked for that claim first.
- A claim is as right as its source. Checker picks which claims to check, and the ones it left out aren't underlined.
- Web search needs a search key in Teammates. Without one, Checker opens pages it knows and looks articles up on Wikipedia.

A draft can have 12,000 characters and 20 checked claims, a source 40,000 characters. The last 8 drafts are listed. Drafts and sources go to the models your Teammates uses, and a web check also puts words from the claims into searches and addresses, so give a private draft a source of its own. **Remove** takes a draft off the list. Checker's conversation about it, with the text, stays in the app.

## Remove it

**Settings**, **Plugins**, **Remove**. Your drafts stay in the app's own store and nothing shows them.
