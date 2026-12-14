---
"@flow-state-dev/app": minor
"@flow-state-dev/fsdev": minor
"@flow-state-dev/shift-manager": patch
---

An app on the app kit gets its command line from `createAppCli` (`@flow-state-dev/app/host`): `init [folder] [--trust]` makes the folder's `.flow-state/` and trusts it only when you confirm (a yes on a terminal, or `--trust`); `start [folder]` serves the app on the kit's one host and restarts it when it exits with code 75, never on a file change; `doctor [folder]` reports the folder's settings, trust, refused env names and each coding harness's readiness. With no folder named, `start` opens the current folder when it holds `.flow-state/settings.json`, else the app's default folder, and its banner says which. `createAppCli({ principals: "multi" })` serves many people from one process: every principal's model calls use the keys `start` read. Keys are per install on every host: they come from the launch environment, `--dotenv` and the trusted folder's `.flow-state/.env`, shared by every app opened on that folder; no user `.env` is read for keys, and the admin keys route (the Settings screen) saves to the folder's `.flow-state/.env`, refusing the user scope by name and naming `<app> init --trust` on a folder nobody trusted. A key left in `~/.flow-state/.env` is named at start and in `doctor`, not read. The keys view's `keyFile` names the folder's file. Also from `./host`: `runAppHost`, the host `fsdev dev` and Shift Manager now serve through, and `requestRestart()`.

fsdev adds `fsdev init [--trust]`, which trusts the repository fsdev runs in so it reads the repository's `.env.local` again; the line fsdev prints for a skipped file now names it (FIX-3181, FIX-3212).
