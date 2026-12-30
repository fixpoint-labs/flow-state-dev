# Pull Request Manager

Shows which open pull requests can be merged and what each of the others still needs, for your own team's and for outside contributions. It can also have up to three models review one, and compares what they found.

![The list on the sample project: what is ready, what is outstanding and why](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/pull-request-manager --out /tmp`
2. In Workstation, open **Settings**, then **Plugins**. Add `/tmp/pull-request-manager-1.0.2.fsd-plugin`, approve it and restart.
3. Open **Pull Request Manager** and press **Show me a sample**. It's a made-up project, and one press removes it.
4. Remove the sample, name a GitHub repository, and press **Show its pull requests**. It uses the GitHub sign-in Workstation already has.

## Where a pull request stands

- **Ready to merge**: GitHub sees no conflict, no failing check and no open request for changes, and nothing found here is left to settle.
- **Outstanding**: everything that is missing, each linked to where you deal with it. That covers conflicts, failing checks, requested changes, missing approvals, unresolved comments, a "do not merge" mark, another pull request it builds on, and must-fix findings from a review here.
- **Waiting**: only things that pass by themselves, such as checks that still run.
- **Drafts**: drafts.

The tab shows how many are ready. The list is read again every two minutes while it is open, and every quarter of an hour otherwise.

## Categories

Each one is a spec, fix, feature, docs, tests or upkeep, taken from its title, labels, files and branch. When those say nothing, the team's small model sorts it by its title and labels. Change it on the pull request's page, and your choice stays. **Security** lists those with an open security finding, and those whose title or label says they are about security.

## Reviews

Choose one to three of the models enabled in Settings, and add special instructions if you want. The screen says what is sent, and to which models, before you press.

- Each model reads the change on its own. With several, each then checks what only the others found. With one, it goes through its own findings again and tries to knock them down.
- The change goes to the models you chose and to no others. Backup models from Settings are never used here, so one that fails says why instead.
- You see what all of them found, what one found alone, and where they disagree, in each model's own words.
- A finding quotes the lines it is about. One whose quote isn't in the change is thrown away, and counted.
- A must-fix finding holds the pull request up until you press **Fixed** or **Not a problem**. What you call no problem stays closed in later reviews.
- When the pull request changes after a review, the page says so.
- **Copy** gives Markdown that you can paste on GitHub.

A review can miss things, and it lists the files it didn't read. No finding isn't proof that nothing is wrong.

## What leaves your computer

- Requests to GitHub, which only read. The plugin never comments, approves, merges or closes.
- The title, description and changed files of a pull request, sent to the models you chose. Titles and labels of those that nothing else sorts go to the team's small model.
- What an author wrote is marked as material to examine, and the models get no tools, so a hostile pull request can't make one act. It could still mislead a model, so read outside contributions yourself.
- Workstation keeps a log of model requests in its data folder, so that log holds the code that was sent.

## Limits

One repository at a time, on github.com. The 300 pull requests touched most recently. The last ten reviews of each. Very long changes are read in part, sensitive files first.

## Remove it

**Settings**, then **Plugins**, then **Remove**.
