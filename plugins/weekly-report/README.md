# Weekly Report

What last week's merged pull requests changed, on one page you can read in two minutes.

![The list of weeks, and a report beside it: what you can do now, what was broken and isn't now, and what may surprise you, each line with links to its pull requests](screenshot.png)

## What it's for

- **A week with more pull requests than you can read.** The report says what you can do now, what was broken and isn't, and what may surprise you.
- **"Is that true?"** Every line links to the pull requests it rests on.
- **"What isn't it telling me?"** Pull requests that no line mentions are listed under the report, by type. Nothing is left out without saying so.
- **"What is stuck?"** It ends with how many pull requests are open, how many are drafts, and the ones nobody touched for a week.

Last week's report is there when you open the page, and your past reports are in the list on the left. Press **Copy** if someone else needs it: it pastes with its headings and links. Nothing is sent anywhere, and nothing is written to GitHub.

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/weekly-report --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/weekly-report-2.1.0.fsd-plugin`, approve it and restart.
3. Press **Weekly Report** on the left rail, then **Show me a sample**. **Remove sample** takes you back.
4. Check the repository. It is filled in when your project's folder comes from GitHub. Press **Write last week's report**.
5. Press a number behind a line. It opens the pull request.
6. Pick another week in the list on the left. **Weeks without a report** has the ones you can still have written.

It needs a GitHub sign-in that can read the repository: `gh auth login`, or `GITHUB_TOKEN` in **Settings**.

## How a report is made

- **What counts.** Pull requests merged from Monday to Sunday, in your computer's time, that are now in the default branch. One merged into another branch counts once that branch is in. If it isn't yet, it is listed apart.
- **A model groups them and writes the lines.** It gets the titles and the start of each description, and no tools. It uses the model your team runs on, chosen in **Settings**, with one call for each report. For private repositories this means that these texts go to that model.
- **What it writes is checked.** A line is dropped if it names a pull request that isn't there, or a figure that its pull requests don't have. Its pull requests stay in the list below. The check can't tell whether a sentence without figures is right: that is what the links are for.
- **Plans, tests and documentation aren't read by the model.** A merged plan would look like a feature. They are told by their titles, such as `spec:`, `test:` or `docs:`, and are in the list below.
- **Without a model you get the titles**, by type, and the report says so.
- **When.** Once a week is over, Teammates makes its report within the hour, or when you next start it. You can also make one for this week so far, or for any of the 12 weeks before.

## What it can't see

- Work that never became a pull request, and what a description doesn't say.
- More than 300 pull requests in a week: the newest 300 are listed and the full count is shown.
- A repository that isn't on github.com. It reads one repository at a time; **Change repository** is under the report.

## Remove it

**Settings**, **Plugins**, **Remove**. Nothing keeps running. The reports stay in the app's own store, and nothing shows them, so copy the ones you want to keep first.
