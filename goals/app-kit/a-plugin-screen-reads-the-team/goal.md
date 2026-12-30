# app-kit › a plugin's screen reads the team, its tasks and its conversations

**Issue:** FIX-3412
**Outcome:** A plugin's screen shows the team and its tasks, and puts words in a teammate's own conversation, with the client Workforce publishes and none of Workforce's names typed out.
**Input:** `fixtures/lab.config.mts`: Workstation's own host (`packages/workstation/host.mts`) on a fresh store and a scripted model, with one plugin, `team-digest`: a sidebar row and a sheet that imports `createWorkforceClient`, `rosterView` and `inboxViewRef` from `@flow-state-dev/workforce/browser` and `useClient` from `@flow-state-dev/react`. Workstation's pages are built once from a copy of its source and know no plugin. Held-out: any other name that entry exports must work too.
**Signal:**
- `a:team`: the sheet names every teammate the sidebar does.
- `a:tasks`: it lists no task, then the one Chief of Staff files, done, with no reload.
- `a:message`: what the sheet's button asks Writer is in the conversation Workstation opens for Writer, once.
**Anti-game:** A hollow pass bundles a second copy of the client into the plugin, or writes to a conversation of its own. So the fill is built by the host's own bundler, which leaves every `@flow-state-dev/*` import to the page, and the message is read in the conversation Workstation itself opens, in headless Chromium.
**Model:** n/a (scripted)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-screen-reads-the-team/run.mts`
**Controls:**
- `GOAL_CONTROL=no-library`: the page doesn't supply Workforce's client. Must fail all three.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | FIX-3412 (pre-push) | n/a | FAIL (expected) | `no-library`: all three, the sheet says the library isn't supplied |
| 2026-12-23 | FIX-3412 (pre-push) | n/a | PASS | all three signals |
