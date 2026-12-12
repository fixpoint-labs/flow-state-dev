---
"@flow-state-dev/app": minor
---

Every app built on `createAppCli` gains three commands: `add <source> [folder] [--scope folder|user]` shows a plugin's tree and hash and enables it on the operator's yes, `pack <plugin-dir> [--out dir]` archives a plugin folder, and `share <plugin-dir> [--out dir]` packs it and prints the ways to add it; an app's own command named `add`, `pack` or `share` now throws when the CLI is made, as one named `init` does (FIX-3173).
