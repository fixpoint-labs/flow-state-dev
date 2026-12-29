# Security Review

Finds security holes in the project you have open, and keeps each one until you say it's closed. Use it before a release, or after a change you're unsure about.

![A finding that a live request to the app has just confirmed, with its code and the fix](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/security-review --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/security-review-1.2.0.fsd-plugin`, approve it and restart.
3. Open **Security Review** and press **Show me a sample**. It's a made-up project, and one press removes it.
4. Remove the sample and press **Review** to read your own project. The screen says how much code is sent, and to which models, before you press.

## What it does

- **Reviews your code against eleven checks**: missing sign-in, one user reaching another's data, input in database queries, shell commands, pages, file paths, server requests and redirects, other sites acting as a signed-in user, keys in the code, and weak passwords or tokens.
- **Shows its evidence.** Each finding quotes the exact lines, says why they matter, how to see it yourself and what to change. A quote that isn't in the file is thrown away.
- **Says what it knows.** What a model finds is *Unconfirmed*. A second reading, by another model if you choose one, tries to knock it down. Three things confirm it: a live request that did the harm itself, an exact rule about keys, or you. When a request only shows that a page opens without a sign-in, or that another site may read an answer, you say whether that answer is private, and it asks again after a fix. A request to an address you typed in yourself never confirms anything, and nothing stays *Confirmed* once a test stops showing it.
- **Tests your running app, if you want.** For four of the checks it can send a GET request to your own app on this computer. You give the address and see the exact request before you press **Send request**. The sign-in check also asks for one address that can't exist, to compare. The redirect check tries three other spellings of an address your app refuses.
- **Points out private key files in git**, by their names. It doesn't open them, so you say whether they are real.
- **Checks the fix.** Fix it yourself, give it to one of your coders, or copy the instructions to your own coding agent. Then test it. A test can say *Looks fixed*; only you can say *Fixed*, because no test tries every way around a fix. If the code that closed a hole changes later, it asks for another test.
- **Reads only what changed** next time, and the files that use it.
- **Lists every review** in the sidebar, up to the last 50. Open one to see what it found, and what is still open now.
- **Writes a report** to copy or save as Markdown, including what was not covered.

## What it can't do

A review finds some holes, never all. It doesn't check the packages you depend on, your hosting, or anything that takes a signed-in session or more than one request. It isn't a replacement for a professional security test.

## What leaves your computer

- The source files of the folder you opened, sent to the models named on the screen. Known kinds of keys and passwords are replaced by `[hidden]` first. `.env` and key files are never opened. An unusual secret can slip through.
- Live requests go only to `localhost`, whatever the address resolves to. They are GET requests with no sign-in, and redirects aren't followed.
- Teammates keeps a log of model requests in your project's `.flow-state` folder, so that log holds the code that was sent.

## Choosing the models

In **Settings**, under *Models by type of work*. **Model** reads the code. **Hard questions** tries to knock each finding down, and a model from another maker is the better second opinion. Left empty, the team's model does both. The screen names the ones in use, and a review never sends code to any other.

## Remove it

**Settings**, **Plugins**, **Remove**. Your findings and reviews stay in Teammates' own store, and nothing shows them. To delete them, open **Options** and press **Delete all findings** first.
