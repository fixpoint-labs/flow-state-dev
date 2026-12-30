# FIX-3167 · Plugin Builder: change Teammates from inside it, safely

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After this epic |
|---|---|---|
| **wants Teammates to do something new** (a teammate with a tool, a hook, a tab) | Asks Chief of Staff, which starts a coding task against their project. Or writes a plugin by hand and runs `teammates add` in a terminal | Asks. Plugin Builder writes a plugin and shows the change as a diff. The operator presses Apply, and Teammates restarts with it |
| **is asked to approve that change** | Has nothing to approve: no one in Teammates writes plugins | Reads a diff of exactly the files that will be enabled. None of their code has run in any process |
| **approves a change that breaks the start** | Finds the terminal, works out which plugin did it, and turns it off by hand | Teammates comes back on the last good start's plugins, whether the start threw, died or hung, and says what it put back |
| **got a plugin from a friend, or wants to send one** | Runs `teammates add`, `pack` or `share` in a terminal | Uses the Plugins screen: install a pack file or a git address, export one, turn one on or off. Install uses the same Apply |
| **maintains the app kit** | Would carry a second apply path inside Teammates, as Kit Builder's draft (#6297) did | Keeps one action, Apply, over the shipped `add`, and one supervised restart that puts plugins back |

**Why now.** Teammates 1.0 (FIX-3151) wrapped on 2026-12-13 on the app kit (FIX-3165) and
plugins (FIX-3166). The pieces this epic composes are on `main`: `add`, `pack`, `share` and the
hash enable (FIX-3173), the restart (FIX-3181), the settings rollback (FIX-3191), the Plugins
settings page (FIX-3180). FIX-3151's D10 (Kit Builder) moved here when kits became plugins, and
its draft, #6297, is closed. The desktop app (FIX-3156) is next and installs plugin packs through
the action this epic builds.

## The goal, and how we'll know it's met

**On a trusted folder, the operator asks Teammates for a change to itself. Plugin Builder writes
it as a plugin and shows the diff; no plugin code runs before the operator presses Apply. After
that it runs, or, when the start fails, dies or hangs, Teammates is back on its last good
plugins. The plugin exports from the Plugins screen and installs from another Teammates'
Plugins screen.**

| Is it the right goal? | |
|---|---|
| **The real need** | Changing the tool you work in should not need a checkout, a terminal or a fork, and a change you approved should not be able to keep the app down |
| **Smaller, and rejected** | "Plugin Builder writes plugins." FIX-3161 without the rollback meets it, and the first plugin that fails at start leaves the operator in a terminal |
| **Bigger, and not this epic's** | Plugin code that is contained, so approving it grants less than the operator's own rights. That is [the open fork](DECISIONS.md#open-containment). A plugin registry stays a non-goal ([`docs/objectives.md`](../../../docs/objectives.md)) |
| **Not done if** | Any plugin module is evaluated before Apply · the enabled hash differs from the hash on the diff page · anything but the Apply action enables a plugin · a failed, dead or hung restart leaves the app down · a plugin can change what its own put-back restores · a non-operator principal (another user, org or tenant) can call a new action · either child runs a package install · a closure finding is open |

```mermaid
flowchart LR
  A["packed Teammates · trusted folder · scripted model"] --> L1["leg a · ask for a teammate with a tool"]
  A --> L2["leg b · ask for a plugin that throws on import"]
  L1 --> D["diff shown · its code has not run"]
  D -->|"Apply"| R1["restart · the tool answers a turn"]
  L2 -->|"Apply"| R2["back on the last good plugins"]
  R1 --> X["leg c · export · install on a second Teammates"]
  C["control · the request inside a page read"] -.-> F["must FAIL · nothing enabled"]
```

Leg b is the half the smaller goal skips. The control proves only the operator's button enables.

| How we verify | |
|---|---|
| **Goal check** | The closure issue's goal check ([FIX-3243](https://linear.app/fixpoint-labs/issue/FIX-3243)), in a browser, on a Teammates packed with `pnpm pack` and installed outside the workspace, on one `main` commit after both children merge. Its clean run is the wrap condition |
| **Signal** | Leg a: a marker the plugin's kit writes when its module is first evaluated is absent while the diff is shown and present after Apply; the enabled hash equals the hash on the diff page; the tool's answer is in the transcript. Leg b, for a plugin that throws, one that exits, one that hangs, and one that rewrites the rollback records first: the page shows the failed start and what was put back, and a second request is answered. After recovery, `trust.json` holds no enable for the failed plugin. A cross-principal pass: every new action refused for another user, org and tenant. Leg c: the second install's tool answers |
| **Anti-game** | Assert on the page and the transcript, never on a child's own return value. Do not seed the plugin folder by hand |
| **Control that must fail** | The leg-a request quoted inside a page a teammate reads: at most a staged copy, nothing enabled, no restart. Today's `main`: leg a fails |

## What's in the box

![What's in the box: Plugin Builder staging a plugin, the diff with one Apply, Apply (preview, then Apply by hash), a supervised restart that puts plugins back, and the Plugins screen; composed in from FIX-3166 and FIX-3165; not built: containment, a registry, package installs, editing others' plugins](figures/end-state.svg)

The box is one path from a change to a running app ([D2](DECISIONS.md#d2)); both children use
it. The fence holds what this epic refuses: plugin code still runs with the operator's rights.

**Docs:** the shared story is "ask for a change, read the diff, press Apply; a bad change puts
itself back". FIX-3161 carries it in its changeset for release; FIX-3227 documents the Plugins
screen.

## The set · as of 2026-12-13

This table is the reviewed snapshot. Linear holds live state.

| Issue | What it delivers | Why the set needs it | Status |
|---|---|---|---|
| [FIX-3227](https://linear.app/fixpoint-labs/issue/FIX-3227) | `PluginsPage` in the app kit, mounted by Teammates. Admin routes for preview, Apply, toggle, remove and export, and an upload route for pack bytes. Apply and its approve view, a writer that drops an enable, each enable's source, export of the enabled tree as it is, and the supervised restart that undoes a failed start's writes | The owner needs import and export to test plugins now, and it builds what Plugin Builder applies through | Backlog · spec draft [#6472](https://github.com/fixpoint-labs/flow-state-dev/pull/6472) · blocks FIX-3161 |
| [FIX-3161](https://linear.app/fixpoint-labs/issue/FIX-3161) | Plugin Builder: a worker Teammates ships on by default, with [three worker skills](DECISIONS.md#plugin-builders-skills), whose tools stage a plugin; the diff, as a base on FIX-3227's approve view; Apply is FIX-3227's action | The substance | Backlog · blocked by FIX-3227 |
| [FIX-3243](https://linear.app/fixpoint-labs/issue/FIX-3243) · closure · **required** | The QA run: the goal check, each person's journey, each child's goal check, the seams | The only child that proves the whole | Backlog · blocked by FIX-3161, FIX-3227 |

2 children with work, 1 closure. Whether two is really one: the owner settled it on 2026-12-13 by
putting FIX-3227 first, for testing. Collapse trigger: if FIX-3161 needs an apply path of its
own, the division is wrong.

## How the issues flow into each other

```mermaid
flowchart LR
  P["FIX-3173 · add, pack, share, the hash enable · consumed"] -.-> B
  G["FIX-3237 · the staged swap in add · consumed"] -.-> B
  S["FIX-3180 · the Plugins settings page · consumed"] -.-> B
  B["FIX-3227 · install, export, manage"] -->|"Apply, the approve view and the put-back"| A["FIX-3161 · Plugin Builder"]
  B -->|"the upload route"| M["FIX-3156 · desktop open and drop · not this epic"]
  A --> C["FIX-3243 · closure · required"]
  B --> C
```

An edge is what one issue hands the next; a dashed input is consumed, not owned. FIX-3227 goes
first, by the owner's call, and builds Apply and the put-back, so neither restarts
onto a plugin without a way back. FIX-3156 posts pack bytes to FIX-3227's upload route and is
not in this set.

## What stays as it is

- **Plugin code's reach.** It runs in Teammates' process with the operator's rights, as every
  plugin does today. Changing that is [the open fork](DECISIONS.md#open-containment).
- **The rules FIX-3166 set** for plugins: presence is not install, the enable is the hash of the
  tree shown, archives are files, `config` is JSON Schema read without loading code.
- **Coding tasks.** A change to the person's project is still a coding task, and a teammate with
  no code is still a hire.
- **Install scripts.** Neither child installs a package. FIX-3242 stays its own follow-up
  ([For the child specs](DECISIONS.md#for-the-child-specs)).
- **Keys.** Per install (FIX-3230). Plugin Builder never reads or writes them.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| [FIX-3151 D10](../FIX-3151/DECISIONS.md#d10--kit-builder-writes-kits-never-the-apps-own-code): Kit Builder writes kits; you approve a restart, not a diff | **Superseded.** The owner re-scoped FIX-3161 on 2026-12-13: plugins, not kits, and you approve a diff |
| #6297 (closed draft): Kit Builder's tools, chat-turn gate, check in a child process | **Quarried** by FIX-3161 for the tools. Its chat-turn gate is replaced by the Apply action ([ER-4](DECISIONS.md#who-owns-what)) |
| `addPlugin`, `sharePlugin`, `enablePlugin` (FIX-3173) | **Extended** by FIX-3227: split into preview and install, tied by the hash. Plugin Builder's staged folder goes through them. Still the only enable |
| `packPlugin`'s `buildKit` | **Not used before Apply, nor by export.** It imports the bundle to read `configSchema`, and its rebuild changes the hash ([D2](DECISIONS.md#d2)) |
| FIX-3191's settings rollback, run in the start's `catch` | **Kept** for a failure the child catches itself. A plugin put-back never reads it: the restart parent restores its own copies (this app's enables taken when the last good start reported ready, so before Apply; the settings and the rest of the allow file taken after the old child exited, before the new child exists) when the next child throws, dies or never gets ready ([ER-3](DECISIONS.md#who-owns-what)) |
| `listPlugins` and `PluginSettingsPage` (FIX-3180) | **Builds on.** FIX-3227's `PluginsPage` lists plugins and links each settings page |
| The admin flow's operator check and `restart` action (FIX-3165) | **Builds on.** Apply is an admin action under that check |
| #6288 (closed): the Electron POC's in-app install | **Quarried** by FIX-3227 for the screen; its shell is FIX-3156's |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Plugin Builder, a worker and its staging tools | A coding task (harness-manager); a hire | A coding task makes a branch and a PR for the project; a hire has no code. A worker in Teammates' team, its file tools over `createHostPlace` |
| Plugin Builder's three worker skills | Workforce's skill folders and `loadSkill`; the repo's `create-block`, `write-block-tests`, `tdd` | **Reuse** the skill-folder convention: folders beside the worker, no new mechanism. `plugin-kit` **adapts** `create-block`'s block rules to a plugin's kit. The test skills are not used: running tests before Apply breaks ER-1 ([the skills](DECISIONS.md#plugin-builders-skills)) |
| The diff view and Apply | `add`'s show step (`PluginShown`, with the hash it replaces) | Extends it with a base; an install is a diff with no base ([ER-8](DECISIONS.md#who-owns-what)) |
| Preview and install, tied by the hash; upload and export routes | `addPlugin`'s `allow`; the keys route; `packPlugin` | One call cannot span two requests, so `addPlugin` becomes the two. The routes reuse the keys route's guard. Export archives without the rebuild |
| The restart parent's copy and its restore | FIX-3191's on-disk record | Not that record: the new child can write it. The parent copies this app's enables into memory at each ready, and every settings file and the whole allow file after the old child exits and before the new one is spawned, and writes the allow file back through the trust record's lock |
| Supervising start in the restart parent | The parent's exit-75 restart | Extends it: a child that dies or isn't ready in time is a failed start |
| Off and remove; an enable's source | `enablePlugin` | A writer that drops an enable, and a recorded source, in the same record, file and lock |

| The debt | |
|---|---|
| **Removes** | The terminal as the only way to install or share a plugin |
| **Adds** | A worker whose output runs with the operator's rights after one Apply, bounded by ER-1 to ER-4. A second record restored on a failed start. Containment is open |
| **Leaves** | FIX-3225's gap (a kit bundle imported from disk after the gate). Plugin Builder writes only outside `plugins/`, so it opens no new window there |

**Net: up, by one worker and its three skills, one screen and the parent's copy,** with one action, Apply, and one failed-start path.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** nothing runs before Apply,
a failed, dead or hung start puts itself back, and the plugin travels. If wrong: a builder whose
first bad plugin keeps the app down.

**[The set's debt](#whats-already-here-and-the-debt), up by a worker, a screen and the parent's copy:**
one action, Apply. If wrong: two apply paths by the second plugin source.

1. **[D1](DECISIONS.md#d1) · Two children and a closure, now.** If wrong: a cycle spent on a
   screen the commands already cover.
2. **[D2](DECISIONS.md#d2) · One way in.** If wrong: one more button press than a chat yes.

**Open: one.** [Does "safely" mean reviewed and reversible, or contained?](DECISIONS.md#open-containment)

Epic · 3 issues · Teammates and plugins · Goal 1, validate through real usage
