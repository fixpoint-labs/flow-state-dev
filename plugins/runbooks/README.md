# Runbooks

Write a process down once, and run it the same way every time: a release, a new client, month end. Each step belongs to you or a teammate and says what proves it's done. A run opens its steps in order and waits for you where you asked it to.

![A run waiting for an approval](screenshot.png)

- **Start from notes.** Paste how it went last time and get a draft. Each step shows the words it came from, and says so when it has none.
- **Teammates do their steps as real tasks.** Their result comes back to the run, and is compared with the proof you asked for. "Found in the result" always quotes words that are really there.
- **You decide.** Approve a result, send it back with a note, or do the step yourself. A step of your own that needs proof can't be ticked off without it.
- **Due dates.** Give a step a number of days after the start. What is late or due today comes first, and counts on the Runbooks tab. A run can have a date of its own.
- **Next time is better.** Leave a note on a step, and the next run shows it there, along with what you sent back last. It stays until you change it. A teammate who does the step is told your note.
- **Compare runs.** See the last five side by side: how long each step took, how long it waited for you, and what was sent back. If you approve a result without its proof, or before it was checked, the record says so. Copy any run as a record.

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/teammates exec tsx cli/bin.ts pack ../../plugins/runbooks --out /tmp`
2. In Teammates, open **Settings → Plugins**, add `/tmp/runbooks-1.2.0.fsd-plugin`, approve it and restart.
3. Open **Runbooks** on the left and press **Show me a sample**. Approve the result, then look at the past runs. **Remove sample** takes it away.
4. Press **Write the steps**. Give the first step to Researcher, say what proves it's done, and save. **Start a run**.

Runbooks opens in the main area with a list beside it. Runbook Clerk, a teammate on a team of its own, tells you where a run stands when you ask.

## Good to know

- Drafting steps and checking proof use your team's model, the one in **Settings**.
- Steps run one after the other. There are no branches or conditions.
- A teammate's step is started while Teammates is open in a window. The result is kept, and compared with its proof, with or without one.
- A later teammate gets an earlier result only after you approved it.
- If Teammates goes down while a teammate is on a step, the step starts again by itself. That can take two minutes.
- Nothing is sent when a step gets late. You see it when you look at Teammates.
- Write what changes every time in curly braces, like `{client}`. You fill it in at the start of each run.
- Chief of Staff, the coders (Claude Code, Codex, Cursor) and the teammates who build plugins can't be given a step.
- You can take back an approval until you have done or decided something in the next step.
- You can keep 50 runbooks, and have 50 runs under way. The 20 latest finished runs of each runbook are kept.

## Remove it

**Settings → Plugins → Remove**. Tasks already with a teammate finish there.
