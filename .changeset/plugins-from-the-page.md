---
"@flow-state-dev/app": minor
"@flow-state-dev/teammates": patch
---

Plugins can be installed, exported and turned off, on or away from an app's own page, behind a secret made at each start (FIX-3227).

- **The start secret.** `start` makes a random secret each time it runs, writes it to `.flow-state/data/<app>/start-secret` (readable by your account only), opens the page with it in the address (`?fsd-start-secret=…`, also printed on the `App:` line), and hands it to each server it starts. A launcher on `FSDEV_LAUNCHER=ipc` gets it as `startSecret` on every `ready` event. On the page, `withStartSecret` (from `@flow-state-dev/app/react`) wraps the client's fetch: it keeps the secret for the tab's session, takes it off the address bar, and sends it as `x-fsd-start-secret` on the admin flows' requests.
- **A guarded admin flow.** `restart` moves from `app-admin` to a new flow, `app-admin-guarded` (`APP_ADMIN_GUARDED_FLOW`), beside `stagePlugin`, `previewPlugin`, `applyPlugin`, `turnPluginOn`, `turnPluginOff` and `removePlugin`. Each needs the folder's operator and the start secret. On a host that runs the framework's development-default resolver (no `resolvePrincipal`), every one of them is refused; its settings views and saves work as before. `appAdmin(...)` and `opened.admin(...)` now answer `flows` (both flows) in place of `flow`: pass `...admin.flows` to `createFlowState`.
- **Stage, preview, Apply.** A pack's bytes are posted to `APP_PLUGIN_UPLOAD_PATH` (read up to the 20 MB plugin limit, then refused with nothing kept), or, only where the server is your own machine (loopback, one person, no `<APP>_TRUST_PROXY`), a git address is staged with `stagePlugin`. Nothing is installed or enabled until `applyPlugin` names the hash `previewPlugin` showed; a tree changed since is refused. A change applies on the restart you approve.
- **Export.** `APP_PLUGIN_EXPORT_PATH` answers an enabled plugin's tree as a `.fsd-plugin.tgz`, unbuilt, so added in another folder it enables the same hash.
- `add` from git now caps a clone at the plugin limit while it downloads and sizes its files before writing them. An enable records where its tree came from (`source` on `PluginEnable`); `disablePlugin` drops one.
- Teammates opens its page with the start secret and sends it on every admin request, so *Restart now* keeps working; a Teammates page opened without it (an old bookmark) is refused a restart until it is reopened from `teammates start` or the desktop app.
