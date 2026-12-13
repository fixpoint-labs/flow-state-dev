# FIX-3167 · Plugin Builder: change Teammates from inside it, safely

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After this epic |
|---|---|---|
| **wants Teammates to do something new** (a teammate with a tool, a hook, a tab) | Asks Chief of Staff, which starts a coding task against their project. Or writes a plugin by hand and runs `teammates add` in a terminal | Asks. Plugin Builder writes a plugin, shows the change as a diff, and after a yes, Teammates restarts with it |
| **is asked to approve that change** | Has nothing to approve: no one in Teammates writes plugins | Reads a diff of exactly the files that will be enabled. Nothing in them has run yet |
| **approves a change that breaks the start** | Finds the terminal, works out which plugin did it, and turns it off by hand | Teammates comes back on the last good start's plugins and says what it put back |
| **got a plugin from a friend, or wants to send one** | Runs `teammates add`, `pack` or `share` in a terminal | Uses the Plugins screen: install a pack file or a git address, export one, turn one on or off |
| **maintains the app kit** | Would carry a second apply path inside Teammates, as Kit Builder's draft (#6297) did | Keeps one: the shipped `add`, the app host's restart, and the last-good rollback, which now covers plugins too |

**Why now.** Teammates 1.0 (FIX-3151) wrapped on 2026-12-13 on the app kit (FIX-3165) and
plugins (FIX-3166). Every piece this epic composes is on `main`: `add`, `pack`, `share` and the
hash enable (FIX-3173), the restart (FIX-3181), the last-good rollback (FIX-3191), the Plugins
settings page (FIX-3180). FIX-3151's D10 (Kit Builder) moved here when kits became plugins, and
its draft, #6297, is closed. The desktop app (FIX-3156) is next and opens plugin packs through
the screen this epic builds.

## The goal, and how we'll know it's met

**On a trusted folder, the operator asks Teammates for a change to itself. Plugin Builder writes
it as a plugin and shows the diff; nothing in it runs before the operator's yes. After the yes it
runs, or, when the start fails, Teammates is back on its last good plugins. The plugin exports
from the Plugins screen and installs from another Teammates' Plugins screen.**

| Is it the right goal? | |
|---|---|
| **The real need** | Changing the tool you work in should not need a checkout, a terminal or a fork, and a change you approved should not be able to keep the app down |
| **Smaller, and rejected** | "Plugin Builder writes plugins." FIX-3161 without the rollback meets it, and the first plugin that fails at start leaves the operator in a terminal |
| **Bigger, and not this epic's** | Plugin code that is contained, so approving it grants less than the operator's own rights. That is [the open fork](DECISIONS.md#open-containment); built, it is an epic of its own. A plugin registry stays a non-goal ([`docs/objectives.md`](../../../docs/objectives.md)) |
| **Not done if** | Any plugin code runs before the yes · the enabled bytes differ from the bytes in the diff · a request in a page a teammate read applies a change · a failed restart leaves the app down · a non-operator can install or apply · either child runs a package install · a closure finding is open |

```mermaid
flowchart LR
  A["packed Teammates · trusted folder · scripted model"] --> L1["leg a · ask for a teammate with a tool"]
  A --> L2["leg b · ask for a plugin that fails at start"]
  L1 --> D["diff shown · its code has not run"]
  D -->|"yes"| R1["restart · the tool answers a turn"]
  L2 -->|"yes"| R2["back on the last good plugins"]
  R1 --> X["leg c · export · install on a second Teammates"]
  C["control · the request inside a page read"] -.-> F["must FAIL · nothing applied"]
```

Leg b is the half the smaller goal skips. The control proves the yes is the operator's own.

| How we verify | |
|---|---|
| **Goal check** | The closure issue's goal check ([FIX-3243](https://linear.app/fixpoint-labs/issue/FIX-3243)), in a browser, on a Teammates packed with `pnpm pack` and installed outside the workspace, on one `main` commit after both children merge. Its clean run is the wrap condition |
| **Signal** | Leg a: a marker the plugin's kit writes when it loads is absent while the diff is shown, and present after the yes; the tool's answer is in the transcript. Leg b: the page shows the failed start and what was put back, and a second request is answered. Leg c: the second install's tool answers |
| **Anti-game** | Assert on the page and the transcript, never on a child's own return value. Do not seed the plugin folder by hand |
| **Control that must fail** | The leg-a request quoted inside a page a teammate reads: nothing is staged as applied and no restart happens. Today's `main`: leg a fails |

## What's in the box

![What's in the box: Plugin Builder, the diff, the check after the yes, apply and rollback, and the Plugins screen; composed in from FIX-3166 and FIX-3165; not built: containment, a registry, package installs, editing others' plugins](figures/end-state.svg)

The box is one path from a change to a running app: staged, shown, approved, checked, enabled,
restarted, and put back if the start fails. Both children walk it, so there is one of each step
([D2](DECISIONS.md#d2)). The fence holds what this epic refuses: plugin code still runs with the
operator's rights.

**Docs:** the shared story is "ask for a change, read the diff, say yes; a bad change puts itself
back". FIX-3161 publishes it at release through its changeset; FIX-3227 documents the Plugins
screen.

## The set · as of 2026-12-13

This table is the reviewed snapshot. Linear holds live state.

| Issue | What it delivers | Why the set needs it | Status |
|---|---|---|---|
| [FIX-3161](https://linear.app/fixpoint-labs/issue/FIX-3161) | Plugin Builder: a worker Teammates ships on by default; its tools write a staged plugin; the diff; the check after the yes; apply through `add` and the restart; a failed restart puts plugins back | The substance | Backlog · spec in the spec set |
| [FIX-3227](https://linear.app/fixpoint-labs/issue/FIX-3227) | The Plugins screen installs (pack file or git address), exports, and turns plugins on, off or removes them, with an approved restart | The second half of the goal: what Plugin Builder makes, a person can hand on and take in without a terminal | Backlog · spec in the spec set · blocked by FIX-3161 |
| [FIX-3243](https://linear.app/fixpoint-labs/issue/FIX-3243) · closure · **required** | The QA run: the goal check, each person's journey, each child's goal check, the seams | The only child that proves the whole | Backlog · blocked by FIX-3161, FIX-3227 |

2 children with work, 1 closure. Whether two is really one: FIX-3227 is the one I'd cut, since
the commands already do its job. It stays because the desktop app (FIX-3156) has no terminal,
and because it is the only proof that a Plugin Builder plugin travels. Collapse trigger: if
FIX-3227's spec finds it needs an apply path of its own, the division is wrong.

## How the issues flow into each other

```mermaid
flowchart LR
  P["FIX-3173 · add, pack, share, the hash enable · consumed"] -.-> A
  G["FIX-3191 · the last-good record · consumed"] -.-> A
  S["FIX-3180 · the Plugins settings page · consumed"] -.-> B
  A["FIX-3161 · Plugin Builder"] -->|"the apply path and plugin rollback"| B["FIX-3227 · install, export, manage"]
  B -->|"the install action"| M["FIX-3156 · desktop open and drop · not this epic"]
  A --> C["FIX-3243 · closure · required"]
  B --> C
```

An edge is what one issue hands the next; a dashed input is consumed, not owned. FIX-3161 goes
first because FIX-3227 must not restart onto a plugin without a way back. Both are specced in
parallel. FIX-3156 consumes FIX-3227's install action and is not in this set.

## What stays as it is

- **Plugin code's reach.** It runs in Teammates' process with the operator's rights, as every
  plugin does today. Changing that is [the open fork](DECISIONS.md#open-containment).
- **`add`, `pack`, `share` and the enable record** (FIX-3173), and the rules FIX-3166 set for
  them: presence is not install, the enable is the hash of the tree shown, archives are files.
- **Coding tasks.** A change to the person's project is still a coding task, and a teammate with
  no code is still a hire.
- **Install scripts.** Neither child installs a package. FIX-3242, the `.flow-state/` setup
  command running dependencies' install scripts, stays its own follow-up
  ([ER-6](DECISIONS.md#who-owns-what)).
- **Keys.** Per install (FIX-3230). Plugin Builder never reads or writes them.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| [FIX-3151 D10](../FIX-3151/DECISIONS.md#d10--kit-builder-writes-kits-never-the-apps-own-code): Kit Builder writes kits; you approve a restart, not a diff | **Superseded.** The owner re-scoped FIX-3161 on 2026-12-13: plugins, not kits, and you approve a diff |
| #6297 (closed draft): Kit Builder's tools, user-turn gate, check in a child process | **Quarried** by FIX-3161. Its `kits/` model, `applyKits` and `HostPlace.remove` are not on `main` |
| `addPlugin`, `packPlugin`, `sharePlugin`, `enablePlugin` (FIX-3173) | **Builds on.** The only way a plugin is enabled, from the app or the terminal |
| The last-good record and its one rollback (FIX-3191) | **Extended** to plugin enables ([D2](DECISIONS.md#d2), ER-3). Not a second undo |
| `listPlugins` and the Plugins settings page (FIX-3180) | **Builds on.** FIX-3227 adds install, export and manage to it |
| The app admin flow's operator check and `restart` action (FIX-3165) | **Builds on.** Both children's restarts are this action |
| FIX-3166 [ER-3, ER-7](../FIX-3166/DECISIONS.md#who-owns-what): hash enable, bundled code only, trust | **Kept** |
| #6288 (closed): the Electron POC's in-app install | **Quarried** by FIX-3227 for the screen; its shell is FIX-3156's |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Plugin Builder, a worker and its tools | A coding task (harness-manager); a hire | A coding task makes a branch and a PR for the project; a hire has no code. A worker in Teammates' own team, its file tools over `createHostPlace` |
| The staged copy and its diff | `add`'s show step (the tree and its hash) | Extends it: a diff is the show step with a base. One view for both children ([ER-8](DECISIONS.md#who-owns-what)) |
| The check after the yes | Start's own gate (`checkPlugin`, `pluginKits`) | Runs those, in a child process. Not a second validator |
| Plugin rollback | FIX-3191's last-good record | Extends that record with the start's plugin enables |
| Install, export, turn off, remove from the screen | The `add`, `pack`, `share` commands | The same functions behind admin actions. Off is a dropped enable, which start already reads as "not enabled" |

| The debt | |
|---|---|
| **Removes** | The terminal as the only way to install or share a plugin |
| **Adds** | A worker whose output runs with the operator's rights after one yes. Bounded by ER-1 to ER-5; containment is open |
| **Leaves** | FIX-3225's gap (a kit bundle imported from disk after the gate). Plugin Builder writes only outside `plugins/`, so it opens no new window there |

**Net: up, by one worker and one screen,** with no second apply, enable or undo path.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** nothing runs before the yes,
a failed start puts itself back, and the plugin travels. If wrong: a builder whose first bad
plugin keeps the app down.

**[The set's debt](#whats-already-here-and-the-debt), up by a worker and a screen:** one apply
path, extended. If wrong: two apply paths by the second plugin source.

1. **[D1](DECISIONS.md#d1) · Two children and a closure, now.** If wrong: a cycle spent on a
   builder few people ask for.
2. **[D2](DECISIONS.md#d2) · One way in: staged, shown, approved, enabled by `add`, restarted, put
   back.** If wrong: a change takes longer to land than a direct write would.

**Open: one.** [Does "safely" mean reviewed and reversible, or contained?](DECISIONS.md#open-containment)

Epic · 3 issues · Teammates and plugins · Goal 1, validate through real usage
