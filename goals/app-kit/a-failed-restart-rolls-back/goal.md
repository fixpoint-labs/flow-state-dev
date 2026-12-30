# app-kit › a failed restart rolls back

**Issue:** FIX-3191
**Outcome:** When a restart the app asked for fails, whether its server fails to build or a settings file fails to load, the app kit puts back the settings files of the last good start, starts once more, and the settings page shows what failed and what was put back. Nothing else rewrites settings.
**Input:** An app in its own package (`fixture/undo-app`) built only on `createAppCli`: one kit whose `config` is its settings, a flow that answers its title and pid, and the kit's admin flow, through which the run saves and restarts as the page does. Its start hook rejects a title starting with "bad", rejects every start while the run's `fail-all` file exists, and appends each start's pid to the run's `starts.log`. The Settings screen (`page.tsx`) is the kit's `SettingsStatus` over `useAppSettings`, built by the run into `dist/`. A temp home and a temp, trusted working root.
**Signal:**
- `a:answers`, `a:title`, `a:file`: after a good start with title A, a save of title "bad B" and the admin flow's restart, a new pid answers on the same port with title A, and `settings.json` equals its text at the good start.
- `e:named`, `e:no-value`: headless Chromium opens the page, which names `undo-app.title` as put back and where the failed version is kept, and never shows the value that failed.
- `b:answers`, `b:title`, `b:file`: the same after writing bad JSON to `settings.json` by hand.
- `c:exit`, `c:two-starts`, `c:file`: when every start now fails, the command exits non-zero after exactly two child starts, and `settings.json` is the last good text.
- `d:exit`, `d:untouched`: a cold `start` on bad settings exits non-zero and leaves `settings.json` byte for byte as written.
**Anti-game:** Reads HTTP answers, pids, the starts log, the command's exit and the files on disk; never `last-failure.json` alone, a helper's return or the view's JSON for legs a to d. The fixture's sources import nothing from `@flow-state-dev/workstation` or `@flow-state-dev/fsdev` (checked).
**Model:** n/a (no model is called)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-failed-restart-rolls-back/run.mts`
**Controls:** patches the module as the code loads (`goals/lib/module-patch`), nothing written to the checkout.
- `GOAL_CONTROL=no-rollback`: `start` (`packages/app/src/host/cli/cli.ts`) never puts settings back. Must fail `a:answers`. Runs leg a only.
- `GOAL_CONTROL=rollback-cold`: every failed start puts settings back, a cold one included. Must fail `d:untouched`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-12 | fix/FIX-3191-failed-restart-rollback (pre-push) | n/a | PASS | a: pid → (failed start) → new pid on the same port, title "Title A", settings.json equals the good start's text; e: the page named `undo-app.title` and `failed-settings.json`; b: bad JSON undone; c: exit 1 after 2 child starts; d: cold start exited 1, file untouched |
| 2026-12-12 | fix/FIX-3191-failed-restart-rollback (pre-push) | n/a | FAIL (expected) | `no-rollback`: a:answers (no new server after the failed restart; "Unexpected error: this title is rejected") |
| 2026-12-12 | fix/FIX-3191-failed-restart-rollback (pre-push) | n/a | FAIL (expected) | `rollback-cold`: d:untouched (the cold start rewrote settings.json to the last good text) |
| 2026-12-12 | fix/FIX-3191-failed-restart-rollback (review fixes, pre-push) | n/a | PASS | after the record-ownership, read-guard, partial put-back and fail-closed fixes: a, e, b, c, d as above |
| 2026-12-12 | fix/FIX-3191-failed-restart-rollback (review fixes, pre-push) | n/a | FAIL (expected) | `no-rollback`: a:answers · `rollback-cold`: d:untouched (patches now target `const undo = afterRestart && `) |
| 2026-12-12 | fix/FIX-3191-failed-restart-rollback (records per scope, pre-push) | n/a | PASS | a, e (page names `failed-settings.folder.json`), b, c, d as above; controls `no-rollback` (a:answers) and `rollback-cold` (d:untouched) held |
| 2026-12-12 | fix/FIX-3191-failed-restart-rollback (architect pass, pre-push) | n/a | PASS | a, e, b, c, d as above, Teammates' own undo gone; controls `no-rollback` (a:answers) and `rollback-cold` (d:untouched) held, patches now on `const undo = afterRestart ? ` |
| 2026-12-23 | 963b5a73f7 (main) | n/a | FAIL | *a:answers*: since FIX-3227 the parent's copy of the settings is taken after the bad save, so nothing went back and the command ended |
| 2026-12-23 | 7c8dbc3aab (settings fall back to the last ready when nothing else went back) | n/a | PASS | a, e, b, c, d. The install goal's leg b passes on the same commit, and plugins-from-the-page passes: a setting saved beside a broken plugin is still kept |
