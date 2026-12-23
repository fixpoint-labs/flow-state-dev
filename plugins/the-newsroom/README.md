# The Newsroom

Send in a tip and get back a story that was checked. Five teammates take it desk by desk: pitch, report, write, fact-check and copy-edit. Any of them can send it back, and the reason stays on the story.

![The fact-checker has sent a story back to the reporter: a red loop on the route, the reason, and the words underlined in the draft](./screenshot.png)

## Try it in two minutes

1. Pack and add it, then restart Teammates:

   ```bash
   cd packages/teammates
   pnpm exec tsx cli/bin.ts pack ../../plugins/the-newsroom --out /tmp
   pnpm exec tsx cli/bin.ts add /tmp/the-newsroom-1.0.0.fsd-plugin
   ```

2. Open **The Newsroom** in the sidebar. A labelled sample plays: the fact-checker sends the story back. Press **See how it was fixed**.
3. Type a tip about something in your project, such as "What changed in this project this month, about 100 words for the team newsletter", and press **Send it in**.
4. Watch it go from desk to desk. When it is finished, press **Copy the story**, or **Ask for a change** to send it back yourself.

A real story goes back only when something is wrong. Many go straight through.

## How it works

- **Each teammate has its own desk's tools**, and they work only while the story is there.
- **Sending back takes a reason and the exact words of the draft it is about.** Words that aren't in the draft are refused. The desk that gets it back has to say what it did.
- **Teammates can send one story back three times.** After that they hand it on, and what isn't settled is listed above the finished story.
- **Every fact has a source and a verdict** from the fact-checker. A fact it couldn't confirm is marked.
- **A story moves while Teammates is open in a window.** Close them all and it waits, then goes on when you open one.
- A teammate that ends without handing the story on is reminded once. Then the story says so, with **Try again**.

It keeps 12 stories, with three under way at once. Nothing is published or sent anywhere.

## Take it out

Remove it in Plugin Manager. It leaves no routines or tasks behind.
