# Focus Group

Keep what your customers ask for, in their own words, and check every release against it. Paste an email, call notes or reviews. Later, paste your release notes: Focus Group shows which requests they answer, which they only mention, which they skip, and which customers to tell.

![A release checked against five requests: three answered, each with the line of the notes that says so, one only mentioned, one not covered, and a button to tell four customers. The customers are made up.](screenshot.png)

- **Requests, not messages.** One paste can hold many messages. Each request is listed once, with everyone who wants it, how long they have waited and how many releases went by. When a later customer wants the same thing in other words, they join it.
- **Nothing is taken on a model's word.** A quote is kept only if it is really in what you pasted, and a request ships only if the release notes really have the line that says so. “Planned for spring” is a mention. If the match is wrong, one press reopens the request.
- **Check a draft before you ship it.** It changes nothing until you say it's out.
- **Tell the customers.** When something ships, you get one drafted reply per customer, about everything of theirs. You send them yourself.
- **Hand a request on.** Send any teammate the request, the quotes and the dates, and get a plan back. **Moderator**, a teammate, reads the whole list and says what to build next and why.

Reading feedback, checking a release and drafting replies take one short model call each, on GPT-6 Luna, Claude Haiku 5.5 or Gemini 3.8 Flash, whichever your server has a key for first. What you paste goes to that model.

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/teammates exec tsx cli/bin.ts pack ../../plugins/focus-group --out /tmp`
2. In Teammates, open **Settings → Plugins**, add `/tmp/focus-group-1.0.0.fsd-plugin`, approve it and restart.
3. Open **Focus Group** from its tab on the left (on a Teammates without pages, from its row in the sidebar), then **See it with sample data** and **Check a release**. The sample needs no model and stores nothing.
4. Remove the sample, paste a real customer email and press **Find requests**.
5. Press **Check a release** and paste your latest release notes.

## Good to know

- With pages, a request or release has its own address, so a link or a reload lands on it.
- It holds 200 requests and the last 24 releases. Each user of a server has their own.
- The counts are of the feedback you pasted, not of all your customers.

## Remove it

**Settings → Plugins → Remove**. Nothing keeps running. What you stored stays on the server; to delete it too, remove the requests and releases first.
