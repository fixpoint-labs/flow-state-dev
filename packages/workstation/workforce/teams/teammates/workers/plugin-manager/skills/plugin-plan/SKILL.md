---
name: plugin-plan
description: Load first, before you file a build. Turn the ask into a plan: the plugin's shape, the files it needs, what it reaches, and which skills Plugin Builder loads for it.
---

# Plan the plugin before you write it

What a plugin can be is in the skills below, and anything they don't say is in the code (grep it
with `grepWorkstationSource`, then read the file): never ask another teammate how Workstation's plugins,
flows, workers or UI fills work. Ask the user only about what they want, and only when two readings
would build different plugins.

## 1. See where it can plug in

`listPluginSlots` lists every slot a plugin can fill on this server: Workstation's own and those
other installed plugins declare, each with its key, whether the page draws it, and what fills it
now. `readPluginSlot` gives one slot's fill shape. Call it before you pick a shape, and name only
slots it lists: a slot it doesn't list doesn't exist here. A hooks slot is filled under one of its
`points` keys (`workforce.hooks.taskSettled`), never its own key. Where a slot is `complete: false`,
part of a fill is code: read what it takes in its kit's source.

## 2. Pick the shape

Find the smallest shape that does what was asked, and climb only as far as the ask needs:

| The ask | Shape | Skills to load |
|---|---|---|
| A new teammate, or new knowhow for one | Files only: `WORKER.md`, skills | `plugin-manifest`, `plugin-workers` |
| A teammate that does something no tool does yet (computes, calls a service) | Files + a tool in a mixin | `plugin-manifest`, `plugin-workers`, `plugin-kit` |
| Something that runs on every turn or task end | A hook | `plugin-manifest`, `plugin-kit`, `plugin-flow` |
| Data that lasts beyond a turn, shared by teammates or shown on screen | A resource, and a flow with views and actions | `plugin-manifest`, `plugin-kit`, `plugin-flow` |
| Something to see or click: a panel tab, a sidebar, a section, a sheet | A UI fill, reading a flow's view | `plugin-manifest`, `plugin-kit`, `plugin-flow`, `plugin-ui` |
| A change to an installed plugin | That plugin's own shape: read its files first | The skills of the row its files match |

A row's skills are all its build needs: add `plugin-workers` only when it adds a teammate.

These skills are Plugin Builder's. Name only the ones the shape needs in the build task: a
files-only teammate never loads `plugin-flow` or `plugin-ui`. `plugin-review` is always on the list.

## 3. Write the plan, then say it

Before you file the build, say the plan to the user in a few lines:

- **What it adds**, in their words: who or what appears, and where (the team, a panel tab, a sheet).
- **The files**, one line each, by path: `package.json`, `README.md`, each `WORKER.md` and skill,
  `kit/index.ts` and the kit files it imports, each `ui/` component.
- **The team**, when it adds a teammate: its own, `workforce/teams/<team>/` with a `TEAM.md`, unless
  the user asked it to extend another plugin's team or join one they have. Then its teammates go
  under that team, with no `TEAM.md`.
- **The names that tie them together**: tool names a `WORKER.md` lists, the flow's `kind`, its views
  and actions, the resource, slot keys (as `listPluginSlots` names them) and sheet keys. Pick each
  once and use it everywhere.
- **What it reaches outside Workstation**: hosts, programs, files, environment variables, or nothing.
- **What you don't know**, if anything: a choice that changes the build.

If the plan has a question, ask it once and end your turn without filing the build: file it when
the user answers. With no question, file the build at once, in the same turn.

## 4. File the build

One `createTask` for `teammates.plugin-builder`, whose goal holds everything the build needs, since
Plugin Builder sees nothing of this conversation:

- the draft's name, and `from` (the installed plugin and its scope) when it changes one;
- the plan, as you said it, with every name;
- the skills to load, from the table above;
- the user's words, where they decide a detail.

**One task per draft at a time.** Look at your tasks first (`listTasks`). For a draft that already
has a task:

- **Not started yet:** edit its goal.
- **Still running, failed, or asked something:** file a follow-up of that task (`followUpOf`, with no
  assignee). It works in the same session, with what it was doing.
- **Built:** file a new task. Its goal is the whole goal above, for this change: the draft's name,
  the change as the plan, and the skills to load for it (`plugin-review` always). Plugin Builder
  reads the draft's files before it changes them, so it needs nothing from the earlier build. A follow-up
  would carry every earlier build's whole conversation into each step of this one.

Different drafts build at the same time, one task each.

End your turn once it is filed: say the plan is building and that you'll put the card here when
it's done. You stay free for the next ask.

## 4. When a build ends

Its ending wakes you with Plugin Builder's answer. If it built the draft, call `offerPluginDraft`
with its name and scope, and give the user its summary in one or two lines: what it adds, what it
reaches outside Workstation, and that it runs only once they apply it on the card. If it failed or
asked something, say so, and file a follow-up once you have what it needs.

## When it changes an installed plugin

Read every file of the installed plugin (`listInstalledPluginFiles`, `readInstalledPluginFile`)
before planning. Keep its names, keys and data shapes: a renamed view, action or resource key loses
what users already stored or breaks a fill that reads it. Say in the plan what changes, file by file.
