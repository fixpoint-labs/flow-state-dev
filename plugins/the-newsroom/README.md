# The Newsroom

Paste an email, a release note or a post, and get it back with every claim looked up. What was wrong is corrected and marked, with the reason and the source's own words. Or say what you need and have it written from the sources.

![A customer email that was checked: the corrected words are marked, and a claim nothing backs is listed for you to settle](./screenshot.png)

## Try it in two minutes

1. Pack it:

   ```bash
   cd packages/teammates
   node bin/teammates.mjs pack ../../plugins/the-newsroom --out /tmp
   ```

   In Teammates, open **Settings**, then **Plugins**, add `/tmp/the-newsroom-1.0.0.fsd-plugin`, approve it and restart Teammates.

2. Open **The Newsroom** in the sidebar. A labelled sample shows an email with two mistakes. Press **See it fixed**.
3. Paste something you are about to send, with a wrong number or date in it. Say where the facts are, such as `CHANGELOG.md`, and press **Check it**.
4. When it is finished, look at the marked changes, then press **Copy**, or **Copy with sources** for whoever has to approve it. **Ask for a change** sends it back.

**Write it for me** takes a request instead, such as "Release notes for 2.3, from the changelog".

## How it works

- **Five teammates have a desk each**: pitch, report, write, fact-check and copy-edit. Your own draft skips the pitch, and reaches the writer only when something in it is wrong.
- **Your words stay yours.** The teammates are told to correct only what a source contradicts. The marks compare the result with what you pasted, so any other change shows too.
- **Nothing is quietly accepted.** A claim that no source backs stays in your draft and is listed above it for you to settle.
- **Any desk can send a text back**, with the exact words that are wrong and the reason. Words that aren't in the draft are refused. After three times it goes on, and what isn't settled is listed.
- **"Checked" is the fact-checker's word.** The quote from the source is what it copied, so you can compare it with the source yourself.
- **It moves while Teammates is open in a window.** Close them all and it waits. After a crash in the middle of a teammate's work, going on can take a minute and a half.
- A teammate that ends without handing the text on is reminded once. Then the text says so, with **Try again**.

It reads files in your project and web pages. It keeps 12 texts of up to 8,000 characters, with three under way at once. Bold is dropped, lists and subheadings stay. Nothing is published or sent anywhere.

## Take it out

Remove it in **Settings**, then **Plugins**, and restart. It leaves no routines or tasks behind.
