---
name: plugin-manifest
description: Lay out a plugin's folder and write its plugin.json; fill a slot with files before reaching for code.
---

# A plugin's folder and its plugin.json

A plugin is a folder. Teammates reads it the way it reads its own `.flow-state/`:

```
<name>/
  plugin.json            what the plugin is
  README.md              what it adds, for the user reading the card
  workforce/             teammates and their skills, as files
    teams/teammates/workers/<id>/WORKER.md
    teams/teammates/workers/<id>/skills/<skill>/SKILL.md
  kit/index.ts           only when it needs code: a tool, a hook, a sidebar, section or panel tab (load plugin-kit)
  ui/                    a sidebar's, section's, panel tab's or sheet's component, when it has one
```

**Files first.** A new teammate is a `WORKER.md` under `workforce/teams/teammates/workers/<id>/`,
which joins the team as `teammates.<id>`; its knowhow is a skill folder beside it. Reach for
`kit/index.ts` only for what a file can't say: a tool that computes, a hook, a screen.

**A `WORKER.md`** has frontmatter with a `description` (one line) and a `name`, and optionally an
`icon` and a `color`; its body is its instructions, written to it as "you". A `tools:` line is a
list of exactly the tools it may call, by name, in brackets even for one; a single name without
them fails the start after Apply:

```markdown
---
name: Time Teller
description: Says the time when asked.
tools: [sayTime]
---

You say the time. Call sayTime and answer with what it returns.
```

## plugin.json

```json
{
  "name": "time-teller",
  "version": "0.1.0",
  "description": "A teammate with a tool that says the time.",
  "host": { "flow-state-dev": ">=0.7.0 <0.8.0" }
}
```

- `name` is the draft's name, and the folder's: lowercase letters, digits and single hyphens.
- `version` such as `0.1.0`; raise it each time you change a plugin someone applied.
- `host` is the range of FSD versions it runs on. Read an installed plugin's for the range in use here.
- `required`, optional: files the plugin needs from the app, by path.
- `config`, only when `kit/index.ts` takes a `config`: the JSON Schema of the kit's `configSchema`,
  written by hand and matching it key for key (types, required keys, `additionalProperties: false`).
  A `config` that disagrees with the kit fails the start and is put back. No `config` when the
  kit takes none.
- Any other key is refused.

Never write `kit/bundle.mjs` (Teammates builds it from `kit/index.ts` when the operator shows the
change), a hidden file, `node_modules`, or a settings, keys or trust file.
