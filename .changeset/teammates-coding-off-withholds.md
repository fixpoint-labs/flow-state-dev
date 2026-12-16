---
"@flow-state-dev/teammates": minor
---

With coding off, Teammates offers no coding (FIX-3258).

- **Nothing that codes is loaded or offered.** No Coder on the team, no Claude Code, Codex or Cursor package loaded, no worktree cut, no repository or agent readiness check, at `start` and in `doctor` alike: `doctor` lists only the Coding and GitHub rows then. The harness kit is installed with no workspace, so task cards still read their board.
- **The read tools stay.** In a repository with `coding: false`, `globProjectSource`, `readProjectSource` and `grepProjectSource` read it as before. With no repository they answer, as a refused result, that this install has no working folder, with the reason and what to do.
- **A folder worker with `flow: coder` is refused at start while coding is off**, naming its file, the reason, and the `coding` setting.
- **Every teammate's context says coding is off**, with the reason and the remedy, so Chief of Staff files no coding task and says why.
- **The screen**: the composer has no *Code with* picker and says `Coding is off: <reason>. <remedy>`; the context strip shows the folder as `none · coding off` when there is none, with the reason in its tooltip, and no default harness. The `lab-context` view's `folder` is `null` with no repository, and it gains `coding`: `{ on: true }` or `{ on: false, reason, remedy }`.

Docs: the Teammates *Coding is optional* section gains what coding off withholds and keeps (the read tools), and the folder `flow: coder` refusal.
