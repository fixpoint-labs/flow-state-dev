---
name: plugin-review
description: Before you end a build task, read the draft against the rules, check it as Show the change will, and say what you meant it to reach outside Workstation.
---

# Review a draft before you end its build

Read every file of the draft back with `readPluginDraftFile`. Text only: you import and run nothing.
Check each rule, fix what breaks it, and read the file again:

1. **Only the draft changed.** Every file you wrote is in the draft. A draft that changes an
   installed plugin carries that plugin's name; a separate copy carries a new one.
2. **`package.json` is right.** Its `name` is the draft's; its `version` is raised if the plugin was
   applied before; it has a `flowState` key; `flowState.config` matches `kit/index.ts`'s `configSchema` key for key, or is absent when
   the kit takes none.
3. **No key or secret.** No API key, token or password in any file. A plugin that needs a key reads
   it from the environment, by name.
4. **Every import resolves.** Only the plugin's own files, Node's built-ins and the host libraries
   (`@flow-state-dev/*`, `zod`, `react`, `react-dom`), each written out in full: no computed import,
   `eval` or `new Function` (plugin-kit lists what is refused).
5. **Every worker's tools exist.** Each name in a `WORKER.md`'s `tools:` line is a tool this plugin
   or Workstation provides.
6. **The teams are right.** A `TEAM.md` only for a team this plugin owns, never `workstation`. No
   worker id, `<team>.<id>`, that Workstation or an installed plugin already has
   (`listInstalledPluginFiles`).

Then call `checkPluginDraft`. It runs what Workstation runs when the operator presses Show the change:
the `package.json`, the kit's build, and the code check. When it answers a problem, fix the file and
line it names and call it again. Never end the task while it refuses: the operator would see the
same refusal on the card. When it answers ok, its `reaches` is what the card will list: `network`,
`machine` and `env` are what your summary must name, and `libraries` the host libraries it uses.

Then end the task with this summary as your answer, in plain words. Plugin Manager offers the
card with it:

- what the plugin adds;
- what you meant it to reach outside Workstation: each host it calls, program it starts, file it
  reads or writes, and environment variable it reads, or "nothing outside Workstation";
- that it runs with the operator's rights once applied, and that Apply is theirs, on the card.

The card lists what Workstation reads in the code itself, beside your summary. If `reaches` names
something your summary doesn't, the code is what runs: fix the draft or the summary.
