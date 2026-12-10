---
"@flow-state-dev/app": minor
"@flow-state-dev/fsdev": minor
"@flow-state-dev/core": patch
---

New package `@flow-state-dev/app`: an app reads its settings (its kit's `config`, in `.flow-state/settings.json` under the kit's name, user scope then folder), its keys and its data folder from `.flow-state/` through `@flow-state-dev/app/host` (`resolveScopes`, `dataDir`, `kitSettings`, `readKeys`, `writeKey`, `resolveTrust`, `grantTrust`), and marks a config field the host acts on with authority with `trustedOnly` from `@flow-state-dev/app/kit`. A folder's own `.env` is read only once the folder is trusted, only fills names still unset, and never sets a proxy or a provider base URL; `~/.flow-state/.env` holds your own keys and outranks it. Core adds `@flow-state-dev/core/flow-state-dir` (the folder's names) and a kit factory's `configSchema`. **Breaking for fsdev:** `fsdev run`, `serve`, `dev` and `benchmark` no longer read a repository's `.env.local` until that repository is trusted (`fsdev init --trust` at its git root); until then fsdev names the skipped file on stderr. Move your keys to `~/.flow-state/.env`, or pass the file with `--dotenv`, which is still read as before (FIX-3176).

Docs: a new guide under Guides, "Start an app from a folder: `init`, `start`, and what `.flow-state/` holds", and a new `packages/app/README.md`
