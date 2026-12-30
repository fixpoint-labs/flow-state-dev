# app-kit › a plugin's section, item and sheet in Workstation's sidebar, beside built-ins that are fills too

**Issue:** FIX-3179, FIX-3272 (renamed from tabs to sections), FIX-3319 (a plugin's right-panel tab)
**Outcome:** A plugin adds a section, an item and a sheet to Workstation's sidebar without touching Workstation's code, and they look and behave like the built-in ones, which are fills of the same slots, drawn the same way.
**Input:** `fixtures/`: Workstation's own host (`packages/workstation/host.mts`) on a fresh store over a scratch checkout (`lab.config.mts`), with two plugin kits that require the `workstation` kit: `usage` (a section ordered after Direct Reports, an item in it that opens a sheet, and the sheet) `team-notes` (only an item in the built-in `workers` section, and its sheet) and `panel-log` (a tab of every teammate's right panel, and the sheet it opens), each fill an entry under `ui/`. Workstation's pages are built once from a scratch copy of its source and know no plugin. Restarted with `workstationSidebar().without(workstation.slots.sections, "workers")`. Held-out: any other section, item or sheet text, title or order must pass too.
**Signal:**
- `a:section`: the usage section is in the sidebar with its body drawn, under a header with its title whose markup is the built-in Direct Reports section's.
- `a:no-tab`: a section is part of the default sidebar, so the rail's tabs are *Direct Reports* and *Sessions* alone.
- `a:item-opens`: clicking the usage section's item opens its sheet over the conversation, the sheet's text in it.
- `a:item-only`: the team-notes item is in the Direct Reports section, after the team's rows, and opens its sheet.
- `a:panel-tab`: the panel-log tab is on the open teammate's right-panel rail, after Routines.
- `a:panel-body`: clicking it draws its body for the open teammate; another teammate's panel draws it for that one.
- `a:panel-sheet`: the tab's button opens the plugin's sheet.
- `a:panel-kept`: after a reload, that teammate opens on the plugin's tab again.
- `b:withheld`: restarted with Direct Reports withheld, no Direct Reports section is drawn.
- `b:others`: ...and the Usage section reads as it did before.
**Anti-game:** Reads only what headless Chromium draws in the sidebar's `nav`, the right panel and the sheet's dialog, never the kit's slots, the built files or the fills view's JSON. The sidebar's sections are floored with `tell.over`. A setup check refuses a run where Direct Reports wasn't drawn before it was withheld.
**Model:** n/a (no model is called)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-section-in-workstation/run.mts`
**Controls:**
- `GOAL_CONTROL=hand-drawn-built-ins`: the page is built with the built-in sections drawn by hand beside the slot's fills (D2's rejected alternative). Must fail `b:withheld`.
- `GOAL_CONTROL=no-panel-tabs`: the panel lists only its built-in tabs, as before the `panelTabs` slot. Must fail `a:panel-tab`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-11 | feat/FIX-3179-teammates-ui-slots (pre-push) | n/a | PASS | tabs workers, usage, contributors; Usage's header is Team's frame; the usage item opens "Spend this week" with its text; the team-notes item is in Team after its rows and opens "Team notes"; withheld: tabs workers, usage; Team and Usage read as before |
| 2026-12-11 | feat/FIX-3179-teammates-ui-slots (pre-push) | n/a | FAIL (expected) | `hand-drawn-built-ins`: b:withheld, "the withheld Contributors tab is still drawn: [workers, usage, contributors]" |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | PASS | after FIX-3272 renamed tabs to sections: sections workers, usage, contributors; Usage's header is Team's frame; no rail beside the default sidebar; the usage item opens "Spend this week"; the team-notes item is in Team after its rows; withheld: sections workers, usage; Team and Usage unchanged |
| 2026-12-16 | claude/project-thread-vqh0xp-build (pre-push) | n/a | FAIL (expected) | `hand-drawn-built-ins`: b:withheld, "the withheld Contributors section is still drawn: [workers, usage, contributors]" |
| 2026-12-17 | claude/project-thread-bf2qbp-s6 (pre-push) | n/a | PASS | a:panel-tab rail Routines 0, Log; a:panel-body Chief of Staff → "Log for teammates.chief-of-staff", Plugin Builder → "Log for teammates.plugin-builder"; a:panel-sheet opens "Panel log"; a:panel-kept Plugin Builder opens on Log after a reload; every earlier signal unchanged |
| 2026-12-17 | claude/project-thread-bf2qbp-s6 (pre-push) | n/a | FAIL (expected) | `no-panel-tabs`: a:panel-tab, "the plugin's tab isn't on the panel's rail after Routines; Chief of Staff's rail reads []" |
| 2026-12-22 | fix/FIX-3365 (pre-push) | n/a | PASS | after its page build moved to `goals/teammates-lab/lab.mts`; every signal unchanged |
| 2026-12-22 | fix/FIX-3365 (pre-push) | n/a | FAIL (expected) | `no-panel-tabs`: a:panel-tab, "the plugin's tab isn't on the panel's rail after Routines; Chief of Staff's rail reads []" |
| 2026-12-30 | FIX-3460 (pre-push) | n/a | PASS | withholds Direct Reports, since the Contributors section is gone; every signal |
| 2026-12-30 | FIX-3460 (pre-push) | n/a | FAIL (expected) | `hand-drawn-built-ins`: b:withheld |
| 2026-12-30 | FIX-3460 (pre-push) | n/a | FAIL (expected) | `no-panel-tabs`: a:panel-tab |
