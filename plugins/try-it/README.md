# Try it

Run the app from a finished coding task's branch, and use the change before you accept it.

![Try it under a task's result](screenshot.png)

## What it does

Open a coding task that has finished or waits for your review. Under its result, **Try it** has one button, **Run the app**. It makes a fresh copy of the branch, installs what the app needs, starts it, and gives you a link. **Stop the app** ends it and deletes the copy.

The first time, it needs to know how your project starts. It suggests what your own folder's `package.json` and lockfile say, and keeps your answer for every task:

- the command that starts the app. It is given a free port as `PORT`; write `{port}` in the command if your app takes it another way, such as `pnpm run dev --port {port}`;
- the command that installs what it needs, or nothing;
- files git doesn't hold that the app needs, such as `.env.local`. They are copied from your folder.

One app runs at a time for each user, and only they can see or stop it. It stops by itself after two hours, and when Workstation closes or is killed.

## What it protects, and what it doesn't

Running a branch runs the code a coder wrote, on your computer and with your access to it. That is what happens when you check the branch out and start it in a terminal, and it is no safer here. Read the changes first when you have a reason to, above all on a pull request from somebody you don't know: the section says so when a task works on one.

What it does take care of:

- Nothing runs until you press the button, and only the commands you saved. No teammate has a tool for it.
- The app runs in a copy outside your project, so what it writes there reaches neither your folder nor the coder's.
- It isn't given the keys and settings Workstation was started with. It does get the files you listed.
- The link opens under another name than Workstation's (`localhost` or `127.0.0.1`), so the browser doesn't hand the app Workstation's cookies.
- Stopping it ends the programs it started too. A program that detaches itself from all of them, such as a container or a build tool's background service, isn't found, and goes on.

## Limits

- macOS and Linux only.
- The link works on the computer Workstation runs on.
- Commands run without a shell: one program and its arguments. For more, put a script in your project and name that.
- Submodules aren't fetched. A database or another service your app needs must be running already, and is the same one your own copy uses.
- Work done in your current branch has no section: it is in your folder already.

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/try-it --out /tmp`
2. In Workstation, open **Settings → Plugins**, add `/tmp/try-it-1.0.0.fsd-plugin`, approve it and restart.
3. Give a coder a small change, and open the task when it waits for your review.
4. Press **Set it up**, check the commands, and press **Save and run the app**.

## Remove it

**Settings → Plugins → Remove**. A running app is stopped with the restart.
