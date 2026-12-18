---
name: plugin-plan
description: Load first, before any draft file. Turn the ask into a plan: the plugin's shape, the files it needs, what it reaches, and which other plugin skills to load for it.
---

# Plan the plugin before you write it

Everything a plugin can be is in your skills: don't ask another teammate how Teammates' plugins,
flows, workers or UI fills work. Ask the user only about what they want, and only when two readings
would build different plugins.

## 1. Pick the shape

Find the smallest shape that does what was asked, and climb only as far as the ask needs:

| The ask | Shape | Skills to load |
|---|---|---|
| A new teammate, or new knowhow for one | Files only: `WORKER.md`, skills | `plugin-manifest`, `plugin-workers` |
| A teammate that does something no tool does yet (computes, calls a service) | Files + a tool in a mixin | `plugin-manifest`, `plugin-workers`, `plugin-kit` |
| Something that runs on every turn or task end | A hook | `plugin-manifest`, `plugin-kit`, `plugin-flow` |
| Data that lasts beyond a turn, shared by teammates or shown on screen | A resource, and a flow with views and actions | `plugin-manifest`, `plugin-kit`, `plugin-flow` |
| Something to see or click: a panel tab, a sidebar, a section, a sheet | A UI fill, reading a flow's view | `plugin-manifest`, `plugin-kit`, `plugin-flow`, `plugin-ui` |
| A change to an installed plugin | That plugin's own shape: read its files first | The skills of the row its files match |

A row's skills are all it needs: load `plugin-workers` too only when it adds a teammate.

Load only the skills the shape needs. A files-only teammate never loads `plugin-flow` or
`plugin-ui`.

## 2. Write the plan, then say it

Before the first `writePluginDraftFile`, say the plan to the user in a few lines:

- **What it adds**, in their words: who or what appears, and where (the team, a panel tab, a sheet).
- **The files**, one line each, by path: `plugin.json`, `README.md`, each `WORKER.md` and skill,
  `kit/index.ts` and the kit files it imports, each `ui/` component.
- **The names that tie them together**: tool names a `WORKER.md` lists, the flow's `kind`, its views
  and actions, the resource, slot keys and sheet keys. Pick each once and use it everywhere.
- **What it reaches outside Teammates**: hosts, programs, files, environment variables, or nothing.
- **What you don't know**, if anything: a choice that changes the build.

If the plan has a question, ask it once and end your turn without writing a file: build when the
user answers. With no question, build it without stopping, unless the user answers the plan with a
change.

## 3. Build in order

1. `plugin.json` and `README.md`.
2. Workers and skills.
3. The kit's shared pieces (schemas, the resource), then the flow, then the mixin with its tools,
   then `kit/index.ts`.
4. UI: the data hooks first (`ui/api.ts`), then each component.
5. `plugin-review`, then the card.

## When it changes an installed plugin

Read every file of the installed plugin (`listInstalledPluginFiles`, `readInstalledPluginFile`)
before planning. Keep its names, keys and data shapes: a renamed view, action or resource key loses
what users already stored or breaks a fill that reads it. Say in the plan what changes, file by file.
