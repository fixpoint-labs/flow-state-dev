# app-kit › a flow draws its main content in Workstation

**Issue:** FIX-3278
**Outcome:** A teammate whose work isn't a conversation opens on its work: the flow it runs on draws the main area, its conversation is in the screen and one tab away, and no other teammate changes.
**Input:** `fixtures/lab.config.mts`: Workstation's own host (`packages/workstation/host.mts`) on a fresh store and a scripted model, with one plugin, `contracts`: a worker flow of its own (`contracts-desk`), the teammate that runs on it (`fixtures/workforce/`), and the flow's screen. Workstation's pages are built once from a copy of its source and know no plugin. Held-out: any other flow, teammate or screen must pass too.
**Signal:**
- `a:opens`: picking the flow's teammate shows its table of contracts, with its conversation beside it, and the address names the tab.
- `a:others`: a teammate on the built-in flow has no tabs and shows its conversation.
- `a:record`: a row opens one contract, a second window on the same address shows it, and Back returns to the table.
- `a:talk`: a line sent in the screen is answered there, and both are in the Conversation tab.
- `a:errors`: the page logs no error.
**Anti-game:** A hollow pass matches every teammate, or one by name. So the flow is one the plugin adds, the fill names only that flow, and a teammate on another flow is opened after it.
**Model:** n/a (scripted)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-flow-draws-its-main-content/run.mts`
**Controls:**
- `GOAL_CONTROL=any-flow`: a screen shows for every flow's teammates. Must fail `a:others`.
- `GOAL_CONTROL=forget-tab`: the address leaves the open tab's record out. Must fail `a:record`.

`packages/workstation/test/content-tabs.test.tsx` covers a fill for one worker, opening from a reply, a task's follow-up, and a removed plugin.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | FIX-3278 (pre-push) | n/a | FAIL (expected) | `any-flow`: a:others only, Writer opened with the desk's screen |
| 2026-12-23 | FIX-3278 (pre-push) | n/a | FAIL (expected) | `forget-tab`: a:record only |
| 2026-12-23 | FIX-3278 (pre-push) | n/a | PASS | every signal |
