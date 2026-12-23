# Voice Print

Edit a few drafts and your teammates learn to write like you. Each draft is a line of sound with a spike for every edit. As the rules sink in, the line goes flat.

![Six drafts, from twelve edits to none](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/voice-print --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/voice-print-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Voice Print** in the sidebar. The sample shows six drafts. Press a line to see its edits, and a rule to see the edits behind it.
4. Say what you need written and press **Write a draft**. Edit it until it sounds like you, then press **Learn from … edits**.
5. Ask for another. It follows your rules. When a draft needs no edits, **Copy as a picture** gives you the lines and counts to share, with none of your words.
6. The sample goes away with your first draft. **Delete all rules and drafts** starts over.

You can also press **Edit as mine** under any longer reply in a conversation.

## How it works

- **An edit** is one changed passage inside a sentence, or a sentence added or taken out. Spaces don't count. The count is a comparison of the two texts, not a model's opinion.
- **A rule** comes from one model call that reads your edits. It is stored only with the edits it came from, and they are always shown under it. A correction of a fact teaches nothing.
- **Change** a rule in your own words, or **delete** it. A deleted rule isn't learned again.
- The switches under **rules learned** decide which teammates follow the rules, from their next message on. Writer does to begin with. They follow them in conversations and in tasks. The coding teammates can't.
- The rules are about wording. What you ask for in the moment comes first.

A draft asked for here is written in a conversation of its own, so what changes between drafts is the rules. Teammates may still remember other things about you on their own.

It holds 20 rules, and 40 drafts with the text of the newest 12.

## Remove it

**Settings**, **Plugins**, **Remove**. Teammates stop getting the rules at once after the restart. The rules and drafts stay in the app's own store, where nothing reads them. To delete them, press **Delete all rules and drafts** first.
