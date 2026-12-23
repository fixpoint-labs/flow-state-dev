---
"@flow-state-dev/teammates": minor
---

The package has a `flow-state` command (FIX-3257). Run with nothing after it, `flow-state` opens the app, as `teammates start` does. With a command (`init`, `doctor`, `serve`, `hash-password`, `--version`), it runs that command as `teammates` does. Before anything loads, it checks the Node version: an older Node than 24 is refused with one line naming the version found, instead of failing later inside the SQLite module, and a newer one gets a warning that only Node 24 is tested. The `teammates` command keeps working as it did.
