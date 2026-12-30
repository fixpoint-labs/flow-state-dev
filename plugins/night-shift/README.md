# Night Shift: a job list for your teammates

Hand over several jobs at once, leave them running, and come back to one list: done, blocked, or needs you. It works for ten minutes in a meeting or for a whole night. In the app it is called **Job List**. It has a page of its own on the left rail.

![A sample list: one job waits for an answer, one is blocked, one is done, each with the words that show it](screenshot.png)

**The computer has to stay on.** The jobs run on your machine, so keep it awake with Workstation running. You can close the page.

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/night-shift --out /tmp`
2. In Workstation, open **Settings**, then **Plugins**. Add `/tmp/night-shift-1.4.0.fsd-plugin`, approve it and restart.
3. Open **Job List** from the left of the window. A sample shows what a finished list looks like.
4. Add three jobs. Make one that can't be done ("Read the file notes/missing.md and sum it up") and one that needs you ("Write a birthday note to my sister. Ask me her name first.").
5. Press **Start 3 jobs**. The list fills in as each one ends. Answer the question there and that job goes on.

## How it works

- Pick who does each job: Researcher, Writer, Chief of Staff, or anyone you hired. A coder (Claude Code, Codex or Cursor) is offered when its coding agent is ready on this computer. When it changes files it stops for your review, which you open from its row. Its work stays on a branch on this computer: a job never opens a pull request by itself, whatever **Settings**, **Coding** says.
- Jobs start when you press the button, side by side. A job you add after that starts at once. If you close the page before every job has started, the rest start when you open it again. Until then the tab shows how many wait. There is no start time.
- **Job Checker** is a teammate that reads each result against what you asked for. A teammate that answers "I couldn't get at the file" finished its task, but not your job, so the list says blocked.
- Under each result are the words of the answer it rests on. The app checks that those words really are in the answer, and refuses a result whose words aren't.
- A result can hold text from anywhere, such as a web page, and that text could try to give orders. So Job Checker reads results in a conversation of its own, separate from the one you can have with it, where it can only read jobs and sign them off. It can't create or change tasks there, message another teammate, ask you anything, or change its standing rules.
- If Job Checker doesn't get to a job within three minutes, the list says "Not checked" and shows the answer.
- Your word counts for more than Job Checker's. **Mark as done** overrules it, and the list says that it was you. **Send back** returns a job to the same teammate with your note on what should change.
- **Copy as Markdown** and **Download CSV** take the whole list with every answer. An answer over 60,000 characters is cut there, and in the CSV at 32,000, which is about what a spreadsheet cell holds. Each cut says so. Job Checker reads the first 20,000 characters of an answer, and the list says when there was more.
- **Call off** stops a job that is running or waiting for your answer. It stays on the list as blocked, to try again or remove. If you had sent a finished job back, calling it off brings the earlier answer back. If the computer sleeps or restarts, a job that was running may start over. After three tries it is marked blocked.

The list holds 8 jobs. **Clear finished** takes the done ones off. Their answers leave the screen with them, so copy or download the list first if you want to keep them.

A checked result is a second opinion, not proof. Job Checker sees only the answer, so it can't tell whether the teammate got a fact wrong.

Teammates are told to do nothing outside the app for these jobs: no messages to people, nothing published, nothing bought. That is an instruction, not a lock. What a teammate can reach is set by the tools you gave it.

## Remove it

Call off jobs that are still running first, or let them finish: removing a plugin doesn't stop a task under way. Then **Settings**, **Plugins**, **Remove**. The list stays in the app's own store and nothing shows it.
