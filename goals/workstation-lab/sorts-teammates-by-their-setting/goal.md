# workstation-lab › sorts teammates by their setting

**Issue:** FIX-3460
**Outcome:** Every teammate is in the sidebar's list its own setting names, *Direct Reports* or *Sessions*. A person can move one between them from the app, sees one list at a time, and keeps the rail in the order they put it in.
**Input:** `fixtures/`: a folder and the plugin `dock-crew` (packed and added through the real `add`), each with one worker per `userSession`, and one folder worker that says nothing. In both, the `ongoing` worker hands nothing on and the `as-needed` one does. A second folder has those two settings swapped and nothing else. The plugin also adds a sidebar of its own, *Tides*. Held-out: other names, plugins and counts must pass too.
**Signal:**
- `a:sorted`: each `ongoing` worker is under *Direct Reports* only, each `as-needed` one and the one that says nothing under *Sessions* only, each `none` one in neither, and the plugin's under *From plugins*, in both folders.
- `a:one-open`: with *Direct Reports*, *Sessions* or *Tides* picked, only its own content shows, and no *Experts* heading is drawn.
- `a:moved`: *Hire* starts on *Sessions*; a teammate hired into *Direct Reports* is there. *Edit* moves it, one worker of the folder and one of the plugin to the other list, the plugin's still under *From plugins*, and a reload keeps them.
- `a:order`: *Tides* goes above *Direct Reports* by drag and back by keyboard, each kept after a reload.
- `a:pinned`: Chief of Staff is the one pin on a fresh start, and has no Pin or Unpin button.
**Anti-game:** Reads only what headless Chromium draws, never `localStorage`, the roster or the slots' list. The folder's and the plugin's workers use the same settings, so sorting by where a worker came from can't pass, and the swapped folder rules out sorting by name, tools or delegates. The teammates drawn are floored with `tell.over`.
**Model:** n/a (no turn runs)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/sorts-teammates-by-their-setting/run.mts`
**Controls:**
- `GOAL_CONTROL=by-delegates`: a teammate is sorted by whether it hands work on, as before this change. Must fail `a:sorted`; `a:one-open` and `a:moved` fail with it.
- `GOAL_CONTROL=order-not-kept`: the rail's order is held in memory only. Must fail `a:order`.

The waiting dot on a closed list and on *More* is covered by `packages/workstation/test/sidebar.test.tsx` and `rail-order.test.tsx`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-30 | FIX-3460 (pre-push) | n/a | PASS | all five signals |
| 2026-12-30 | FIX-3460 (pre-push) | n/a | FAIL (expected) | `by-delegates`: a:sorted, and with it a:one-open and a:moved |
| 2026-12-30 | FIX-3460 (pre-push) | n/a | FAIL (expected) | `order-not-kept`: a:order only, back to the first order after a reload |
