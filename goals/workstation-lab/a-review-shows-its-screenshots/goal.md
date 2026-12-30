# workstation-lab › a review shows its screenshots

**Issue:** FIX-3045, FIX-3074 (*dropped*)

**Outcome:** A coding task whose run touched a screen waits for your review with that screen before and after. Open review shows every screen the project's screenshot command took, the changed one as two pictures. The feed's review line draws no pictures (FIX-3075). A run that touched no screenshot path takes none. A command that fails says why on the review, and the review still waits. Once the review is answered, its images are deleted.

**Input:** `fixtures/input.json`: one coding task, filed on the Cursor worker from Chief of Staff's conversation through the board's `createTask`, and the two colours the page's button shows. The fixture repo has `page/index.html` (its button is red until `SCRIPTED-RUN.md` exists, then green), `page/still.html` (never changes) and `shoot.mjs` (serves `page/` and photographs both pages in Chromium into `FSD_SCREENSHOTS_DIR`). **Held out**: nothing in the lab, the kit or harness-manager names the page, the command or the colours.

**Signal:** the lab booted through `goals/workstation-lab/lab.mts` on a fresh store, every coding worker on the scripted harness, driven over HTTP and graded in a real Chromium on what the page loaded: decoded image pixels and digests, and the blob route's status codes. Three legs, each a fresh lab:

- *pair*: with `WORKSTATION_SCREENSHOTS="node shoot.mjs"` and paths `SCRIPTED-RUN.md,page/**`, Open review draws the `page` pair, its two images loaded from the read route and different.
- *edit*: in that pair the button is red before and green after.
- *all*: Open review draws `page` and `still`, each side loaded.
- *dropped*: every image the page loaded reads 200 again while the review waits; the review is then accepted through the Inbox, the task completes, and the same reads answer 404.
- *quiet*: with paths `page/**`, the command never runs, and the review shows no pair, no "No screenshots" line and no `screenshots` in its data.
- *evidence*: with the command `node fail.mjs` (exits 1), the review still waits, and Open review reads "No screenshots: `node fail.mjs` exited 1 at the head".

1 run of 1. No model: the scripted harness writes `SCRIPTED-RUN.md` and commits it.

**Anti-game:** graded on pixels decoded in the page and on blob-route reads, never on the review's data alone, so a reference that doesn't serve the image can't pass. The *quiet* leg reads `shots.log`, which the command appends to on every run.

**Not covered here:** the org-board limit. Only the user who started the run can load its images, since they are kept in that user's files; anyone else on an org board sees the "Couldn't load" box. The lab's own `screenshots` command (`packages/workstation/screenshots.mts`) is not graded here.

**Shared:** the lab's boot is `goals/workstation-lab/lab.mts`; Chromium comes through `goals/lib/playwright.mts`.

**Run:** `pnpm tsx goals/workstation-lab/a-review-shows-its-screenshots/run.mts`. It builds the lab's pages first.

**Controls:** on the same command. Each reddens only its own assertion:

- `GOAL_CONTROL=before-at-head`: the before shot is taken in the run's own checkout. *pair* and *edit* must FAIL (the screen reads unchanged, so its two pictures are the same, green on both sides).
- `GOAL_CONTROL=swapped`: the base's shots are kept as the after and the head's as the before. *edit* must FAIL alone.
- `GOAL_CONTROL=every-run`: the path filter is gone. *quiet* must FAIL alone.
- `GOAL_CONTROL=off`: no capture, as main was before this change. *pair*, *all* and *evidence* must FAIL.
- `GOAL_CONTROL=keep-images`: deleting a review's images does nothing. *dropped* must FAIL alone.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-01 | 8a785536 + this change, pre-commit | scripted harness | PASS (1 of 1) | *ui*: card `page` before [221,0,0] after [0,170,0]; Open review page, still; 6 blob reads; command ran 2×. *quiet*: command ran 0×, 0 pairs. *evidence*: the review waits, and the card reads "No screenshots: `node fail.mjs` exited 1 at the head" |
| 2026-12-01 | same | same | control `before-at-head`: *pair* FAIL as required | "the card draws [], not one pair whose two images loaded" |
| 2026-12-01 | same | same | control `swapped`: *edit* FAIL alone, as required | "the button reads [0,170,0] before and [221,0,0] after" |
| 2026-12-01 | same | same | control `every-run`: *quiet* FAIL alone, as required | the command ran at the head and the base, and the review showed 3 pairs |
| 2026-12-01 | same | same | control `off`: *pair*, *all*, *evidence* FAIL as required | the card drew nothing and read no blobs; no "No screenshots" line |
| 2026-12-02 | cd2567fc + FIX-3075 | scripted harness | PASS (1 of 1) | graded on Open review after the feed's review became one line: *ui* `page` before [221,0,0] after [0,170,0]; Open review page, still; 4 blob reads; command ran 2×. *quiet* 0×, 0 pairs. *evidence*: Open review reads "No screenshots: `node fail.mjs` exited 1 at the head" |
| 2026-12-02 | same | same | control `before-at-head`: *pair* and *edit* FAIL as required | "Open review's before and after of \"page\" are the same picture"; button [0,170,0] both sides |
| 2026-12-02 | d63fa064 + main merged, pre-commit | scripted harness | PASS (1 of 1) | *dropped*: the 3 images the page loaded read 200, 200, 200 while the review waited, and 404, 404, 404 once it was accepted and the task completed. The other legs read as on the FIX-3075 row |
| 2026-12-02 | same | same | control `keep-images`: *dropped* FAIL alone, as required | "after Accept the task is completed and the read route answers [200,200,200]" |
| 2026-12-04 | d63fa064 + main e82ff389 merged (judge removed, loopback lab has no credential) | scripted harness | PASS (1 of 1) | *dropped*: reads [200,200,200] while waiting, [404,404,404] after Accept; other legs as on the FIX-3075 row |
| 2026-12-04 | same | same | control `keep-images`: *dropped* FAIL alone, as required | "after Accept the task is completed and the read route answers [200,200,200]" |
| 2026-12-23 | 1c5ea52281 (PR 6817) + this change | n/a | PASS | Reads 200 while it waits, 404 once `done`; page and still drawn before and after; 0 runs on the quiet leg. Red before: it compared the task with the old word `completed` |
