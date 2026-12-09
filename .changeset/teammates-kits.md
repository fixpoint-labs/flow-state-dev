---
"@flow-state-dev/teammates": minor
---

Teammates runs kits: folders in the app folder's `kits/` that add teammates, teams, skills, tools, hooks and capabilities, and pack into one file a friend installs (FIX-3153).

- **A kit** is `kits/<name>/` with a `kit.json` (`name`, `version`, `description`, and optionally `author`, `homepage`, and `teammates`, the version range it runs on). Its `workforce/` folder has the same shape as the built-in team's: teams, workers, skills, and tools in `workforce/blocks/<name>.ts`. Teammates merges every kit's `workforce/` with the built-in team at start. Two kits with the same file are refused, naming both kits and the file.
- **A kit's code**: `kit.ts` default-exports `defineTeammatesKit({ hooks, uses, flows })`. `hooks` puts blocks at `requestStarted`, `requestFinished` and `taskSettled` on every teammate's conversation; `uses` gives every teammate capabilities; `flows` serves flows beside Teammates' own. A misspelled key or hook point is refused by name.
- **What kit code imports**: `@flow-state-dev/teammates` exports `defineTeammatesKit`, the `TeammatesKit`, `TeammatesKitDefinition` and `TeammatesKitHooks` types, the block builders `handler`, `generator`, `evaluator`, `sequencer` and `router`, `defineCapability`, the `BlockDefinition`, `CapabilityRef` and `FlowInstance` types, and `z`. These and `zod` resolve to the running Teammates, so a kit needs no `node_modules`. Any other package import is refused when the kit loads and when it is packed, naming the file and the import. Files inside the kit import each other freely.
- **`teammates kit create <name>`** makes a kit with one new teammate, a `kit.ts` and a README. `--from-starter` copies the built-in team into the kit to change it, and turns the built-in team off.
- **`teammates kit pack <name>`** writes `<name>-<version>.teammates-kit`. **`teammates kit add <file>`** shows what the kit adds and its sha256, warns that its code runs with your permissions, asks first (`--yes` doesn't), and installs it. Adding a kit that's already installed replaces it, code included (the prompt says upgrade, downgrade or reinstall, and warns when the installed kit's `author` differs from the file's), keeping the old one in `.teammates/replaced-kits/`. A kit is known by its name; nothing checks `author`. **`teammates kit remove <name>`** and **`teammates kit list`** do what they say. Kit commands run in the app folder, or take `--app <folder>`.
- A kit file holding a link, a path outside the kit, more than 2000 files or more than 20 MB is refused before anything is written.
- `kit create` and `kit add` write a `tsconfig.json` in the kit, so an editor type-checks its code against this Teammates. `pack` leaves it out.
- **`starterTeam`**: a new setting, on by default, with `TEAMMATES_STARTER_TEAM`. Off, Teammates runs only your kits' teams, and refuses to start when none brings one.
- `teammates doctor` lists the kits the app runs, and fails on one it can't read or whose version range this Teammates doesn't meet.
- The package ships `examples/kits/release-notes`, a kit to read and copy: a teammate, a tool, and a capability every teammate uses.

Docs: packages/teammates/README.md gains a Kits section: the kit folder, `kit.json`, `kit.ts` and every name `@flow-state-dev/teammates` exports, the kit commands, sharing and what `add` checks, `starterTeam`, and the example kit.
