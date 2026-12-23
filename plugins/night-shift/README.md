# Night Shift

A tray for things to finish while you sleep. Drop in three jobs at 6 pm, and in the morning there is one card: done, blocked, or needs you.

![A sample morning card: one job done, one blocked, one waiting for an answer](screenshot.png)

**The computer has to stay on.** The jobs run on your machine, so leave it awake with Teammates running. You can close the page.

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/night-shift --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/night-shift-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Night Shift** in the sidebar. A sample shows what a morning looks like.
4. Drop in three jobs. Make one that can't be done ("Read the file notes/missing.md and sum it up") and one that needs you ("Write a birthday note to my sister. Ask me her name first.").
5. Press **Start the night**. You don't have to sleep: the card fills in as each job ends. Answer the question on the card and that job goes on.

## How it works

- Pick who does each job: Researcher, Writer, Chief of Staff, or anyone you hired. Coder is offered once for each coding tool that is ready on this computer. When Coder changes files it stops for your review, so expect a Coder job to end the night as "needs you". You review it in Owl's conversation, not on the card.
- Jobs start when you press **Start the night**, side by side. There is no start time.
- **Owl** reads each finished job against what you wanted and signs it off. A teammate that answers "I couldn't get at the file" finished its task, but not your job, so the card says blocked.
- If Owl doesn't get to it within three minutes, the card says "Finished, not checked" and shows the answer.
- **Try again** sends a job back to the same teammate with what stopped it. **Call off** stops a job that is running.
- The first time you open the finished card, the night plays back: a star for each job, then the dawn.
- Each star on the card is a job, at the hour it finished.
- If the computer sleeps or restarts, a job that was running may start over. After three tries it is marked blocked.

A night holds 8 jobs, and there is one card at a time. **Clear the card** empties it for tonight. The jobs themselves stay with Owl, like any other task.

Teammates are told to do nothing outside the app during the night: no messages to people, nothing published, nothing bought. That is an instruction, not a lock. What a teammate can reach is set by the tools you gave it.

## Remove it

Call off jobs that are still running first, or let them finish: removing a plugin doesn't stop a task under way. Then **Settings**, **Plugins**, **Remove**. The card's data stays in the app's own store and nothing shows it.
