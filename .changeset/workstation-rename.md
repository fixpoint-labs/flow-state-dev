---
"@flow-state-dev/workstation": minor
"@flow-state-dev/app": minor
---

The Teammates app is now **Workstation**: the package is `@flow-state-dev/workstation` and its command is `flow-state` (FIX-3450). `flow-state init`, `start`, `serve` and the rest do what the old command did, and `flow-state` alone opens the app. "Teammates" is still the word for the agents on your team.

A setup made under the old name keeps working. The next `flow-state start` renames its settings section and its data folder to `workstation` and asks you to confirm nothing again; `~/Teammates` is still opened while you have no `~/Workstation`. Through 0.x a `TEAMMATES_*` variable is read as the `WORKSTATION_*` one, with a line at start naming it, and a plugin that fills `teammates.*` slots still loads. New plugins fill `workstation.*`.

- `createAppCli` takes `command`, the word a person types when it isn't the app's name, and `former`, the name an app had before; `openAppFolder` takes `former` too. `init`, `start` and `openAppFolder` rename what the old name left in the folder and in `~/.flow-state/`.

Docs: Workstation starter page, its plugins page and its deploy page (each now named for Teammates: package, command, variables, slot names, folder), the starters list and Run a starter; the app kit reference (`command`, `former`); redirects from the three old page addresses.
