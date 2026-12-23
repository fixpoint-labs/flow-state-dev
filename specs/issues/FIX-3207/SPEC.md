# FIX-3207 · Teammates reads its folder's own workers and plugins

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **adds `proofreader/WORKER.md` under their repository's `.flow-state/workforce/teams/teammates/workers/`** | Nothing happens: Teammates reads only the package's own team | After a restart, `teammates.proofreader` is on the list, and Chief of Staff can hand it work |
| **keeps a worker in `~/.flow-state/workforce/`** | Nothing happens | It is on the list in every folder they open Teammates in |
| **runs `teammates add` for a plugin** | `add` shows the tree and enables it, and Teammates never loads it | After a restart its kit is installed: its tabs show, its workers join, and it gets the settings saved on its page |
| **clones a repository whose `.flow-state/` has workers and a plugin, and never trusts it** | Nothing of it is read | Still nothing is read. Start's install report names the folder as not trusted. Their own `~/.flow-state/` workers still load |
| **puts a worker named like a built-in one, such as `chief-of-staff`, in a trusted folder** | n/a | Teammates does not start. The message names the file and the built-in worker it collides with ([D1](DECISIONS.md#d1)) |
| **wants a coding brief of their own for a repository** | Edits the package's `coder` | Adds a worker under a new name in the folder. The built-in `coder` stays as the package made it |

FIX-3172 makes Workforce read every folder an app hands it. Teammates hands it one: its own
package. This issue hands it the person's and the folder's too, and installs their plugins.

## The goal, and how we'll know it's met

**Teammates' team is its built-in workers plus every worker and enabled plugin in the person's
`~/.flow-state/` and in the folder's `.flow-state/` once that folder is trusted, read at each start.
The built-in workers, and the privileges the host gives (the reviewers' tool and Plugin Manager's tools), stay the package's.**

| Is it the right goal? | |
|---|---|
| **The real need** | The issue: "a worker added under a trusted folder's `.flow-state/` shows up in Teammates after a restart, and one in the person's own `~/.flow-state/` too; a plugin enabled in either place fills its slots; a folder nobody trusted has its workers and plugins left unread, and the install report says so". FIX-3162's closure: "a worker added there shows up after a restart" |
| **Smaller, and rejected** | "The folder's workers only." Leaves the user scope out, and every plugin `add` enables stays dead in Teammates |
| **Bigger, and not this issue's** | A worker that joins without a restart (*Hire a teammate* already does that). This repository's own committed worker ([FIX-3170 D1](../FIX-3170/DECISIONS.md#d1) flips once this lands). One user scope per principal: Teammates serves one principal |
| **Not done if** | A worker or plugin from an untrusted folder loads · a plugin's code is imported from a tree whose hash is not the enabled one · Chief of Staff cannot hand work to a folder's worker · a plugin's kit gets a value other than the one its settings page saved · Teammates spells `.flow-state` itself ([FIX-3165 ER-1](../../epics/FIX-3165/DECISIONS.md#who-owns-what)) · a goal that passes `kits` to `openTeammates` breaks · a user or folder worker takes a built-in's name, or holds the reviewers' tool or Plugin Manager's tools |

```mermaid
flowchart LR
  R["a scratch repository · init --trust · a scratch HOME"] --> A["add a folder worker · a user worker · teammates add a plugin"]
  A --> S["restart teammates start"]
  S -->|"all three on the roster · the folder worker answers · the plugin tab listed"| P["PASS"]
  U["a second repository · never trusted"] --> S2["teammates start"]
  S2 -->|"its worker and plugin absent · report names it · user worker present"| P
  R2["a folder worker named chief-of-staff · or declaring githubReviewers"] --> S3["teammates start"]
  S3 -->|"refused · names the file and the built-in or the privilege · no tool gained"| P
  C["control · GOAL_CONTROL=no-folders"] -.->|"must FAIL · only the built-in team"| S
  C2["control · GOAL_CONTROL=no-reserve"] -.->|"must FAIL · the folder's worker starts and holds the tool"| S3
```

The check reads the roster and the answer from the running app, and the report from stderr.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/a-folder-worker-joins-the-team/` · scripted model and harness · the real `teammates` command · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | `a:folder` after a restart the roster lists `teammates.proofreader`, and a message Chief of Staff hands it gets its answer. `b:user` the roster lists the `$HOME/.flow-state/` worker. `c:plugin` a plugin packed from a fixture and added with `teammates add`, once to each scope, has its tab in the served UI fills and its worker on the roster, and its kit receives the value saved under `plugins.<name>`. `d:untrusted` on a second, untrusted repository: its worker and plugin are absent, stderr's install report lists its folder as not trusted, and `b`'s worker is present. `e:reserved` a trusted folder's `workers/chief-of-staff/WORKER.md` (the one built-in that holds `delegates: all` and the reviewers' tool): `start` exits non-zero and stderr names that file and `teammates.chief-of-staff`. The same name in both the user and the folder scope: refused, naming the folder's file. A folder worker under a new name that declares `mixins: githubReviewers`: refused the same way, naming the file and the privilege. With both removed, the reviewers' tool refuses every worker but `teammates.chief-of-staff` |
| **Input** | Scratch repositories and a scratch `HOME` (`goals/teammates-lab/lab.mts`). A worker that is in the user scope and then in the folder scope under one name must pass too: the folder's answers |
| **Anti-game** | Read the roster through the public client and the report from stderr, never a reader's return. The plugin is added by the real `add`, not written into the folder by hand |
| **Control that must fail** | `GOAL_CONTROL=no-folders` starts Teammates with only its built-in team handed over: `a`, `b` and `c` must FAIL. `GOAL_CONTROL=no-reserve` skips the reservation: `e` must FAIL, with the folder's worker started and the tool not refused. Today's `main` fails `a`, `b` and `c` |

## What changes

![Today Teammates hands Workforce one folder, its package's team, and installs no plugin kit. After, its start hook fills the package's team in code and hands over two scopes in order, the person's .flow-state and the folder's .flow-state behind its trust answer, with the enables and the plugin check, and installs each enabled plugin's kit with its saved settings](figures/what-changes.svg)

The walk and its gate are FIX-3171's; the slots are FIX-3172's. Teammates only answers the walk's
questions from records the app kit already keeps.

**Teammates' start hook (`server/app.ts`), on top of FIX-3172's change.** Illustrative. The
built-in team is not a scope: this issue moves it, in `host.mts`, to a code fill of
`workforce.slots.workers` and `teams` (the workforce kit's `contributes`), since two folder-kind
scopes share one root key ([cross-spec note on #6411](https://github.com/fixpoint-labs/flow-state-dev/pull/6411#issuecomment-7662243941)).

```diff
+ const where = { workingRoot: opened.workingRoot, trust: opened.trust };
+ const [user, folder] = resolveScopes(where);   // one principal: ~/.flow-state/, then the folder's
+ const folders = {
+   scopes: [user, folder],
+   trusted: (path) => path === folder.path && opened.trust.trusted,
+   enables: readEnables,
+   plugin: checkPlugin,
+ };
  return openTeammates({
    …
+   folders,
+   // each plugin the same gate passes, with the settings saved on its page
+   kits: await Promise.all((await pluginKits(folders)).map(async ({ name, kit }) =>
+     kit(await kitSettings(kit, { key: `plugins.${name}` }).read(where)))),
  })
```

**Docs:** no contributor doc changes. User docs change at release from the changeset: the
Teammates starter page's *Change it* says a worker goes in `.flow-state/workforce/` (the folder's
or `~/.flow-state/`), and that a plugin added with `teammates add` loads at the next start. A
`patch` changeset for `@flow-state-dev/teammates`.

## What stays as it is

- The walk, its trust and enable gate, and the install report (FIX-3171). The Workforce slots
  and how a roster is assembled across scopes (FIX-3172).
- The built-in team in the package's `workforce/`, and the `tree` override a goal uses.
- `teammates add`, `pack`, `share`, the plugin settings page, `init --trust` and `doctor`.
- A worker file in a folder carries no code: code beside a convention is refused outside the
  app's own folder (FIX-3172's `code` slot), and reaches Teammates only bundled in a plugin
  ([FIX-3166 ER-7](../../epics/FIX-3166/DECISIONS.md#who-owns-what)).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `createFlowState({ folders })` and its walk (`engine/src/folder/fill.ts`, FIX-3171) | **Builds on.** Teammates is its first production caller; today only goal fixtures pass `folders` |
| `resolveScopes`, `readEnables`, `checkPlugin`, `pluginKits`, `kitSettings` (`@flow-state-dev/app/host`) | **Builds on**, as `goals/plugins/pack-and-add/fixture/fsdev.config.mts` wires them. The trust answer is `opened.trust`, the record `start` already read |
| FIX-3172's Workforce slots and its `host.mts` line | **Depends on, unmerged.** The built-in team becomes a code fill of those slots, not a scope ([cross-spec note](https://github.com/fixpoint-labs/flow-state-dev/pull/6411#issuecomment-7662243941)). The implementation stacks on [#6411](https://github.com/fixpoint-labs/flow-state-dev/pull/6411). Builds on the slot names and `folders.scopes` only, not the walk's internal helpers |
| `openTeammates({ kits })` (FIX-3179) | **Kept.** Plugin kits go in beside the lab's, so their UI fills are built as today |
| `host.mts` reading who may delegate, and who holds the reviewers' tool, from the package tree alone | **Split.** The reviewers' tool still comes from the built-in team only, wherever FIX-3172 moves the read, and a user or folder worker that declares it is refused by name. Who may delegate is read from every scope: each worker's own `delegates:` list ([D1](DECISIONS.md#d1)) |
| [FIX-3170 D1](../FIX-3170/DECISIONS.md#d1) | **Unblocked.** Its flip condition is this issue landing |
| Mechanisms `app-folder-scopes`, `app-folder-trust`, `kit-folder` | **Composed.** The job, "hand an app's kits its folders and plugins", has one doer, the walk; this would be its second wiring, beside the goal fixture's |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| Teammates' folder wiring (scopes, trust answer, enables, plugin check, plugin kits) | `opened.folders` on the app kit, handed to every app | Composed from the app kit's exports. A public API with one caller is not worth it yet ([D2](DECISIONS.md#d2)) |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | About fifteen lines of folder wiring in Teammates, a copy of what the pack-and-add fixture does. Paid by [FIX-3211](https://linear.app/fixpoint-labs/issue/FIX-3211) when a second app needs it. One start check that reserves the built-in names and the host's privileges: permanent by design |
| **Leaves** | `doctor` says an untrusted folder's commands and `.env` are unused, not its workers and plugins. The install report at start says it |

**Net: flat.** A dead path goes live; the one new check guards it.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** both scopes and both kinds
of thing (workers, plugins), behind the existing trust and enable. If wrong: the closure's
"set up your own team" leg passes on a folder only.

**[The debt](#whats-already-here-and-the-debt), net flat:** one wiring copy in, paid by
FIX-3211. If wrong: a third app copies it before anyone folds it.

1. **[D1](DECISIONS.md#d1) · Built-in worker names, and the privileges the host gives, are
   reserved: a user or folder worker that claims one is refused at start.** If
   wrong: a repository that wants its own `coder` brief must use a new name.
2. **[D2](DECISIONS.md#d2) · Teammates wires its folders itself; the app kit gains no API.**
   If wrong: the super app copies the gate answers and one copy drifts.

**Open: none.** D1 is the one to weigh.

Feature · `teammates` · small · stacked on FIX-3172 · epic [FIX-3151](../../epics/FIX-3151/SPEC.md)
