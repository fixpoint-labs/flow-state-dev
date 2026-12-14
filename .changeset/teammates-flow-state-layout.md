---
"@flow-state-dev/teammates": minor
"@flow-state-dev/app": patch
"@flow-state-dev/fsdev": patch
---

Teammates runs from the folder it works in, on the app kit's `.flow-state/` layout (FIX-3169). This replaces the `teammates.json` / `.env.local` / `.teammates/` app folder the pending Teammates changesets describe.

- **One folder.** `teammates init` in a repository makes it a Teammates folder; `teammates start` with no folder opens this one when it holds `.flow-state/settings.json`, else `~/Teammates`. Settings live in `.flow-state/settings.json` under `teammates` (committed); the store and coding runs in `.flow-state/data/teammates/` (ignored). The team works in the repository holding the folder: there is no `workdir` setting any more, and no `port` setting (`--port`, default 4400).
- **Trust.** `setup`, `checks`, `harness` and `user` from a folder are used only once the folder is trusted with `teammates init` (or `init --trust`); a cloned repository's commands never run before that, and `doctor` says the folder is untrusted.
- **Keys** typed on the Settings screen are saved to the folder's key file, `.flow-state/.env`, which every app opened on that folder shares. Keys are per install: `~/.flow-state/.env` is not read for them, and a key left there is named at start.
- **Old layout refused.** `init`, `start` and `doctor` refuse a folder holding `teammates.json`, `.teammates/` or `kits/<name>/kit.json` by name, and read, move or delete nothing. Move what you keep into `.flow-state/`.
- **Variables.** `TEAMMATES_WORKDIR`, `TEAMMATES_APP` and `TEAMMATES_PORT` are gone. The other `TEAMMATES_*` variables still pin their setting, read only from where Teammates was started, never from a `.env` file.
- **Server installs.** `teammates init` makes a folder that isn't in a repository into one; a folder inside a repository works in it (a monorepo package), unless that repository's top is your home directory or above it, which `init` and `start` refuse. Command refusals now print on stdout, as the kit's other commands do; `teammates -v` is gone (use `--version`). The Docker image keeps its folder at `/data/app` (a git repository) and sets `HOME=/data/home`, so trust survives a new container (keys saved on the Settings screen live in the folder, in the volume); `install.sh` makes `/var/lib/teammates/app` the same way. A volume or folder on the old layout stops with the refusal.
- `@flow-state-dev/app`: `start` refuses a folder on the old layout by name (with no folder named, the current one) instead of opening the default folder past it. `createAppCli({ pages })` names the app's pages as `fsdev dev --app` does, when they aren't the package's root. `createAppCli({ pageMeta })` adds `<meta>` names to every page `start` serves. With `gitRepository`, `init` refuses a folder in a git repository whose top is `$HOME` or above it (a home directory under git), naming that repository and `git init <folder>`, before it writes anything; `workingRepositoryTop` is that check for an app's `start` hook. `repositoryTop`, `workingRepositoryTop` and `openAppFolder` are exported from `./host`, and the admin flow's names and the keys route's address from `./react`.
- `@flow-state-dev/fsdev`: `executeDevCommand` and its `DevCommandOptions` and `DevServer` types are no longer exported; Teammates was their last user. Run `fsdev dev`, or serve through the app kit's `runAppHost`.

Docs: `catalog/starters/teammates.md` and the package README move to the folder layout, the trust step and the key file.
