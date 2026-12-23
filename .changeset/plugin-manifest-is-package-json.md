---
"@flow-state-dev/app": minor
"@flow-state-dev/teammates": patch
---

A plugin's manifest is its `package.json` (FIX-3337). `name`, `version` and `description` are npm's own fields; the FSD range moves from `host["flow-state-dev"]` to `peerDependencies["@flow-state-dev/core"]` and is read as an npm range (`^0.7.0`, `>=0.7.0 <0.8.0`, `||`); `required` and `config` move under a `flowState` key, whose unknown keys are refused by name. A `package.json` without `flowState` is not a plugin, and a scoped name is refused. Every other npm key (`scripts`, `devDependencies`, `type` and the rest) is the author's and is not read.

Breaking: a plugin folder that still has a `plugin.json` no longer loads, and `add` refuses it; the message says where each field goes. `pack` (and `share`) moves a source folder's `plugin.json` into its `package.json`, keeping the author's other keys, deletes it, and says so. An installed copy must be packed and added again. `pack` writes `flowState.config` from the kit's `configSchema`, archives only what `package.json` → `files` names when it names anything (`package.json` always, `node_modules` never), and refuses a `flowState.required` file that `files` leaves out. The Settings page reads `flowState.config`. Teammates' Plugin Builder writes drafts with a `package.json`.
