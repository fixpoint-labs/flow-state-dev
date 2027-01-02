# Runbooks

Write a process down once, and your team runs it: a pull request review, a release, month end. A run asks for what it needs, goes through its steps by itself, and stops only where it needs you.

![A release that waits for an approval, with its conversation beside it](screenshot.png)

- **It asks once.** Say what a run needs to start, like a pull request number. You fill that in, and every step is told.
- **It finds who fits.** Each step goes to the teammate that suits it, by what came before. "Not by the coding agent that wrote it" is followed. You see who was chosen, and why. You can also name a teammate yourself.
- **It checks each result.** The result is compared with the step, and with what Workstation recorded of a coding run. If something is missing, it goes back with a note, twice at most. "Found in the result" always quotes words that are really there.
- **It goes on with no window open.** Start it, close the browser, and read what came of it later.
- **It stops for you where you say so.** Give a step to yourself, or tick "Stop for my approval". It also stops when a teammate fails, when there is nothing for a step to work on, or when a result still falls short.
- **Ask about it.** Beside each run is its own conversation with Runbook Clerk: ask what a step found, or why it was sent back. Clerk reads the run and changes nothing in it.
- **Start from notes.** Say what your team should do each time and get a draft, with the words each step came from.
- **Compare runs.** See the last five side by side: how long each step took, how long the run waited for you, and what was sent back. Copy any run as a record.

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/runbooks --out /tmp`
2. In Workstation, open **Settings → Plugins**, add `/tmp/runbooks-1.0.0.fsd-plugin`, approve it and restart.
3. Open **Runbooks** on the left and press **Show me a sample**. **Remove sample** takes it away.
4. Press **Start from notes** and write: "Review a pull request. Two coding agents look at it, neither of them the one that wrote it. One list of findings at the end."
5. Save it, press **Start a run**, and give it a pull request number.

Runbooks opens in the main area with a list beside it. Runbook Clerk runs the runs. You talk with it beside a run, so it isn't on your team list. Chief of Staff can ask it where a run stands.

## Good to know

- Choosing a teammate, checking a result and drafting steps use your team's model, the one in **Settings**.
- A coding agent needs its own sign-in on your computer, and a project with at least one commit. To read a pull request it needs access to GitHub.
- A coding agent that leaves commits waits for your review in Workstation's Inbox, and the run waits with it. One that only reads doesn't. The commits stay on a branch on your computer.
- When the step itself asks for a pull request ("Fix it and open a pull request"), one is opened without a review first, and the step is done once it is merged or closed.
- The check reads the result and the record of a coding run. It doesn't run anything itself. For a stronger check, make it a step of its own: "Run the tests".
- Steps run one after the other. There are no branches or conditions.
- A teammate gets the earlier results as material, whether or not you have read them. Give a step to yourself, or ask for an approval, where you want to read first.
- Chief of Staff is never chosen by itself, but you can give it a step. Runbook Clerk and the teammates who build plugins can't be given one.
- If Workstation goes down while a teammate is on a step, the step starts again by itself. That can take two minutes.
- Give a step a number of days after the start and it is marked when it is late. Nothing is sent.
- Leave a note on a step, and a teammate who does that step in the next run is told.
- You can keep 50 runbooks, and have 50 runs under way. The 20 latest finished runs of each runbook are kept.

## Remove it

**Settings → Plugins → Remove**. Tasks already with a teammate finish there.
