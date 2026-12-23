# Fact Stamp

Send it a draft. Every claim gets a stamp: **checked**, **disputed** or **no source**, and each checked or disputed one shows the sentence it rests on.

![A draft with four stamps, the third one red](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/fact-stamp --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/fact-stamp-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Fact Stamp** in the sidebar. A sample is stamped as you watch, and the third stamp comes down red. Press **Use this and check again**.
4. Paste a draft of your own, with one thing in it you know is wrong, and press **Check this draft**. Or press **Check the facts** under a teammate's reply.

## What a stamp means

- **Checked:** a page or a file says the same. **Disputed:** one says something that can't be true if the claim is. **No source:** nothing found settles it, which doesn't mean it's wrong.
- **Checker** looks on the web and in your project, and picks a sentence. The plugin refuses any sentence that isn't, word for word, on a page or in a file Checker opened for this draft.
- A second model then reads that sentence where it stands and decides between checked and disputed. It is never the one that wrote the reply you sent, unless your app can reach only one model. The draft names both.
- **No source** is Checker's own word, and it has to have looked for that claim first.
- The link under a stamp opens the page at that sentence, in browsers that can.
- One page agreeing is not proof. Open the source when it matters.

Web search needs a search key in Teammates. Without one, Checker opens pages it knows and looks articles up on Wikipedia.

It takes drafts of up to 6,000 characters, checks up to 12 claims in each, and keeps the last 8 drafts.

## Remove it

**Settings**, **Plugins**, **Remove**. Your drafts stay in the app's own store and nothing shows them.
