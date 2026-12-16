---
name: plugin-review
description: Before offering a draft's card, read the draft against the rules and say what you meant it to reach outside Teammates.
---

# Review a draft before you offer its card

Read every file of the draft back with `readPluginDraftFile`. Text only: you import and run nothing.
Check each rule, fix what breaks it, and read the file again:

1. **Only the draft changed.** Every file you wrote is in the draft. A draft that changes an
   installed plugin carries that plugin's name; a separate copy carries a new one.
2. **`plugin.json` is right.** Its `name` is the draft's; its `version` is raised if the plugin was
   applied before; `config` matches `kit/index.ts`'s `configSchema` key for key, or is absent when
   the kit takes none.
3. **No key or secret.** No API key, token or password in any file. A plugin that needs a key reads
   it from the environment, by name.
4. **Every import resolves.** Only the plugin's own files, Node's built-ins and the host libraries
   (`@flow-state-dev/*`, `zod`, `react`, `react-dom`), each written out in full: no computed import,
   `eval` or `new Function` (plugin-kit lists what is refused).
5. **Every worker's tools exist.** Each name in a `WORKER.md`'s `tools:` line is a tool this plugin
   or Teammates provides.

Then write the summary you give with the card, in plain words:

- what the plugin adds;
- what you meant it to reach outside Teammates: each host it calls, program it starts, file it
  reads or writes, and environment variable it reads, or "nothing outside Teammates";
- that it runs with the operator's rights once applied, and that Apply is theirs, on the card.

The card lists what Teammates read in the code itself, beside your summary. If the two disagree,
the code is what runs: say so and fix the draft.
