---
"@flow-state-dev/app": minor
"@flow-state-dev/engine": patch
---

A plugin can depend on other plugins (FIX-3337). Each peer dependency in its `package.json` that isn't a host package (`@flow-state-dev/*`) names a plugin it needs, written one of three ways: a version range (`"tally": "^2.1.0"`, fetched from `registry.npmjs.org`), a Git address (`"board": "git+https://github.com/acme/board.git#v1"`, cloned at that tag or branch from a public host, with none of your machine's git credentials), or a folder (`"base": "file:../base"`, never fetched: it must already be installed and on).

`add`, from the terminal or the Plugins page, shows one approval for the plugin and every plugin it pulls in that this app doesn't have yet, each with its source, version and tree hash; one yes installs and enables them all, or none. A dependency is installed once per app, as a plugin of its own, at the highest version every plugin that needs it accepts; an installed copy that satisfies every range is reused (turned on if it is off), and a newer one shows as a replacement. Two ranges that share no version are refused before anything changes, naming both plugins and both ranges; so are plugins that need each other. A folder dependency that isn't installed is named on the card.

At start, a plugin loads only if every plugin it needs loaded; otherwise the install report names the dependency and why, and the rest of the app starts. A plugin's kit imports a dependency by its package name (`import tally from "tally"`), and gets the kit the app loaded for that plugin, one shared instance; `pack` leaves such an import as an import, never a bundled copy. Removing a plugin offers to remove the plugins `add` pulled in for it that nothing else needs, and turning off or removing a plugin others need names the plugins that stop loading.

Engine: the folder gate's `plugin` answer may name the plugins it `needs`; a plugin passes only once each of them passed.
