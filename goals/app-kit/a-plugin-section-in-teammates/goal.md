# app-kit › a plugin's section, item and sheet in Teammates' sidebar, beside built-ins that are fills too

**Issue:** FIX-3179, FIX-3272 (renamed from tabs to sections)
**Outcome:** A plugin adds a section, an item and a sheet to Teammates' sidebar without touching Teammates' code, and they look and behave like the built-in ones, which are fills of the same slots, drawn the same way.
**Input:** `fixtures/`: Teammates' own host (`packages/teammates/host.mts`) on a fresh store over a scratch checkout (`lab.config.mts`), with two plugin kits that require the `teammates` kit: `usage` (a section ordered between Team and Contributors, an item in it that opens a sheet, and the sheet) and `team-notes` (only an item in the built-in `workers` section, and its sheet), each fill an entry under `ui/`. Teammates' pages are built once from a scratch copy of its source and know no plugin. Restarted with `teammatesSidebar().without(teammates.slots.sections, "contributors")`. Held-out: any other section, item or sheet text, title or order must pass too.
**Signal:**
- `a:section`: the usage section is in the sidebar with its body drawn, under a header with its title whose markup is the built-in Team section's.
- `a:no-rail`: a section is part of the default sidebar, so with no plugin sidebar and no pin no rail is drawn.
- `a:item-opens`: clicking the usage section's item opens its sheet over the conversation, the sheet's text in it.
- `a:item-only`: the team-notes item is in the Team section, after the team's rows, and opens its sheet.
- `b:withheld`: restarted with Contributors withheld, no Contributors section is drawn.
- `b:others`: ...and the Team and Usage sections read as they did before.
**Anti-game:** Reads only what headless Chromium draws in the sidebar's `nav` and the sheet's dialog, never the kit's slots, the built files or the fills view's JSON. The sidebar's sections are floored with `tell.over`. A setup check refuses a run where Contributors wasn't drawn before it was withheld.
**Model:** n/a (no model is called)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-section-in-teammates/run.mts`
**Controls:**
- `GOAL_CONTROL=hand-drawn-built-ins`: the page is built with the built-in sections drawn by hand beside the slot's fills (D2's rejected alternative). Must fail `b:withheld`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-11 | feat/FIX-3179-teammates-ui-slots (pre-push) | n/a | PASS | tabs workers, usage, contributors; Usage's header is Team's frame; the usage item opens "Spend this week" with its text; the team-notes item is in Team after its rows and opens "Team notes"; withheld: tabs workers, usage; Team and Usage read as before |
| 2026-12-11 | feat/FIX-3179-teammates-ui-slots (pre-push) | n/a | FAIL (expected) | `hand-drawn-built-ins`: b:withheld, "the withheld Contributors tab is still drawn: [workers, usage, contributors]" |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | PASS | after FIX-3272 renamed tabs to sections: sections workers, usage, contributors; Usage's header is Team's frame; no rail beside the default sidebar; the usage item opens "Spend this week"; the team-notes item is in Team after its rows; withheld: sections workers, usage; Team and Usage unchanged |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | FAIL (expected) | `hand-drawn-built-ins`: b:withheld, "the withheld Contributors section is still drawn: [workers, usage, contributors]" |
