# Voice Print

A style guide learned from your own writing, that your teammates follow in everything they write for you.

![Checking a text against six rules](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/voice-print --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/voice-print-1.0.0.fsd-plugin`, approve it and restart.
3. Open **Voice Print** on the left. It is a page of its own where Teammates has pages, and a sheet where it doesn't. Paste an email or a memo you were happy with and press **Learn from it**. Each rule comes with the words of yours it was learned from. Press **Use all** for the ones you agree with.
4. Open **Check a text**, paste something that is about to go out, and check it. Accept or skip each suggestion, then copy the text.
5. Open **Drafts** and have something written. It follows your rules. Whatever you change in it teaches the next draft.

You can also press **Edit as mine** under any longer reply in a conversation.

## How it works

- **Learning** is one model call over your writing, or over your edits to a draft. A rule is stored only with a passage that is really in the text, or an edit you really made, and that is always shown under it. A correction of a fact teaches nothing. Rules are about how you say things, not what you say. Read them before you agree: a model wrote them.
- **Change** a rule in your own words, **delete** it, or **add** your own. A deleted rule isn't learned again.
- **Checking** is one model call that points at passages that break a rule. A suggestion is shown only when its passage is really in your text. Code, links, addresses and lines quoted with `>` are left alone, and so are words that stand in several places when it isn’t clear which are meant. The model can miss some, and nothing changes until you accept it.
- **Followed by** decides which teammates get the rules, from their next message on, in conversations and in tasks. Writer does to begin with. The coding teammates can't.
- **Nobody follows a learned rule until you say yes to it.** Rules you type or reword count at once. A learned rule can't hold a link or an address.
- Learning and checking run on a small OpenAI, Anthropic or Google model, whichever the app has a key for. Without one they say they couldn't finish.
- The rules are about wording. What you ask for in the moment comes first.
- **An edit** is one changed passage inside a sentence, or a sentence added or taken out. The count is a comparison of the two texts, not a model's opinion.
- **Copy as Markdown** gives you the guide to use anywhere else.

It holds 20 rules, and 40 drafts with the text of the newest 12. It reads and checks texts of up to 20,000 characters, and edits drafts of up to 12,000. It says so when one is longer. What you type in a draft is saved as you go, and held in your browser until it is.

## Remove it

**Settings**, **Plugins**, **Remove**. Teammates stop getting the rules at once after the restart. The rules and drafts stay in the app's own store, where nothing reads them. To delete them, press **Delete all rules and drafts** first.
