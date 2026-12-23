# Rival Watch

Reads your rivals' pages every morning and tells you what changed: before and now, what it means, and what to do about it. One press hands that to Writer.

![Tallyfern dropped its free plan, before and now](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/rival-watch --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/rival-watch-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Rival Watch** in the sidebar. A sample of three made-up rivals is open. Press **Hand it to Writer**, then a mark in **History**. Nothing in the sample is sent.
4. Paste the address of a real rival's pricing page and press **Watch this page**. It shows what the page says now, and tells you when that changes.

## What counts as news

- The comparison is done by rules, so before and now are always the page's own words. A model writes the headline, says whether it matters, and suggests a response. It is a small one the server has a key for (GPT-6 Luna, Claude Haiku or Gemini Flash), or the one `TEAMMATES_MODEL` names. The model picked in Settings is out of a plugin's reach.
- Dates, counters that went up a little, lines that only moved, punctuation, and lines that keep coming and going are left out. **Small changes left out** lists each with the reason.
- A line with a price, a percentage, a limit or a plan is never left out by a rule, and a changed price is always news, whatever the model makes of it.
- An error page or a sign-in page is never news. When a page loses most of its text, you are asked first.
- "Found this morning" is when it was read. The slips show the time of both readings, because nobody can know the hour in between.

## Good to know

- Teammates has to be running for the morning check. A morning it missed is caught up within the hour once it is back.
- It checks after 8:00 in your time zone, for up to 10 pages, and keeps the last 120 changes. On a day with no news no model is called.
- It can't read pages behind a sign-in, or ones that only draw themselves in a browser. It says so when you add one. Ticks drawn as pictures are not seen, and of a very long page the first 2,000 lines are read.
- Only public web pages are read. The model that reads a page's text has no tools. Its suggestion comes from that text and goes out as your own words, so read it before you hand it over. Nothing else from the page is sent. **See the whole message** shows exactly what is.
- Only Writer can be handed a response, because Writer can't file tasks or change code. Writer can still open pages, read the project's files and save routines.
- On a server with several people, the morning check runs for the server's own user. Everyone else can press **Check now**.

## Remove it

**Settings**, **Plugins**, **Remove**. The morning check goes with it. Your history stays in the app's own store and nothing shows it.
