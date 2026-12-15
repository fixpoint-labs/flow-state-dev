---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/app": minor
"@flow-state-dev/workforce": minor
---

Plugins can read named files from the folder they are added to (FIX-3174). A new `plugin.json` field, `workingRoot`, maps plugin paths to paths in that folder, for example `{ "workforce/org/skills/": ".agents/skills/" }`. Only `.agents/skills/`, `.claude/skills/` (or paths under them) and `AGENTS.md` may be named; any other path refuses the whole plugin, naming the path, at `add` and at start. The named files are hashed with the plugin's own files under its one enable, so a changed file turns the plugin off ("its files changed since it was added") until it is added again with a yes on a terminal, or turned on from the Plugins screen. `add` with no terminal and `init --trust` never re-enable it. A link on the way is refused and never followed. Such a plugin is added to a folder's `.flow-state/` only, never the user scope. `add` and the Plugins screen show the working-root files beside the plugin's own (`PluginShown.workingRootFiles`, and `workingRootFiles` on the preview and Turn on answers). A plugin with no `workingRoot` keeps the hash it had.

`@flow-state-dev/workforce` ships two such plugins in its `plugins/` folder: `agents-skills` (skills from `.agents/skills/`, and `AGENTS.md` as the org reference `agents`) and `claude-skills` (skills from `.claude/skills/` only). Pack the folder, then add the archive. A plugin that hires no worker now lends to every worker in the app the org skills its `workingRoot` reads; a plugin's own skill files never lend, so a skills-only plugin you enabled before keeps reaching no one. A skill name that then reaches a worker twice fails the start, naming both copies; when two plugins lend it, the message says to turn one of them off. A reader can tell such a file by `SlotFile.workingRoot`, its path from the working root. A `references/` file read through a plugin's `workingRoot` with no frontmatter (such as `AGENTS.md`) is read under the description "The <name> reference"; a hand-written `references/` or `resources/` file still needs its own.

`@flow-state-dev/engine/folder` exports `readPluginTree` (the gate's read and enable hash, shared by `add` and the restart put-back), `workingRootRefusal` (the allow-list) and `PluginRefused`.
