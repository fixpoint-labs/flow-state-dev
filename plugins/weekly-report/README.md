# Weekly Report

What last week's merged pull requests changed, on one page you can read in two minutes.

![A sample report: the week as squares, one for each pull request, where the work went, and then what you can do now, what was broken and isn't, and what may surprise you](screenshot.png)

## What it's for

- **A week with more pull requests than you can read.** The report says what you can do now, what was broken and isn't, and what may surprise you.
- **"What kind of week was it?"** A figure on top has a square for each pull request, by day and by type, and shows where in the project the work went. Point at a square, an area or a line to see what belongs together.
- **"Is that true?"** Every line links to the pull requests it rests on.
- **"What isn't it telling me?"** Pull requests that no line mentions are listed under the report, by type. Nothing is left out without saying so.
- **"What is stuck?"** It ends with how many pull requests are open, how many are drafts, and the ones nobody touched for a week.

Last week's report is there when you open the page, and your past reports are in the list on the left. Press **Copy** if someone else needs it: it pastes with its headings and links. Nothing is sent anywhere, and nothing is written to GitHub.

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/weekly-report --out /tmp`
2. In Workstation, open **Plugins** on the left rail and press **Install plugin**. Add `/tmp/weekly-report-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Weekly Report** on the left rail, then **Show me a sample**. **Remove sample** takes you back.
4. Check the repository. It is filled in when your project's folder comes from GitHub. Press **Write last week's report**.
5. Press a number behind a line. It opens the pull request.
6. Pick another week in the list on the left. **Weeks without a report** has the ones you can still have written.

It needs a GitHub sign-in that can read the repository: `gh auth login`, or `GITHUB_TOKEN` in **Settings**.

## Ask about it in a conversation

Ask Chief of Staff "what changed last week?" or "was anything about receipts fixed in the week of December 14?". It puts the question to this plugin's own teammate and answers in the same turn.

- **The answer comes from your reports**, put in words by code, with no model of its own. It has the lines, the pull requests no line mentions, and what is stuck.
- **It writes no report.** When a week has none, it says so, and you press the button on the page.
- **You don't see this teammate in your list.** Everything you do yourself is on the page.
- What comes from pull requests is marked for the teammate who asks as other people's words, not yours. A mark lowers the risk that a model follows a request planted in a title. It doesn't rule it out.

## With the Artifacts plugin

When Artifacts is installed (a version that takes reports from another plugin), a report has a **Save to Artifacts** button. Use it for a week you want to restyle, export as a web page or PDF, or keep a version of. Nothing is saved there until you press it, and saving uses no model. The button then becomes **Open in Artifacts**. After **Write again** it offers to save once more, as a new version.

This page stays the home of all your reports, and always shows them as they were counted. A change made in Artifacts stays in Artifacts, and nobody checks the figures in it. Without Artifacts, everything else works the same.

## How a report is made

- **What counts.** Pull requests merged from Monday to Sunday, in your computer's time, that are now in the default branch. One merged into another branch counts once that branch is in. If it isn't yet, it is listed apart.
- **A model groups them and writes the lines.** It gets the titles and the start of each description, and no tools. It uses the model your team runs on, chosen in **Settings**, with one call for each report. For private repositories this means that these texts go to that model.
- **What it writes is checked.** A line is dropped if it names a pull request that isn't there, or a figure that its pull requests don't have. Its pull requests stay in the list below. The check can't tell whether a sentence without figures is right: that is what the links are for.
- **The figures are counted, not written.** The model has no part in them. A pull request's type is the one in its title. Its area is the folder most of its changed lines are in, so it counts once.
- **Plans, tests and documentation aren't read by the model.** A merged plan would look like a feature. They are told by their titles, such as `spec:`, `test:` or `docs:`, and are in the list below.
- **Without a model you get the titles**, by type, and the report says so.
- **When.** Once a week is over, Workstation makes its report within the hour, or when you next start it. You can also make one for this week so far, or for any of the 12 weeks before.

## What it can't see

- Work that never became a pull request, and what a description doesn't say.
- More than 300 pull requests in a week: the newest 300 are listed and the full count is shown.
- A repository that isn't on github.com. It reads one repository at a time; **Change repository** is under the report.

## Remove it

Open **Plugins** on the left rail, pick Weekly Report and remove it. Nothing keeps running. The reports stay in the app's own store, and nothing shows them, so copy the ones you want to keep first. What is in Artifacts stays there.
