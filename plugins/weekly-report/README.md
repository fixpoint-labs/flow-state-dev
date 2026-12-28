# Weekly Report

Drafts your weekly status report from what your team really did, and starts each one with what became of the things you promised in the last.

![A drafted report: what was promised last week with an outcome for each, then finished work, each line with the task it comes from](screenshot.png)

## What it's for

- **The update you owe someone every Friday.** Press **Draft the report**. Finished work, failures, your decisions and open questions are already there, at most ten lines.
- **"Didn't you say that would be done by now?"** What you put under **Next** comes back at the top of the next report as done, not yet or dropped. A promise tied to a task is answered by its record. You answer the others before you can approve. What isn't done yet is carried over by itself, with the reason if you give one, and it says how long ago you first promised it.
- **"Where does that come from?"** Every line says when it happened and quotes the task it rests on. Press it for the task, its result and the date.

You edit it like a document, approve it, and press **Copy**. It pastes with its headings into mail or a document, and **Copy Markdown** is there for everything else. Nothing is sent anywhere.

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/weekly-report --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/weekly-report-1.1.0.fsd-plugin`, approve it and restart.
3. Press **Weekly Report** on the left rail, then **Show me a sample**. Press **Approve**: it stops, because one promise has no answer yet. Answer it, and approve again.
4. **Remove sample**. If a teammate has finished anything this week, press **Draft the report** for your own. If not, start a blank one.
5. In any conversation, press **Add to weekly report** under a reply worth passing on.

## How the draft is made

- **What happened comes from the record, not from a model.** Your conversations keep each task's steps with their times. Finished means the task finished in this report's time. A failure that was redone and finished isn't listed.
- **A model only shortens the words.** It gets the records and no tools. Its wording is kept only if the words it quotes and every number and amount in it are in the record. Otherwise the line is the task's own title. Without a model key you get the titles, and the report says so. It uses the model your team runs on, chosen in **Settings**, with one call for each draft.
- **It says when "finished" may not mean done.** If a result says something like "I have no access to that", the line is marked **Check this**. A model decides that, so read the results that matter to you.
- **Nothing is dropped in silence.** What didn't make the ten lines is under **Left out**, with a button to add it.
- **A skipped week isn't lost.** A report covers the time since the last one you approved, up to two weeks before its own. After a longer gap it covers its own week, and you can draft the two before it first.
- **One draft at a time.** A new one has to wait until the last is approved or discarded, or its promises would be followed up by nobody.
- **It never writes over you.** Once a report is drafted, only you change it. If a save fails, your words stay on the page until it works. A line whose task has moved on since says so.

## What it can't see

Work that never became a task: add those lines yourself, or keep the reply. A deleted conversation takes its part of the record with it, but reports you made keep their copy.

## Remove it

**Settings**, **Plugins**, **Remove**. Your work and conversations aren't touched. The reports stay in the app's own store, and nothing shows them, so copy the ones you want to keep first.
