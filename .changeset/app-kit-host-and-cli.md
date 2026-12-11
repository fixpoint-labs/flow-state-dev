---
"@flow-state-dev/app": minor
"@flow-state-dev/fsdev": minor
"@flow-state-dev/core": minor
"@flow-state-dev/engine": patch
"@flow-state-dev/shift-manager": patch
---

An app on the app kit gets its command line from `createAppCli` (`@flow-state-dev/app/host`): `init [folder] [--trust]` makes the folder's `.flow-state/` and trusts it only when you confirm (a yes on a terminal, or `--trust`); `start [folder]` serves the app on the kit's one host, restarting it when it exits with code 75 and, only under `--watch`, when a file changes; `doctor [folder]` reports the folder's settings, trust, refused env names and each coding harness's readiness. With no folder named, `start` opens the current folder when it holds `.flow-state/settings.json`, else the app's default folder, and its banner says which. `createAppCli({ principals: "multi" })` serves many people from one process: each model call uses its own principal's keys, never written to `process.env`, and a call with no principal is refused. Also from `./host`: `runAppHost`, the host `fsdev dev` and Shift Manager now serve through, and `requestRestart()`.

fsdev adds `fsdev init [--trust]`, which trusts the repository fsdev runs in so it reads the repository's `.env.local` again; the line fsdev prints for a skipped file now names it. Core's `createModelResolver` takes `keyEnv`, the environment it reads provider and gateway keys from (default `process.env`), and a model call's options carry the run's `principal`, which the engine now passes on every call (FIX-3181).
