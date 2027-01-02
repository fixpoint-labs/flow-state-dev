# work-items › follow and steer an item

**Issue:** FIX-3539
**Outcome:** A user starts a piece of work, sees where it is, answers what it asks and stops it or takes it over, all from Workstation's own pages, and what anyone does shows to everyone without a reload.
**Input:** `fixtures/input.json`. Each run draws the two issues' titles, which two questions are asked and in which place each is answered, the plan's two tasks, and the stranger's pull request.
**Signal:** Workstation's own host in this process, serving pages built here to Chromium. Each browser profile is signed in as one user.
- **a:** an issue from the *New issue* form runs (`a:runs`), its two tasks sit under its name in the panel of the lead's conversation, where they're filed (`a:tasks-under-its-name`), and the same page reaches *Done* (`a:done`) with each criterion met (`a:criteria`) and no reload (`a:no-reload`).
- **b:** its question shows in the lead's chat (`b:question-shows-in-the-chat`) and on its page. Answered in the chat, it's gone from the page (`b:answered-in-the-chat`). Another one answered on the page is gone from the chat (`b:answered-on-the-page`).
- **c:** *Stop* leaves it at its milestone with nobody on it (`c:nobody-has-it`, `c:keeps-its-milestone`). Started again and taken over in another user's browser, the first user's page says that user's name (`c:their-name`).
- **d:** a pull request that nobody here opened isn't in the list (`d:not-in-the-list`) until *Observed* is unfolded (`d:under-observed`).
**Anti-game:** Nothing reaches an item except by a click or typed words on a page. The page of leg a carries a mark that a reload would lose. The one thing sent from outside a page is leg d's, which makes the call a watched repository's session makes.
**Not measured here:** the models' judgement (`../an-issue-closes-on-its-criteria`), hearing GitHub (`../a-pull-request-is-reviewed-to-merge`), and a stop at a milestone other than the one where tasks run: an issue passes the others in an instant.
**Model:** n/a. The issue's plan and its judge, its orchestrator, the coder and GitHub are scripted.
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/work-items/follow-and-steer-an-item/run.mts` (unset `FSDEV_*` first). Under a minute. Screenshots at 1280 and 390 wide, light and dark, are left in the run's `shots` folder; `screenshots/` has the ones of the last logged run.
**Controls:**
- `GOAL_CONTROL=inbox-workers-only` (leg b): only what workers ask counts as waiting on you, as before this. Must fail `b:question-shows-in-the-chat`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2027-01-02 | 89cc539e8 | n/a | PASS | All four legs. The control held. |
