# teammates-lab › pins a teammate to the rail, switches the list panel by rail tab, folds the right panel

**Issue:** FIX-3272
**Outcome:** A person keeps the teammates they use pinned on a rail that is always in reach, switches the left panel between the team and each plugin's tab, and folds either panel, and the app opens the same way next time.
**Input:** Teammates' own host on a fresh store over a scratch checkout, with the `usage` plugin of `goals/app-kit/a-plugin-tab-in-teammates` (a tab, an item, a sheet). Pages built once from a scratch copy of the package's source. Held-out: any other teammate, tab title or order must pass too; the run picks the teammate to pin from the roster it reads.
**Signal:**
- `a:pinned`: Pin in a teammate's header adds it to the rail after the default pin, and clicking it there opens that teammate's conversation.
- `a:reload`: after a reload the rail has the same pins and the same open rail tab.
- `a:plugin-tab`: the plugin's tab is an icon on the rail; clicking it shows its list and hides the team's.
- `a:right-fold`: clicking the right panel's open tab folds the panel and leaves its rail; clicking a tab opens it again.
**Anti-game:** Reads only what headless Chromium draws in the two rails and panels, never `localStorage`, the kit's slots or the fills view. The team and the default pins are floored with `tell.over`.
**Model:** n/a (no model is called)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/teammates-lab/pins-a-teammate-to-the-rail/run.mts`
**Controls:**
- `GOAL_CONTROL=pins-not-kept`: pins are held in memory only. Must fail `a:reload`.
- Today's `main`: no Pin button. Must fail `a:pinned`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | PASS | rail Chief of Staff, Researcher; the Researcher pin opens Researcher; Usage on the rail shows its list in place of the team's; after a reload the same pins, Usage open; the right panel folds to its 1 tab and opens again |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | FAIL (expected) | `pins-not-kept`: a:reload, before ["Chief of Staff","Researcher"], after ["Chief of Staff"] |
