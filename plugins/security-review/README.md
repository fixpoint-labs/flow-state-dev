# Security Review

Finds security holes in the project you have open, and keeps each one until you say it's closed. Use it before a release, or after a change you're unsure about.

![Two models compared on the sample project: what both found, what each found alone, and what the other said about it](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/security-review --out /tmp`
2. In Workstation, open **Settings**, then **Plugins**. Add `/tmp/security-review-1.5.0.fsd-plugin`, approve it and restart.
3. Open **Security Review** and press **Show me a sample**. It's a made-up project, and one press removes it.
4. Remove the sample. Under **Areas to test**, untick what you don't care about, then choose a model and start. The screen says how much code is sent, and to which models, before you press.

## What it does

- **Reviews your code against eleven checks**: missing sign-in, one user reaching another's data, input in database queries, shell commands, pages, file paths, server requests and redirects, other sites acting as a signed-in user, keys in the code, and weak passwords or tokens.
- **Shows its evidence.** Each finding quotes the exact lines, says why they matter, how to see it yourself and what to change. A quote that isn't in the file is thrown away.
- **Says what it knows.** What a model finds is *Unconfirmed*. A second reading, by another model if you choose one, tries to knock it down. Three things confirm it: a live request that did the harm itself, an exact rule about keys, or you. When a request only shows that a page opens without a sign-in, or that another site may read an answer, you say whether that answer is private, and it asks again after a fix. A request to an address you typed in yourself never confirms anything, and nothing stays *Confirmed* once a test stops showing it.
- **Tests your running app, if you want.** For four of the checks it can send a GET request to your own app on this computer. You give the address and see the exact request before you press **Send request**. The sign-in check also asks for one address that can't exist, to compare. The redirect check tries three other spellings of an address your app refuses.
- **Points out private key files in git**, by their names. It doesn't open them, so you say whether they are real.
- **Checks the fix.** Fix it yourself, give it to one of your coders, or copy the instructions to your own coding agent. A coder’s change stays on a branch on your computer: a pull request would show a hole that is still open to everyone who can read the repository. Then test it. A test can say *Looks fixed*; only you can say *Fixed*, because no test tries every way around a fix. If the code that closed a hole changes later, it asks for another test.
- **Reads only what changed** next time, and the files that use it.
- **Lists every review** in the sidebar, up to the last 50. Open one to see what it found, and what is still open now.
- **Compares two models**, if you choose a second one. Both read the same files on their own, and each is then asked about what only the other found. You see what both found, what one found alone, and where they disagree. As you test findings, the comparison shows which model was right.
- **Writes a report** to copy or save as Markdown, including what was not covered.
- **Answers your other teammates.** Ask Chief of Staff "Any open holes in the API?" and it asks Security Review, which isn't in your team list. It says what is open, how serious each is, where, and whether anything confirmed it. It only answers, from what is on record, and uses no model. Starting a review, testing a finding and closing one stay on the page.

## Choosing what to test

Before a review, the screen lists your project's areas: its top folders, and the packages inside them. Each shows how many files this review reads there and about how many tokens they take. Nothing is sent to a model until you start.

- Examples, demos, tests, evaluations and documentation start unticked, with the reason beside them. The plugin goes by the folder's name, so tick any it got wrong.
- Your choices are kept for the project, in every browser.
- Code in an unticked area isn't reviewed. A file there can still be sent along when a tested file imports it, because the model needs it to follow the code.
- Findings in an unticked area move to a folded group. Tick the area to bring them back.
- One review reads up to 120 files, the most exposed first. Run another to carry on.

**Special instructions** are for one review: "Look hardest at file uploads", or "The pages under /status are meant to be public". They can point the review somewhere. They can't add other checks, confirm a finding or send a request. The review and the report both show them, with the areas left out.

## What it can't do

A review finds some holes, never all. It doesn't check the packages you depend on, your hosting, or anything that takes a signed-in session or more than one request. It isn't a replacement for a professional security test.

## What leaves your computer

- The source files of the folder you opened, sent to the models named on the screen. Known kinds of keys and passwords are replaced by `[hidden]` first. `.env` and key files are never opened. An unusual secret can slip through.
- Live requests go only to `localhost`, whatever the address resolves to. They are GET requests with no sign-in, and redirects aren't followed.
- Workstation keeps a log of model requests in your project's `.flow-state` folder, so that log holds the code that was sent.
- When a teammate asks which findings are open, their titles, files and lines become part of that teammate's conversation, so the model it runs on gets them. The code itself isn't included.

## Choosing the models

On the screen, for each review. **Model** and **Compare with** list the models enabled in Settings, and one your keys can't reach is greyed out. Your last choice is remembered in this browser.

- With one model, a second one still tries to knock each finding down: the one chosen in Settings for *Hard questions*, or the team's model.
- With two, the review costs about twice as much. When they quote different lines for one hole, it can be listed twice, as found by one model each.
- Your code goes to the models named on the screen and no others, each through the one account Settings lists for it. Backup models from Settings are never used. If a model or its account doesn't answer, those files stay unread.

"Read the code again", after a fix, uses the model that made the finding.

## Remove it

**Settings**, **Plugins**, **Remove**. Your findings and reviews stay in Workstation' own store, and nothing shows them. To delete them, open **Coverage** and press **Delete all findings** first.
