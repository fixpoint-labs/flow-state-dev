# FIX-3227 · Teammates: install, export and manage plugins from inside the app (web and desktop)

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **was sent a plugin pack** | Runs `teammates add` in a terminal | Picks the file on the Plugins screen and sees its files, hash, what it replaces, and that it runs code. Nothing is enabled before Apply |
| **wants to hand a plugin on** | Runs `teammates pack` | Clicks Export and gets the exact tree they enabled |
| **wants a plugin off, or gone** | Edits `trust.json` or deletes the folder | Turns it off, on or removes it; each applies on the restart they approve |
| **approves a plugin that breaks the start** | Finds the terminal and removes it | Teammates comes back on the last good start and names what it put back |
| **pastes a git address** | n/a | Fetched only when the server is their own machine ([open 1](DECISIONS.md#open-git)) |
| **is another account on the same computer, or another site's page** | n/a | Refused before anything is fetched or written ([open 2](DECISIONS.md#open-operator)) |

**Order.** This issue goes first, by Jake's decision (2026-12-13, about 22:06Z, on
[FIX-3227](https://linear.app/fixpoint-labs/issue/FIX-3227) and
[FIX-3161](https://linear.app/fixpoint-labs/issue/FIX-3161)). The epic records it at
[`ed1c88fe`](https://github.com/fixpoint-labs/flow-state-dev/blob/ed1c88fe/specs/epics/FIX-3167/DECISIONS.md#who-owns-what):
this issue owns **ER-1, ER-2, ER-3, ER-4 and ER-8** (the one Apply action, its operator check, the
hash shown being the hash enabled, the one put-back, the one approve view), and FIX-3161 uses them.
**Blocked by** FIX-3237 ([#6464](https://github.com/fixpoint-labs/flow-state-dev/pull/6464), the
atomic replace) and FIX-3214 (the screen shows a refused plugin as ready).

## The goal, and how we'll know it's met

**On a trusted folder, the operator installs a plugin from a pack file, exports one, and turns one
off, on or away from Teammates' Plugins screen. Only the tree they saw is enabled, a change runs
after the restart they approve, and a restart that fails comes back on the last good start's plugins.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake: build, import and export plugins in the app, for testing. The epic: a plugin travels without a terminal ([#6469](https://github.com/fixpoint-labs/flow-state-dev/pull/6469)) |
| **Smaller, and rejected** | "A list and a button that runs `add`, then restart." The first plugin that fails at start leaves the desktop app down |
| **Bigger, and not this issue's** | Plugin Builder (FIX-3161). Desktop open and drop (FIX-3156). Per-person plugins on shared servers (FIX-3232). Contained plugin code |
| **Not done if** | The enabled tree differs from the one shown · a put-back reads a file the new child could write · Export changes the installed hash · a failed restart leaves the app down · anyone but the operator changes a byte |

```mermaid
flowchart LR
  K["a packed fixture plugin · trusted folder"] --> U["upload in a real browser · Apply · restart"]
  U --> S["the served app · its fill answers"]
  S -->|"export · add in a second folder · same hash"| P["PASS"]
  B["six failing plugins"] --> R["the app answers · saved settings kept · its writes undone"]
  R --> P
  C["control · Apply ignores the named hash"] -.-> F["must FAIL · a changed tree is enabled"]
  N["control · put back from disk"] -.-> G["must FAIL · the rewriter stays enabled"]
```

The check reads the served app and the files on disk, never an action's answer.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/plugins-from-the-page/` · model n/a · a real browser against `teammates start`, not plain `fsdev dev` (FIX-3233) · the user read from what the page is served (FIX-3245) · run by the implementer · verdict in the implementation PR |
| **Signal** | `a:install` nothing under `plugins/` and no enable before Apply; after the restart, the fill is served. `b:changed` a staged tree altered after preview is refused. `c:export` the download, added in a second folder, enables the same hash; the first hash is unchanged. `d:manage` off, on and remove each show after the restart. `e:rollback` six plugins, each applied alone: one throws at import; one exits; one hangs; one never reports ready and keeps rewriting `trust.json`; one rewrites `last-good.*.json` and `trust.json`, then throws; one writes `setup` into the user's `settings.json`, then throws. After each recovery the app answers, `trust.json` holds no enable for that plugin, and every settings file matches its state after the old child exited, before the new child existed; the page names each settings file it restored. A setting saved after the last ready, then a broken plugin applied and the restart failed: the saved setting survives and the plugin's settings write does not. A batch that also removed X lists X "removed, not restored". `f:refused` an unauthenticated local request (no start secret), a second principal and a cross-site request are refused, and a git stage on a server whose git field is hidden is refused; no file changes |
| **Input** | A packed fixture plugin with a fill and a kit; the six failing plugins; a batch that removes one plugin and applies a failing one. Another scope must pass too |
| **Anti-game** | Assert on what the restarted app serves and on disk, never on an action's return. Do not seed `plugins/` by hand |
| **Control that must fail** | `GOAL_CONTROL=ignore-hash` fails `b:changed`. `GOAL_CONTROL=restore-from-disk` fails `e:rollback` on the rewriting plugins. `GOAL_CONTROL=no-start-secret` fails `f:refused`. Today's `main` fails `a:install` |

Beside the goal, every new admin action (upload, stage, preview, Apply, on, off, remove, export)
joins the non-operator suite in `packages/app/test/admin.test.ts`: refused for another user, the
operator's `userId` in another org, and another tenant.

## What changes

![Today plugins come in and go out only through the terminal's add, pack and share, and a failed restart puts back settings only. After, a Plugins screen from the app kit stages, previews and Applies through addPlugin, then one supervised restart; when that start fails, the restart parent restores the enables and settings it copied in memory at the last ready](figures/what-changes.svg)

Left, plugins exist only to the terminal. Right, one screen, one Apply through `addPlugin`, and a
restart the parent supervises and undoes from its own copy.

```diff
  // packages/teammates/src/components/SettingsScreen.tsx
- import { SettingsStatus, useAppSettings } from "@flow-state-dev/app/react";
+ import { PluginManager, SettingsStatus, useAppSettings } from "@flow-state-dev/app/react";
  …
+   <PluginManager settings={settings} />   // over the plugin list useAppSettings already reads
```

The host adds no line: `opened.admin({ operator, keys })` serves the new actions and routes. The
commands keep their arguments and prompt.

**Docs:** update the Teammates starter page (`apps/docs/docs/catalog/starters/teammates.md`) with
a *Plugins screen* section, and add a paragraph on doing it from an app to the *Plugins* page
FIX-3173's changeset publishes. No new page; written at release.

## How a change reaches the running app

```mermaid
flowchart LR
  Pg["Plugins screen · start secret"] -->|"pack bytes · capped while read"| St["stage"]
  Pg -->|"git address · own machine only"| St
  St -->|"files · hash"| Pg
  Pg -->|"Apply · names the hash"| In["addPlugin · local source"]
  In --> E["plugins/ and the enable record"]
  Pg -->|"approve"| Rs["supervised restart"]
  Rs -->|"exit · signal · timeout"| LG["parent kills, then restores its copy"]
```

Stage, preview, then **Apply**, which hands the staged folder to `addPlugin` named by its hash.
FIX-3161's Builder uses the same Apply. One approved batch is one Apply and one supervised restart.
The restart parent copies the enable map into memory at each ready, and every settings file after
the old child exits, before the new child exists. It restores only from those copies, so a setting saved since the last
ready survives and only the failing child's writes are undone ([how](DECISIONS.md#put-back)).

## What stays as it is

- The commands and FIX-3173's rules: the source's shape, trust, the limits, the hash enable, an
  archive as a file and never a URL (FIX-3166 ER-7).
- Trust: the page never grants it. Each plugin's settings page and the keys route.
- Plugin code runs with the operator's rights after the restart (the epic's open fork).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Ways to enable a plugin tree: `plugins` → `addPlugin`, wrapped by `add`. Searched `addPlugin`, `enablePlugin`, `PLUGINS_DIR`, `installKit` across `packages/`: nothing else writes `plugins/` | **Extends:** takes a staged folder from Apply. Still one way |
| `packPlugin`, `sharePlugin` | **Extends** pack's archive step for export, without the rebuild that would change the hash. `share` unused: installed plugins have no `.git` |
| `enablePlugin`, `readEnables` (`app-folder-trust`) | **Extends:** a drop writer and a recorded source, under the same lock |
| The admin flow and keys route (`app-admin`) | **Extends:** the actions, an upload and an export route, and the start secret on each |
| The restart parent (`app-host`) | **Extends:** enables copied at ready, settings at the restart request, a readiness timeout, kill then restore |
| FIX-3191's on-disk record and the start's `catch` (`app-cli`) | **Narrowed:** on a requested restart the child restores nothing; the record is never a put-back source |
| FIX-3240: put back only files still holding what the failed start read | **Not on this path:** a file the failing child rewrote is not an edit to keep ([decided](DECISIONS.md#put-back)) |
| `useAppSettings`, `PluginSettingsPage`, `SettingsStatus` (FIX-3180) | **Builds on** |
| `RunChanges` (`packages/ui/registry/components/run-changes.tsx`) | **Shape reused, not imported:** app doesn't depend on the ui registry |
| FIX-3173 / #6284: `installKitFile`'s stage, hash, allow, rename | **Quarried** for staging by hash |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Stage, preview, Apply | `plugins` · `addPlugin`'s `allow` | One call can't span two requests; Apply feeds `addPlugin` |
| Upload route | `app-admin` · keys route | The store keeps action inputs; a 20 MB pack can't be one |
| Export route | `plugins` · `packPlugin` | Pack's archive step, no rebuild |
| The start secret | `app-host` · sign-in | Sign-in needs a password; the secret needs none and blocks other local accounts |
| The parent's copy and supervised restart | `app-cli` · FIX-3191's record | The child can rewrite that record, and a dead child runs no `catch` |
| `PluginManager` and the one approve view | `PluginSettingsPage`; `RunChanges` | Lists and changes plugins; the view takes `RunChanges`' data shape |

| The debt | |
|---|---|
| **Removes** | No code. The terminal stops being the only way |
| **Adds** | One screen, two routes, the actions, a drop writer, start supervision, a start secret. Permanent by design. An enable's source; older enables read "not recorded" |
| **Leaves** | Settings saves and the keys route keep today's local rule; the start secret should cover them too (no issue filed yet). The git path that ships gets the upload's byte cap before objects are written; refusing private addresses is the one precondition for widening git past your own machine. Per-person plugins on shared servers: FIX-3232 |

**Net: up, by one screen, its routes, start supervision and a secret,** with one Apply and one
restart path.

## Need your sign-off

**[The goal](#the-goal-and-how-well-know-its-met), at that size,** with the put-back in it. If
wrong: a screen whose first broken plugin keeps the desktop app down.

**[The debt](#whats-already-here-and-the-debt), up:** one Apply, one supervised restart, one
put-back for FIX-3161 to use. If wrong: a second apply path by FIX-3161.

**Open: two,** hardest first. Each links to its six-part ask. Restart or reload is decided under
epic ER-2.

1. **[Git address: fetched by any server, or only when the server is your own machine?](DECISIONS.md#open-git)**
   I recommend your own machine only, enforced on the action. The one to weigh: hard to take back.
2. **[Security: on your own machine, anyone at this computer, or whoever holds a secret made at each start?](DECISIONS.md#open-operator)**
   I recommend the per-start secret.

Feature · `app` (host, admin, react) + `teammates` · large · epic [FIX-3167](https://github.com/fixpoint-labs/flow-state-dev/pull/6469)
