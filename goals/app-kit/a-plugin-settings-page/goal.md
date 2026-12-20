# app-kit › a plugin's settings page, drawn from its package.json, saved by the operator alone

**Issue:** FIX-3180
**Outcome:** A plugin gets a working settings page in any app on the kit from its `package.json` → `flowState.config` alone, a value the operator saves there is the value the plugin reads, and nobody else can save one.
**Input:** A folder with a hand-written `package.json` (with the host range in `peerDependencies["@flow-state-dev/core"]`) in `.flow-state/plugins/team-plugin/` whose `flowState.config` holds a string, an enum, a number, a nested object, an array of strings and a field marked `"x-fsd-trustedOnly": true`; the same plugin in the user scope as `my-plugin`; both enabled, the folder trusted. A second folder nobody trusted, with the plugin not enabled. A host (`fixtures/server.mts`) serving the app kit's admin flow and keys route, signing callers in by a cookie; a page (`fixtures/page.tsx`) that lists one `PluginSettingsPage` per plugin and knows none.
**Signal:**
- `a:folder-file`: as the operator, after typing and saving in a real browser, the folder `settings.json` → `plugins.team-plugin` holds the typed values, nested ones included.
- `a:read`: `kitSettings(plugin kit, { key: "plugins.team-plugin" }).read` returns them; the `trustedOnly` field only once the folder's trust confirms it (`grantTrust` with the plugin's kit), the epic's A1 (b).
- `a:user-scope`: the user plugin's value lands in the user file, not the folder's (D2).
- `a:trusted-note`: the `trustedOnly` field is drawn with its "runs on this machine" note, and once saved to the folder the page says the next start needs `init` on this machine (no save grants trust).
- `a:status`: the page shows the last failed start (a record planted in the app's data folder), and after a save that a restart applies it.
- `b:refused`: as a second principal the host signed in, the page draws no form, the settings view is refused, the save fails and the keys route answers 403.
- `b:unchanged`: the folder and user `settings.json` and the install's `.env` are byte-for-byte unchanged by the second principal.
- `c:keys`: the keys route sets a key in the install's `.env` (the trusted folder's; keys are per install, FIX-3230) at mode 0600, and the keys view says where it is from and carries no value; a name off the allowlist (400), a value over 4096 bytes (400), a value `parseEnv` wouldn't read back (400), a cross-site request (403) and a non-JSON one (415) are refused.
- `d:untrusted`: on the folder nobody trusted, its plugin is listed as untrusted with no fields.
**Anti-game:** Asserts on the files on disk and on the plugin's own zod reader, never on the form's state or the action's answer. The page's text is floored with `tell.over`.
**Model:** n/a (no model is called)
**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-settings-page/run.mts`
**Controls:**
- `GOAL_CONTROL=no-operator-check`: the host signs every caller in as the operator, so the flow's check can't tell the second principal from the operator. Must fail `b:unchanged`; it also fails `b:refused`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-11 | feat/FIX-3180-plugin-settings-pages (pre-push) | n/a | PASS | folder file `plugins.team-plugin` = typed values incl. `limits.{perHour,label}`; read before confirm omits `setup`, after `grantTrust` includes it; user file `plugins.my-plugin` = `{"greeting":"just mine"}`; keys route set 200 / off-list 400 / 4097 bytes 400 / `#` 400 / cross-site 403 / text 415, `.env` mode 600, view `{from:"user"}`; second principal: 0 forms, view refused, save failed, keys 403; untrusted folder lists the plugin "Untrusted" with no fields |
| 2026-12-11 | feat/FIX-3180-plugin-settings-pages (pre-push) | n/a | FAIL (expected) | `no-operator-check`: b:refused (2 forms drawn, view answered, save completed, key set), b:unchanged (folder file and `.env` changed) |
| 2026-12-11 | feat/FIX-3180-plugin-settings-pages, EM additions (pre-push) | n/a | PASS | same readings, plus: the planted last failed start is shown, the trustedOnly save says "applies from the next start only once `init` confirms it", and "Settings changed since this server started. Restart to apply them." after the save; action renamed `saveSettings`, view `settings` |
| 2026-12-11 | feat/FIX-3180-plugin-settings-pages, EM additions (pre-push) | n/a | FAIL (expected) | `no-operator-check`: b:refused (2 forms, view answered, save completed, key set), b:unchanged (folder file and `.env` changed) |
| 2026-12-14 | fix/FIX-3182-closure-goal on main `aa7dad526d` (pre-push) | n/a | FAIL (stale check) | the closure's re-run: `a` timed out waiting for the form, the plugin listed `not compatible` for want of the `host` range FIX-3173's `plugin.json` requires; then `c:keys` read the user `.env`, where keys no longer go (FIX-3230) |
| 2026-12-14 | same, check updated: `plugin.json` names `host`, the key file is the install's | n/a | PASS | as on 2026-12-11; keys route set 200 / 400 / 400 / 400 / 403 / 415, the install's `.env` mode 600, view `{from:"folder"}` |
| 2026-12-14 | same | n/a | FAIL (expected) | `no-operator-check`: b:refused (2 forms, view answered, save completed, key set), b:unchanged (folder file and `.env` changed) |
