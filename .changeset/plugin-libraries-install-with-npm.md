---
"@flow-state-dev/app": minor
"@flow-state-dev/engine": patch
"@flow-state-dev/core": patch
---

A plugin can use npm libraries (FIX-3337). Its `package.json` → `dependencies` names them and its `package-lock.json`, now required alongside, pins them; `pack` ships the lockfile and leaves each library as an import, and the kit imports it from the plugin's own `node_modules`. `add`'s card lists every library and marks the ones with an install script; after the yes, `add` runs your `npm ci --omit=dev --omit=peer` in a temp copy of exactly the tree it showed, against one registry, with no npm config of yours, no tokens and a throwaway `HOME`. A lockfile entry fetched from anywhere but that registry, by its scheme, is refused (a Git library included), as is an `.npmrc` in the plugin, and so is `add` itself when no `npm` is on `PATH`. The enabled hash now covers the installed libraries, so a changed library turns the plugin off at the next start.

Install scripts stay off under safe mode, which is on unless your user `settings.json` sets `plugins.safeMode` to `false`. The card has a switch per plugin to allow them (the terminal asks before the yes; the Plugins page has a checkbox), remembered for that tree hash only, so a new version asks again. The switch covers the libraries' scripts only: the plugin's own lifecycle scripts never run at Add. The admin `PreviewAnswer` now requires `safeMode`.

Developer mode: `link <plugin-dir> [folder]` loads a plugin from its source folder on this machine, shown with its files and hash first. FSD runs nothing there; your own `npm install` and tests work as usual, and the folder's `node_modules` and `.git` are left out of the hash. Any other edit turns it off until you link it again. Only a folder you own, and that no one else can write, is linked or loaded. The Plugins page marks it as developer, with Turn off to unlink it.

`pack` now holds a kit to its `package.json` both ways: a plugin kit in the kit's `requires` must be a peer dependency, and a plugin it imports must be in `requires`. A `@flow-state-dev/*` peer other than core is checked against the version the host has installed.

Core: `KitFactory` carries the kit's `requires`. Engine: the folder gate reads an installed plugin's `node_modules` into its hash, and a developer-mode enable (`developer`) from its source folder.
