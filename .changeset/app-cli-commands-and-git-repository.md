---
"@flow-state-dev/app": minor
---

`createAppCli` (`@flow-state-dev/app/host`) takes `commands`, an app's own commands by name: each `AppCommand` has a `summary` for the help, `options` parsed with `parseArgs` as the built-ins' are, and `run(args, io)`, which resolves with the exit code; a name that is a built-in's (`init`, `start`, `doctor`, `help`) throws when the CLI is made. It also takes `gitRepository: true`, with which `init` makes a folder it trusts a git repository when none holds it, granted in that run or already, and says so, leaving an existing repository, a parent's included, alone; a `.git` that is there but is no repository fails `init` before trust is asked, and is left untouched (FIX-3173).
