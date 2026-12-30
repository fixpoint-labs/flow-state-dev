# workstation-lab › pins a teammate to the rail, switches the list panel between sidebars, folds the right panel

**Issue:** FIX-3272
**Outcome:** A person keeps the teammates they use pinned on a rail, switches the left panel between the default sidebar and a plugin's own sidebar, and folds either panel, and the app opens the same way next time.
**Input:** Workstation's own host on a fresh store over a scratch checkout, with two plugins of `goals/app-kit/a-plugin-section-in-workstation`: `usage` (a section of the default sidebar, an item, a sheet) and `ledger` (a sidebar of its own). Pages built once from a scratch copy of the package's source. Held-out: any other teammate, sidebar title or order must pass too; the run picks the teammates to pin and open from the roster it reads.
**Signal:**
- `a:pinned`: the rail starts with the lead's pin alone; Pin in a teammate's header adds it, and clicking it there opens that teammate's conversation.
- `a:plugin-sidebar`: the rail's sidebars are Direct Reports, Sessions, then Ledger (the usage section is no icon); clicking Ledger shows its body and hides the default sidebar.
- `a:reload`: after a reload the rail has the same pins and the same open sidebar.
- `a:right-fold`: folding the right panel (its open tab, or its header's fold when it has one tab and so no rail) leaves its rail; clicking a tab opens it again.
- `a:folds-kept`: the left panel folded and the right panel folded are both still folded after a reload.
**Anti-game:** Reads only what headless Chromium draws in the two rails and panels, never `localStorage`, the kit's slots or the fills view. The team and the pins before any are floored with `tell.over`.
**Model:** n/a (no model is called)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/pins-a-teammate-to-the-rail/run.mts`
**Controls:**
- `GOAL_CONTROL=pins-not-kept`: pins are held in memory only. Must fail `a:reload`.
- `GOAL_CONTROL=folds-not-kept`: the right panel's fold is held in memory only. Must fail `a:folds-kept`.
- Today's `main`: no Pin button. Must fail `a:pinned`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | PASS | rail Chief of Staff, Researcher; the Researcher pin opens Researcher; Usage on the rail shows its list in place of the team's; after a reload the same pins, Usage open; the right panel folds to its 1 tab and opens again |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | FAIL (expected) | `pins-not-kept`: a:reload, before ["Chief of Staff","Researcher"], after ["Chief of Staff"] |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | PASS | sidebars slot: no pins, then rail Researcher; the Researcher pin opens Researcher; Team, Ledger on the rail, Ledger shows its sidebar in place of the default one; after a reload rail Researcher, Ledger open; the right panel folds to 1 tab and opens again |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | FAIL (expected) | `pins-not-kept`: a:reload, before ["Researcher"], after [] |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | PASS | with a:folds-kept: no pins, then rail Researcher; Team, Ledger on the rail; after a reload rail Researcher, Ledger open; right panel folds and opens; both panels still folded after a reload |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | FAIL (expected) | `folds-not-kept`: a:folds-kept, "after a reload the left panel is folded and the right open" |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | PASS | one-tab right panel has no rail, its header folds it: a:right-fold folds to 1 tab and opens again; a:folds-kept both panels still folded after a reload |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | FAIL (expected) | `folds-not-kept`: a:folds-kept, "after a reload the left panel is folded and the right open" |
| 2026-12-30 | FIX-3460 (pre-push) | n/a | PASS | after the rail always shows: Chief of Staff, then Plugin Manager pinned; Direct Reports, Sessions, Ledger on the rail |
| 2026-12-30 | FIX-3460 (pre-push) | n/a | FAIL (expected) | `pins-not-kept`: a:reload |
| 2026-12-30 | FIX-3460 (pre-push) | n/a | FAIL (expected) | `folds-not-kept`: a:folds-kept; its patch now names `src/lib/foldable.ts`, where the fold moved |
