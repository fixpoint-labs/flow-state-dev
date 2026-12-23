# Feedback Log

Keeps what customers ask for, in their own words, and counts how many of them want each thing. Paste call notes or load a CSV of tickets. A model finds the requests and suggests a theme for each, and nothing counts until you accept it.

![Feedback Log](screenshot.png)

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/teammates exec tsx cli/bin.ts pack ../../plugins/feedback-log --out /tmp`
2. In Teammates, open **Settings → Plugins**, add `/tmp/feedback-log-1.0.0.fsd-plugin`, approve it and restart.
3. Open **Feedback Log** on the left and press **Show me a sample**. Five requests wait in **Review**: press **Accept all 5** and see the counts move.
4. Press **Remove sample**, then **Add feedback**, and paste notes of your own.

Reading needs a model key for OpenAI, Anthropic or Google, or for a gateway that serves them. The rest works without one.

## What to rely on

- **The words are real.** A quote that doesn't stand in the text you added is dropped, and the source says how many were. Press a quote's source to see it in place.
- **Each customer counts once per theme.** "Acme, Inc." and "ACME" are one customer. Two people called Sam are not: when it can't be sure, it shows them as possible doubles and you decide. Requests with no name are listed apart from the count.
- **The same file twice changes nothing.** Rows that are in the log already are skipped and not read again.
- **You can take it back.** Accepting, moving, merging and shipping have Undo, and merged themes and customers can be split again.
- **Shipped?** Mark the theme, and get the list of people to tell, with what each of them said. It also shows who asks again later.
- **Take it with you.** Download every request as CSV, or copy themes as Markdown.

Under a teammate's reply, **Add to Feedback Log** takes in the feedback it reports.

## Limits

- 1,000 rows or 400,000 characters at a time, 5,000 requests and 300 themes in all.
- The log is yours alone. Other people on the same Teammates have their own.
- A date like 03/04/2026 can be read two ways. When nothing else in the file settles it, the row is kept without a date and left out of the 30-day count.
- It picks a small model by the keys you have, not the one chosen in Settings.
- It doesn't write to customers, and it doesn't file tasks. You can link a theme to one.

## Remove it

**Settings → Plugins → Remove**. Removing a source inside the log deletes its text and its requests from the log. Teammates still keeps its own history of what was sent to it.
