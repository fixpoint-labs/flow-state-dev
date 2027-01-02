# Rival Watch

Checks your competitors' pages every morning and keeps a log of what changed: the text before and now, why it matters, and a suggested response Writer can draft.

Use it for the Monday meeting (filter to the last 7 days, **Copy as Markdown**), for a comparison sheet (**Export CSV**), or to look up when a competitor last moved a price.

![The log of changes, with one open: the page before and now](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/rival-watch --out /tmp`
2. In Workstation, open **Plugins** on the left rail and press **Install plugin**. Add `/tmp/rival-watch-1.0.0.fsd-plugin`, approve it and restart.
3. Open **Rival Watch**: its tab is on the left rail. A sample log of three made-up competitors is open. Open another change, filter by competitor, then press **Ask Writer for a draft**. Nothing in the sample is sent.
4. Paste the address of a real competitor's pricing page and press **Add page**. It shows what the page says now, and logs when that changes.

## Ask about it in a conversation

Ask Chief of Staff "what changed at Tallyfern?" or "did a competitor raise prices in December?". It puts the question to this plugin's own teammate and answers in the same turn.

- **The answer comes from your log**, put in words by code, with no model of its own. It has the changes with the text before and now, when each was found, and what the pages said when they were last read.
- **It only reads.** It adds no page, checks nothing and leaves your unseen count as it is. Those stay on the page.
- **You don't see this teammate in your list.** Everything you do yourself is on the page. The sample isn't in your log, so it is never told as news.
- What a page says is marked for the teammate who asks as other people's words, not yours, and the suggested response isn't passed on. A mark lowers the risk that a model follows a request planted on a page. It doesn't rule it out.

## What gets logged

- The comparison is done by rules, so before and now are always the page's own words. A model writes the title, says whether it matters, and suggests a response; the screen marks those as AI. A title with a number the page doesn't have is replaced by the page's own words. It runs on the model you chose for **Small helper jobs** in **Settings**. Left empty, that is a small model where a key reaches it, else the team's model.
- Dates, counters that moved a little, lines that only moved, punctuation, and lines that keep coming and going are left out. **Minor changes left out** lists each with the reason.
- A line with a price, a percentage, a limit or a plan is never left out by a rule, and a changed price is always logged, whatever the model makes of it.
- A price is compared with the price of the same plan, also when prices move to other plans. Prices that wait behind a monthly and yearly switch are read too.
- An error page or a sign-in page is never logged. When a page loses most of its text or all of its prices, or its address starts to lead to another page, you are asked first.
- The date is when the change was found. Before and now show the time of both readings, because nobody can know the hour in between.

## Good to know

- The log is on the left and the open change on the right. Each change has its own address, so a link, a reload and Back all land on it. The number on the tab counts changes you haven't seen and pages that need your answer.
- Workstation has to be running for the morning check. A morning it missed is caught up within the hour once it is back.
- It checks after 8:00 in your time zone, for up to 10 pages, and keeps the last 120 changes. On a day without changes no model is called.
- It can't read pages behind a sign-in, or ones that only draw themselves in a browser. It says so when you add one. Ticks drawn as pictures and prices that only a script fills in are not seen, and of a very long page the first 2,000 lines are read.
- Only public web pages are read. The model that reads a page's text has no tools. Its suggestion comes from that text and goes out as your own words, so read it before you hand it over. Nothing else from the page is sent. **See the whole message** shows exactly what is.
- Only Writer can be handed a response, because Writer can't file tasks or change code. Writer can still open pages, read the project's files and save routines.
- On a server with several people, the morning check runs for the server's own user. Everyone else can press **Check now**.

## Remove it

On **Plugins**, open Rival Watch and press **Remove**. The morning check and the teammate go with it. Your history stays in the app's own store and nothing shows it.
