---
name: plugin-manifest
description: Lay out a plugin's folder and write its package.json; fill a slot with files before reaching for code.
---

# A plugin's folder and its package.json

A plugin is a folder. Workstation reads it the way it reads its own `.flow-state/`:

```
<name>/
  package.json           what the plugin is
  README.md              what it adds, for the user reading the card
  icon.svg               its picture, when package.json names it
  workforce/             teammates and their skills, as files
    teams/<team>/TEAM.md                           when the team is the plugin's own
    teams/<team>/workers/<id>/WORKER.md
    teams/<team>/workers/<id>/skills/<skill>/SKILL.md
  kit/index.ts           only when it needs code: a tool, a hook, a sidebar, section or panel tab (load plugin-kit)
  ui/                    a sidebar's, section's, panel tab's or sheet's component, when it has one
```

**Files first.** A new teammate is a `WORKER.md` under `workforce/teams/<team>/workers/<id>/`,
which joins as `<team>.<id>`; its knowhow is a skill folder beside it. `<team>` is the plugin's
own team (plugin-workers says when a plugin joins another team instead). Reach for
`kit/index.ts` only for what a file can't say: a tool that computes, a hook, a screen.

How to write a `WORKER.md` and its skills is `plugin-workers`.

## package.json

```json
{
  "name": "time-teller",
  "version": "0.1.0",
  "description": "A teammate with a tool that says the time.",
  "peerDependencies": { "@flow-state-dev/core": ">=0.0.0" },
  "flowState": {}
}
```

- `name` is the draft's name, and the folder's: lowercase letters, digits and single hyphens.
- `version` such as `0.1.0`; raise it each time you change a plugin someone applied.
- `peerDependencies["@flow-state-dev/core"]` is the npm range of FSD versions it runs on.
  Use `>=0.0.0`, as a new draft does. A draft started from an installed plugin copies its range: if
  that range no longer holds the version in use here, widen it to `>=0.0.0`.
- `flowState` is what makes it a plugin: always there, `{}` when it has nothing to say. Under it:
  - `required`, optional: files the plugin needs from the app, by path.
  - `config`, only when `kit/index.ts` takes a `config`: the JSON Schema of the kit's `configSchema`,
    written by hand and matching it key for key (types, required keys, `additionalProperties: false`).
    A `config` that disagrees with the kit fails the start and is put back. No `config` when the
    kit takes none.
  - `icon`, optional: the plugin's picture, a path such as `icon.svg`. The plugin list and the card
    that asks to approve it show it, 24 pixels wide, and the plugin's teammates wear it as their
    avatar. Write a small square SVG with a `viewBox` and `xmlns="http://www.w3.org/2000/svg"`, one
    simple shape on a colored tile, no text, at most 32 KB. It is drawn as an image, so a script, a
    link or a font in it does nothing.
  - `category`, optional: the group the Plugins page lists it under, one of `connectors` (it brings an
    outside service's own tools in), `productivity`, `creative`, `development` or `diagnostics`.
    Without one it is under Other.
  - Any other key under `flowState` is refused.
- Never write a `plugin.json`: a plugin that has one doesn't load.

Never write `kit/bundle.mjs` (Workstation builds it from `kit/index.ts` when the operator shows the
change), a hidden file, `node_modules`, or a settings, keys or trust file.
