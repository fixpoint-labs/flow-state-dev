# workstation-lab › one task screen

**Issue:** FIX-3461 (epic FIX-3458, ER-1, ER-2, ER-4, ER-5)

**Outcome:** In Workstation, every coding task opens on the same sheet, whatever place its work went
to. It shows what was asked, where the work is, then what that task's last finished run came back
with: its words, its checks, its screenshot and its files. There is one button, it says what it does,
and it does that.

**Input:** `fixtures/input.json`: two briefs that change different files, the coder, the teammate's
conversation the tasks are filed from, and the words typed for another run. Each run writes a random
word in both files and answers with it. **Held-out:** no worker file, flow or page names any of it.

**Signal:** Workstation's own host over `fixtures/lab.config.mts`, its pages built here, in a real
Chromium. The coder is scripted; the checkout, commits, project check, screenshot command and pushes
are real. `goals/lib/github-stub` stands in for GitHub over a real bare repository.

- **a** Four tasks: a new pull request, one already open, a local branch, the current branch. Each
  sheet shows **a:goal**, **a:place**, that run's own words, passed check, loaded picture
  (**a:result**; **a:pull-request-result** for the two on a pull request), its two files
  (**a:files**), and exactly one button (**a:one-button**), *View PR #n* or *Accept*.
- **b** After a reload, *Accept* ends each branch task (**b:ends**), and every branch, here and on
  the remote, is where it was (**b:branches**). *Stop* cancels a third (**b:stops**). Each report is
  taller than the sheet, and none of the three presses scrolls the app itself (**b:still**).
- **c** Words typed on a task whose pull request is open make the button *Ask for changes*. The task
  runs exactly once more (**c:once**), is handed those words (**c:words**), and the sheet, never
  reloaded, shows the new run's result in place of the old one (**c:newest**).
- **d** Someone else's commit reaches the pull request while the run works. The place names the pull
  request and says nothing was pushed (**d:says**), the result still shows, and *Try again* and *Keep
  it on its branch* are offered. The second ends the task (**d:kept**). No branch on the remote
  changed (**d:remote**).
- **e** A run that failed offers *Try again*. One whose server was killed is taken back by the board
  once its lease runs out, and takes words by *Send* until then. Each is followed by one run
  (**e:once**) holding the words typed (**e:words**), and the app itself stays where it is (**e:still**).
- **f** With two plugins filling `resultSections`, one of which throws, the other's section shows for
  the task (**f:beside**), and *Accept* still ends it (**f:button**).

**Anti-game:** each result is compared with the words that run wrote, drawn at random as it ran, so a
fixed text or another run's result fails. Branches are read from git, the runs from the coder's own
log, and a task's end from the board, never from what the sheet says about them.

**Not covered here:**
- The sheet for a run that died and that the board doesn't take back (*Try again* over *stopped
  partway*). A restarted Workstation takes a dead run back by itself, so no leg can hold one still:
  `packages/workstation/test/task-foot.test.tsx` covers it.
- A real coder, and a real GitHub.

**Model:** n/a. The coder is scripted; what a model writes is not what this proves.

**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/one-task-screen/run.mts`
(about five minutes: leg e waits out a two-minute lease). `GOAL_LEGS=a,c` runs some legs.

**Controls:**
- `GOAL_CONTROL=old-screen`: the pages are built from the source as it was before this screen, at
  `98a65faeb`, which the clone must hold. Must FAIL a:pull-request-result.
- `GOAL_CONTROL=no-fence`: a scratch patch draws a section that throws outside its fence. Must FAIL
  f:button (the popup is drawn afresh each time it throws, so its button comes and goes); f:beside
  fails too.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-30 | this change, pre-commit | n/a | FAIL | c:newest, a real fault: after a second run the open sheet still showed the first run's words, though the board answered the new ones. The Markdown renderer redraws a paragraph only when its place in the text moves, so words of the same length stayed hidden. Fixed in `packages/ui`'s `MarkdownText` |
| 2026-12-30 | same, with that fix | n/a | PASS | a: four places, each its own run's words, *View PR #7*, *View PR #11*, *Accept*, *Accept*. b: 9 branches where they were. c: one more run, holding the words. d: *Nothing was pushed to PR #13: its branch has commits this work doesn't*. e: the failed and the dead run each had one more, holding the words. f: the other section and *Accept* both work |
| 2026-12-30 | same | n/a | FAIL (expected, `old-screen`) | a:pull-request-result, and the rest of leg a: the old sheet has none of the marks |
| 2026-12-30 | same | n/a | FAIL (expected, `no-fence`) | f:beside |
| 2026-12-30 | same, review fixes in; f:button now read over two seconds | n/a | PASS | All legs, as above. d: *Keep it on its branch* ended the task and no remote branch moved. f: *Accept* was there in all 40 reads |
| 2026-12-30 | same | n/a | FAIL (expected, `old-screen`) | a:pull-request-result, and the rest of leg a |
| 2026-12-30 | same | n/a | FAIL (expected, `no-fence`) | f:button, with the reads *Accept*, no button and no sheet; f:beside too |
| 2027-01-01 | main at `a11edb186`, with b:still added | n/a | FAIL | b:still, a real fault: *Accept* pushed the app up 77px and *Stop* 102px. The sheet going back to its top scrolled the app's frame, which a plugin section's hidden text had made taller than the window |
| 2027-01-01 | same, with the frame clipped | n/a | PASS | Legs b and f |
| 2027-01-01 | same, with e:still added | n/a | FAIL without the clipped frame, PASS with it | Legs b and e. Without it, *Try again* and *Send* each pushed the app up 77px |
