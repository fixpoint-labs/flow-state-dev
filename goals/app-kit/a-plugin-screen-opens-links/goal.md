# app-kit › what a plugin's screen shows opens: a teammate, a task, another sheet

**Issue:** FIX-3398
**Outcome:** A person presses a teammate, a task or an item in a plugin's sheet and lands on it, the way they do from Workstation's own lists.
**Input:** `fixtures/lab.config.mts`: Workstation's own host (`packages/workstation/host.mts`) on a fresh store and a scripted model, with one plugin, `team-map`: a sidebar row whose sheet lists the team and its tasks from Workstation's own live views. Workstation's pages are built once from a copy of its source and know no plugin. Chief of Staff files the one task, on Writer, and Researcher's conversation is open when the sheet's rows are pressed. Held-out: any other teammate, task or item must pass too.
**Signal:**
- `a:task`: the task's row opens that task with Writer's answer, over a conversation that didn't file it.
- `a:sheet`: a row opens the plugin's other sheet, on its item, in this one's place.
- `a:gone`: the row of a teammate who isn't on the team leaves the sheet and the conversation as they were, with no error.
- `a:teammate`: Writer's row opens Writer's conversation, with no sheet left over it.
**Anti-game:** A hollow pass opens the right thing because it was already open, or shows a popup with nothing in it. So the open teammate is never the one asked for, the task belongs to another conversation, and the check reads the task's result and the composer's own words in headless Chromium, never a prop or the address.
**Model:** n/a (scripted)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-screen-opens-links/run.mts`
**Controls:**
- `GOAL_CONTROL=first-teammate`: every teammate's row opens the first one. Must fail `a:teammate`.
- `GOAL_CONTROL=open-conversation`: a task is looked for in the open conversation. Must fail `a:task`.

Panel tabs and reply buttons get the same calls; `packages/workstation/test/plugin-links.test.tsx` covers them.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | FIX-3398 (pre-push) | n/a | FAIL (expected) | `first-teammate`: a:teammate only, Chief of Staff's conversation opened |
| 2026-12-23 | FIX-3398 (pre-push) | n/a | FAIL (expected) | `open-conversation`: a:task only, the popup held no task |
| 2026-12-23 | FIX-3398 (pre-push) | n/a | PASS | all four signals |
