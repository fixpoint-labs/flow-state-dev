# app-kit › a plugin's teammates are in one place in the sidebar

**Issue:** FIX-3414
**Outcome:** A person who installs a plugin with teammates still finds their own team where it was, and can fold the plugin's away.
**Input:** Workstation over a fresh folder, with one teammate of the user's own (Gardener) and the fixture plugin `field-crew` (`fixtures/plugin/`: Surveyor and Mapper, both under *Sessions*, as Gardener is), packed and added to the user scope through the real `add`. Workstation's pages are built once from a copy of its source. Held-out: any other plugin's name and teammates must pass too.
**Signal:**
- `a:grouped`: Surveyor and Mapper are under *Field Crew* in *From plugins*, and nowhere else. Gardener isn't there.
- `a:folded`: folded, neither shows, still after a reload, and every other section reads as before.
**Anti-game:** A hollow pass sorts by name, or takes every teammate that isn't built in. The user's own teammate comes from the same scope as the plugin.
**Model:** n/a (no turn runs)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/plugin-teammates-in-one-place/run.mts`
**Controls:**
- `GOAL_CONTROL=mixed`: the sidebar doesn't know where a teammate came from. Must fail `a:grouped` and `a:folded`.

A folded section that says one of its teammates waits on you is covered by `packages/workstation/test/teammate-lists.test.tsx`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | FIX-3414 (pre-push) | n/a | FAIL (expected) | `mixed`: both; Surveyor in Team, Mapper in Experts beside the user's own |
| 2026-12-23 | FIX-3414 (pre-push) | n/a | PASS | both signals |
| 2026-12-30 | FIX-3460 (pre-push) | n/a | PASS | after *Direct Reports* and *Sessions*: both signals, read under *Sessions* |
| 2026-12-30 | FIX-3460 (pre-push) | n/a | FAIL (expected) | `mixed`: both; the plugin's two are among the user's own under *Sessions* |
