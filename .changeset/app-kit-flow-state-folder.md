---
"@flow-state-dev/app": minor
"@flow-state-dev/fsdev": minor
"@flow-state-dev/core": patch
---

New package `@flow-state-dev/app`: an app reads its settings (its kit's `config`, in `.flow-state/settings.json` under the kit's name, user scope then folder), its keys and its data folder from `.flow-state/` through `@flow-state-dev/app/host` (`resolveScopes`, `dataDir`, `kitSettings`, `readKeys`, `writeKey`, `resolveTrust`, `grantTrust`), and marks a config field the host acts on with authority with `trustedOnly` from `@flow-state-dev/app/kit`. A folder's own `.env` is read only once the folder is trusted, only fills names still unset, and never sets a proxy or a provider base URL; `~/.flow-state/.env` holds your own keys and outranks it. Changing a trusted folder's commands or identity settings requires re-confirming trust. Core adds `@flow-state-dev/core/flow-state-dir` (the folder's names) and a kit factory's `configSchema`. **Breaking for fsdev:** `fsdev run`, `serve`, `dev` and `benchmark` no longer read the `.env.local` of a repository nobody has trusted; fsdev names each skipped file on stderr. Move your keys to `~/.flow-state/.env`, or pass the file with `--dotenv`, which is still read as before; `renderNextSteps` takes `envFile` so the printed commands pass it (FIX-3176).
