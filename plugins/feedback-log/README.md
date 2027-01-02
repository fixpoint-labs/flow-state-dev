# Feedback Log

Keeps what customers ask for, in their own words, and counts how many of them want each thing. Paste call notes or load a CSV of tickets. A model finds the requests and suggests a theme for each, and nothing counts until you accept it. When a release is out, it shows which themes the notes answer and drafts a reply for each customer who waited.

![Feedback Log](screenshot.png)

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/feedback-log --out /tmp`
2. In Workstation, open **Plugins** at the bottom of the left rail and press **Install plugin**. Choose `/tmp/feedback-log-1.0.0.fsd-plugin`, then press **Approve and restart**.
3. Open **Feedback Log** on the left and press **Show me a sample**. Five requests wait in **Review**: press **Accept all 5** and see the counts move.
4. Open **Releases** and press **Version 3.9**. It answers two themes, each with the line that says so, and only mentions a third under "Coming in spring". Press **Mark 2 as shipped**, then **Write to 6 customers**.
5. Press **Remove sample**, then **Add feedback**, and paste notes of your own.

Reading, checking a release and drafting replies need a model, and use the one your team runs on. The rest works without one.

## What to rely on

- **The words are real.** A quote that doesn't stand in the text you added is dropped, and the source says how many were. Press a quote's source to see it in place.
- **Each customer counts once per theme.** "Acme, Inc." and "ACME" are one customer. Two people called Sam are not: when it can't be sure, it shows them as possible doubles and you decide. Requests with no name are listed apart from the count.
- **The same file twice changes nothing.** Rows that are in the log already are skipped and not read again.
- **You can take it back.** Accepting, moving, merging and shipping have Undo, and merged themes and customers can be split again.
- **A release proves itself.** Checking release notes changes nothing: you mark what has shipped. You see the whole line of the notes and the heading it stands under, so a plan can't pass for a feature. Notes that aren't out yet can be checked too.
- **One reply per customer**, about everything of theirs that shipped. You change it, copy it and send it yourself, then mark them as told. A theme that ships keeps showing who asks for it again.
- **Take it with you.** Download every request as CSV, or copy themes as Markdown.

In a teammate's reply, the quote icon, **Add to Feedback Log**, takes in the feedback it reports.

## Ask Chief of Staff

- **"Log this feedback from Acme: …"** Chief of Staff passes the text on. It is kept as **Passed on by a teammate**, read like any other, and waits in **Review**. It can hand over another teammate's findings the same way.
- **"What are people saying about exports?"** It answers from the log: how many customers want each theme, with a few of their quotes and names. It sees only what you accepted, plus how many more wait for you. The counts come from the log, not from a model.

Customers' words reach Chief of Staff marked as quotes, never as something you said. It can't accept, change or remove anything in the log.

## Limits

- 1,000 rows or 400,000 characters at a time, 5,000 requests, 300 themes and the last 50 releases in all. Release notes can hold 20,000 characters.
- The log is yours alone. Other people on the same Workstation have their own.
- A date like 03/04/2026 can be read two ways. When nothing else in the file settles it, the row is kept without a date and left out of the 30-day count.
- It uses the **Model** chosen in Settings. A small model can miss requests or split a theme in two.
- Chief of Staff types a text again to pass it on, so a long one may not arrive word for word. For exact quotes, paste it into the log yourself.
- It drafts replies but sends nothing, and it doesn't file tasks. You can link a theme to one.

## Remove it

Open **Plugins**, press the **⋯** beside Feedback Log and choose **Remove**, then restart. Removing a source inside the log deletes its text and its requests from the log. Workstation still keeps its own history of what was sent to it.
