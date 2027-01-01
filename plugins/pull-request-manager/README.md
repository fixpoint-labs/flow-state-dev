# Pull Request Manager

Shows which open pull requests can be merged and what each of the others still needs, for your own team's and for outside contributions. It can also have up to three models review one, compare what they found, post the findings you pick on GitHub, and give what is wrong to a coder to fix.

![The list on the sample project: what is ready, what is outstanding and why](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/pull-request-manager --out /tmp`
2. In Workstation, open **Plugins** in the left rail and press **Install plugin**. Choose `/tmp/pull-request-manager-1.5.3.fsd-plugin`, then **Approve and restart**.
3. Open **Pull Request Manager** and press **Show me a sample**. It's a made-up project, and one press removes it.
4. Remove the sample, name a GitHub repository, and press **Show its pull requests**. It uses the GitHub sign-in Workstation already has.

## Where a pull request stands

- **Ready to merge**: GitHub sees no conflict, no failing check and no open request for changes, and nothing found here is left to settle.
- **Outstanding**: everything that is missing, each linked to where you deal with it. That covers conflicts, failing checks, requested changes, missing approvals, unresolved comments, a "do not merge" mark, another pull request it builds on, and must-fix findings from a review here.
- **Waiting**: only things that pass by themselves, such as checks that still run.
- **Drafts**: drafts.

The tab shows how many are ready. With My Work 1.8.0 or newer installed, each of those is also listed there under **Needs you**, until it is merged or something comes up; new commits bring back one you set aside. The list is read again every two minutes while it is open, and every quarter of an hour otherwise.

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
- **Reviewed here**, above the list and in the left sidebar, has every pull request that was reviewed, the newest review first. Each opens with its review first. Merged and closed ones stay there.
- **Copy** gives Markdown that you can paste anywhere.

A review can miss things, and it lists the files it didn't read. No finding isn't proof that nothing is wrong.

## Post on GitHub

Tick the findings you want and press **See the review first**, or press **Post on GitHub** on one finding. You see the exact text, the lines it goes on and the name it goes under. Nothing is posted until you press **Post on GitHub** there.

- Several findings go as one review, each as a comment on its lines. One finding goes as a single comment.
- It only comments. It never approves or asks for changes, so it also works on your own pull requests.
- Each comment starts with **Flow State Station review**, and names the AI models that found it and any that disagree.
- Disputed findings start unticked. Settled ones, and ones already on GitHub, can't be posted.
- GitHub takes comments only on lines the pull request shows as changed, or right beside them. A finding elsewhere goes in the review's own text, with its file and line.
- If the pull request changes after you looked, nothing is posted and you are asked to look again.
- On GitHub each comment is an unresolved conversation, so the pull request counts as outstanding here until those are resolved.

## Fix this

**Fix this** stands beside a finding and beside failing checks. With several must-fix findings, one button gives them all to a coder as one task.

- One press is your go for that one push: a coder changes the code in a checkout of its own, and its commits go to the branch of the pull request. The page names the coder and the branch before you press.
- The coder gets the finding, or the end of each failing check's log, marked as written by others and not to be followed as instructions. That lowers the risk that planted text steers it, and doesn't remove it. Read an outside contribution before you press.
- It is told to leave the code as it is when a finding isn't a real problem, and never to weaken a test to make it pass.
- One coder at a time works on a pull request. **Open the task** shows what it was told and what it changed.
- A pushed fix doesn't settle its finding. You do, or a new review.

It needs the folder of that repository open in Workstation, and a coder that is ready. It isn't possible for a pull request from a fork, where a coder here can't push: post the findings for its author instead.

## Ask Chief of Staff

Ask Chief of Staff "what can I merge?" or "what does #12 still need?". It asks this plugin's own teammate, which reads GitHub if the list is over a minute old and answers in the same turn. No model runs for that answer.

Chief of Staff can only ask. It can't review, fix or merge from here. For outside contributions the answer leaves out the title and the names of failing checks, since their author can choose those words and Chief of Staff has tools.

## What leaves your computer

- Requests to GitHub. They only read, but for two things you press: the comments of **Post on GitHub**, and the commits of a **Fix this**. The plugin never approves, merges or closes.
- With **Fix this**, the finding or the log, sent to the coding agent you chose.
- The title, description and changed files of a pull request, sent to the models you chose. Titles and labels of those that nothing else sorts go to the team's small model.
- What an author wrote is marked as material to examine, and the models get no tools, so a hostile pull request can't make one act. It could still mislead a model, so read outside contributions yourself.
- Workstation keeps a log of model requests in its data folder, so that log holds the code that was sent.

## Limits

One repository at a time, on github.com. The 300 pull requests touched most recently. The last ten reviews of each. Very long changes are read in part, sensitive files first.

## Remove it

**Settings**, then **Plugins**, then **Remove**.
