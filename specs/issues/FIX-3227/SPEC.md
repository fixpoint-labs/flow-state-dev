# FIX-3227 · Teammates: install, export and manage plugins from inside the app (web and desktop)

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **was sent a plugin pack** | Runs `teammates add` in a terminal | Picks the file on the Plugins screen. Sees its files, hash, what it replaces, and that it runs code. Nothing is enabled before Apply; it answers after the restart they approve |
| **wants to hand a plugin on** | Runs `teammates pack` in the plugin's folder | Clicks Export and downloads the exact tree they enabled |
| **wants a plugin off, or gone** | Edits `trust.json` or deletes the folder by hand | Turns it off, on (shown its hash again) or removes it, applied on the restart they approve |
| **approves a plugin that breaks the start** | Finds the terminal and removes it by hand | Teammates comes back without it and says what it put back |
| **pastes a git address** | n/a | Recommended: on their own machine, the server fetches it and shows it like a file; on a networked server the field is absent ([open 1](DECISIONS.md#open-git)) |
| **is not the operator, or is another site's page** | n/a | Refused before anything is fetched or written ([open 2](DECISIONS.md#open-operator)) |

**Order.** This issue goes before Plugin Builder (FIX-3161): Jake's decision, 2026-12-13 at about
22:06Z, recorded on [FIX-3227](https://linear.app/fixpoint-labs/issue/FIX-3227) and
[FIX-3161](https://linear.app/fixpoint-labs/issue/FIX-3161). The epic records it at
[`ed1c88fe`](https://github.com/fixpoint-labs/flow-state-dev/blob/ed1c88fe/specs/epics/FIX-3167/DECISIONS.md#who-owns-what) on #6469: this issue owns **ER-1, ER-2, ER-3, ER-4 and ER-8**. That is the one
admin **Apply** action, the operator check that guards it, the hash shown being the hash enabled,
the one put-back, and the one view that approves a tree. FIX-3161 uses all of them. In Linear this
issue blocks FIX-3161, FIX-3156 and FIX-3243.

**Blocked by** FIX-3237 ([#6464](https://github.com/fixpoint-labs/flow-state-dev/pull/6464), the
atomic replace, near the merge queue), which Apply's install runs through, and FIX-3214 (the screen
shows a refused plugin as ready), since `a:install` reads that row. FIX-3238 is done (#6463).

## The goal, and how we'll know it's met

**On a trusted folder, the operator installs a plugin from a pack file, exports one, and turns one
off, on or away, all from Teammates' Plugins screen. Only the tree they saw is enabled, a change
runs after the restart they approve, and a restart that fails comes back without it.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake: build, import and export plugins in the app, for testing ([FIX-3227](https://linear.app/fixpoint-labs/issue/FIX-3227)). The epic: a plugin travels without a terminal ([FIX-3167](https://github.com/fixpoint-labs/flow-state-dev/pull/6469)) |
| **Smaller, and rejected** | "A list and a button that runs `add`, then restart." The first plugin that fails at start leaves the desktop app down, with no terminal to fix it |
| **Bigger, and not this issue's** | Plugin Builder (FIX-3161). Desktop open and drop (FIX-3156). Per-person plugins on shared servers (FIX-3232). Contained plugin code (the epic's open fork) |
| **Not done if** | The enabled tree differs from the one shown · anything is enabled before Apply · a put-back reads a file the new child could write · Export changes the installed tree's hash · a failed restart leaves the app down · a second principal or another site changes a byte |

```mermaid
flowchart LR
  K["a packed fixture plugin · trusted folder"] --> U["upload in a real browser · Apply · restart"]
  U --> S["the served app · its fill answers"]
  S -->|"export · add in a second folder · same hash"| P["PASS"]
  B["four failing plugins · throws · exits · hangs · rewrites files"] --> R["the app answers again · no enable for any"]
  R --> P
  C["control · Apply ignores the named hash"] -.-> F["must FAIL · a changed tree is enabled"]
  N["control · put back from disk"] -.-> G["must FAIL · the rewriter stays enabled"]
```

The check reads the served app, the files on disk and the enable record, never an action's answer.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/plugins-from-the-page/` · model n/a · a real browser against Teammates under `teammates start`, not plain `fsdev dev`, whose restart stops the server (FIX-3233) · the user read from what the page is served, never hard-coded (FIX-3245) · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | `a:install` before Apply, nothing under `plugins/` and no enable; after it and the restart, the fill is served and the row shows its source. `b:changed` a staged tree altered after preview is refused, nothing enabled. `c:export` the download, added in a second folder, enables the same hash; the first tree's hash is unchanged. `d:manage` off then restart: the fill is gone; on: back; remove: the folder is gone. `e:rollback` four plugins, each applied alone and restarted: one whose kit throws at import, one that exits, one that hangs past the readiness timeout, and one that rewrites `last-good.*.json` and `trust.json` before it throws. After each recovery the app answers, the page names what it put back, and `trust.json` holds no enable for that plugin. In a batch that also removes plugin X, X's enable is not restored and the page lists X as "removed, not restored". `f:refused` a second principal and a cross-site request get 403; every file is unchanged. Beside the goal, every new admin action (upload, preview, Apply, on, off, remove, export) joins the non-operator suite in `packages/app/test/admin.test.ts`, refused for another user, the operator's `userId` in another org, and another tenant |
| **Input** | A fixture plugin packed with `pack`, with a fill and a kit; the four failing plugins; a batch that removes one plugin and applies the throwing one before the restart. A plugin with only a fill, or a second scope, must pass too |
| **Anti-game** | Assert on what the restarted app serves and on disk, not on the action's return or the page's state. Do not seed `plugins/` by hand |
| **Control that must fail** | `GOAL_CONTROL=ignore-hash` must fail `b:changed`. `GOAL_CONTROL=restore-from-disk` (the parent restores from `last-good.*.json` and `trust.json`, not its copy) must fail `e:rollback` on the plugin that rewrites both files. Today's `main` fails `a:install` |

## What changes

![Today the Teammates Settings screen holds settings and keys, and plugins are installed, packed and shared only by the add, pack and share commands. After, a Plugins screen from the app kit lists each plugin with its scope, source and state, and installs, exports, turns off, on or removes one. Its upload route and admin actions stage, preview and Apply through addPlugin, then one supervised restart; when that start fails, the restart parent restores the enables and settings it copied at the last ready](figures/what-changes.svg)

Left, plugins exist only to the terminal. Right, one screen, one Apply through `addPlugin`, and a
restart the parent supervises and undoes from its own copy.

**What an app on the app kit writes to get the screen:**

```diff
  // packages/teammates/src/components/SettingsScreen.tsx
- import { SettingsStatus, useAppSettings } from "@flow-state-dev/app/react";
+ import { PluginManager, SettingsStatus, useAppSettings } from "@flow-state-dev/app/react";
  …
    <KeysGroup onSaved={settings.refresh} />
+   <PluginManager settings={settings} />   // the plugin list useAppSettings already reads
```

The host adds no line: `opened.admin({ operator, keys })` serves the new actions and routes. The
commands keep their arguments and prompt.

**The Apply path, one name for both children.** *Stage* fetches a git address or takes an upload
into a staging folder no start reads. *Preview* shows that tree and its hash. **Apply** hands the
staged folder to `addPlugin` as a local source, named by that hash. FIX-3161's Builder later calls
the same Apply on its own staged folder. One approved batch is one Apply, then one supervised
restart. A preview shows the tree as a diff with every file added; FIX-3161 hands the same view a
base, and the view draws the real diff ([decided](DECISIONS.md#decided-not-asked)).

**Docs:** update the Teammates starter page (`apps/docs/docs/catalog/starters/teammates.md`) with
a *Plugins screen* section (install, export, off, on, remove, the restart and its undo), and add a
paragraph on doing it from an app to the *Plugins* page FIX-3173's changeset publishes. No new
page; written at release from this issue's changeset.

## How a change reaches the running app

```mermaid
flowchart LR
  Pg["Plugins screen"] -->|"pack bytes"| Up["upload route"]
  Pg -->|"git address · own machine only"| St["stage"]
  Up --> St
  St -->|"files · hash"| Pg
  Pg -->|"Apply · names the hash"| In["addPlugin · local source"]
  In --> E["plugins/ and the enable record"]
  Pg -->|"approve"| Rs["supervised restart"]
  Rs -->|"exit · signal · no ready in time"| LG["parent restores its copy from the last ready"]
```

The restart parent copies the enable map and settings text into memory each time a child reports
ready, before any Apply. It restores only from that copy, never from a file the new child can
write. FIX-3156 (#6466) extends the same parent with a cooperative stop and a port report; whichever
lands second builds on the first, so there is one supervision path.

## What stays as it is

- The commands, and FIX-3173's rules: the source's shape, trust, the limits, the hash enable, an
  archive as a file, never a URL (FIX-3166 ER-7).
- Trust: the page never grants it; nothing installs into an untrusted folder.
- Each plugin's settings page, the keys route, the restart action.
- Plugin code runs with the operator's rights after the restart (the epic's open fork).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Ways to enable a plugin tree: `plugins` → `addPlugin`, which `add` wraps. Searched `addPlugin`, `enablePlugin`, `PLUGINS_DIR`, `installKit` across `packages/`: nothing else writes `plugins/` | **Extends:** takes a staged folder as a local source from the Apply action, named by its hash. Still one way |
| `packPlugin`, `sharePlugin` (`plugins`) | **Extends** pack's archive step for export, without its rebuild, which would change the enabled hash. `share` is not used: an installed plugin has no `.git` |
| `enablePlugin`, `readEnables` (`app-folder-trust`) | **Extends:** a writer that drops an enable, and a recorded source |
| The admin flow: `listPlugins`, operator check, `restart`, keys route (`app-admin`) | **Extends:** stage, preview, Apply, on, off, remove; an upload and an export route beside the keys route. The screen reads `listPlugins` through `useAppSettings`, with no new read |
| The restart parent (`app-host`): restarts on exit 75 and hears the child's ready | **Extends:** copies the enables and settings text at each ready, supervises a requested restart with a readiness timeout, restores its copy on failure, and writes back through the trust record's lock |
| FIX-3191's on-disk last-good record and the start's `catch` (`app-cli`) | **Narrowed.** On a requested restart, every failure, a caught throw included, is reported to the parent, and the child restores nothing. The record is never a source for plugin enables, because the new child can rewrite it; at most it serves a non-plugin settings failure |
| `PluginSettingsPage`, `SettingsStatus`, `useAppSettings` (FIX-3180). Teammates mounts no plugin list today | **Builds on:** linked per plugin; `SettingsStatus` offers the restart |
| `RunChanges` (`packages/ui/registry/components/run-changes.tsx`): files with added and removed lines, a patch per file | **Shape reused, not imported:** `@flow-state-dev/app` does not depend on the ui registry. The approve view takes the same data (files, counts, a patch loader) so the two read alike |
| FIX-3214: the screen shows a refused plugin as ready | **Blocker.** `listPlugins` must ask the start's own plugin check before `a:install` can read the row |
| FIX-3240: settings rollback puts back only files still holding what the failed start read | **Kept for settings.** The enable map is restored from the parent's copy always ([decided](DECISIONS.md#decided-not-asked)) |
| [FIX-3167 ER-1 to ER-4 and ER-8](https://github.com/fixpoint-labs/flow-state-dev/blob/ed1c88fe/specs/epics/FIX-3167/DECISIONS.md#who-owns-what) (`ed1c88fe`) | **Owned here.** ER-3, in the epic's words: a plugin replaced since the last good start comes back turned off and is named, and a plugin whose tree is gone is dropped and named. FIX-3161 uses Apply, the check, the put-back and the view, and adds a base to the view |
| [FIX-3166 ER-7](../../epics/FIX-3166/DECISIONS.md#who-owns-what): an archive is a file, never a URL | **Kept:** the page uploads bytes |
| FIX-3173 / #6284: `installKitFile`'s stage, hash, allow and rename | **Quarried:** staging by hash comes from this lineage, now `addPlugin`. #6288 was the earlier desktop app (FIX-3156's), not this |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Stage, preview, and the Apply action | `plugins` · `addPlugin`'s `allow` | One call can't span two requests. Apply hands the staged folder to `addPlugin`, so the command and the screen share its install |
| Upload route | `app-admin` · the keys route | The store keeps action inputs, so a 20 MB pack can't be one. Same guard, same operator check |
| Export route | `plugins` · `packPlugin` | Pack's archive step, no rebuild |
| Dropping an enable; its source | `app-folder-trust` · `enablePlugin` | Same record, file and lock |
| The parent's copy at each ready, and the supervised restart | `app-cli` · FIX-3191's on-disk record | That record can be rewritten by the child it would undo, and a child that dies never runs the start's `catch`. The parent's memory is out of the child's reach |
| `PluginManager` and the one approve view | `app-admin` · `PluginSettingsPage`; ui's `RunChanges` | The settings page edits one plugin; this lists and changes them, over `useAppSettings`' list. The view lives in `@flow-state-dev/app/react`, since app can't import the ui registry; it takes `RunChanges`' data shape |

| The debt | |
|---|---|
| **Removes** | No code. The terminal stops being the only way |
| **Adds** | One screen, two routes, the admin actions, one drop writer, and start supervision in the restart parent, all permanent by design. On a failed requested restart the parent's copy is the one undo source for enables; FIX-3191's record stays only for a non-plugin settings failure. A stored field, an enable's source; older enables read "not recorded" |
| **Leaves** | `add`'s clone has no size cap until it ends and no refusal of private addresses. That is safe only while [open 1](DECISIONS.md#open-git) keeps git to your own machine; it must be paid before it widens. Per-person plugins on shared servers: FIX-3232 |

**Net: up, by one screen, its routes and start supervision,** with one Apply and one restart path.

## Need your sign-off

**[The goal](#the-goal-and-how-well-know-its-met), at that size,** with the plugin rollback in
it. If wrong: a screen whose first broken plugin keeps the desktop app down.

**[The debt](#whats-already-here-and-the-debt), up by one screen and start supervision:** one
Apply, one supervised restart, one put-back for FIX-3161 to use. If wrong: a second apply path by
FIX-3161.

**Open: two,** hardest first, each with a recommendation. Each links to its full six-part ask.
Restart or reload is not a fork: epic ER-2 fixes every restart to the admin flow's `restart`
([decided](DECISIONS.md#decided-not-asked)).

1. **[Git address: fetched by any server, or only when the server is your own machine?](DECISIONS.md#open-git)**
   I recommend your own machine only. The one to weigh: it is the hard one to take back.
2. **[Operator: anyone at this computer, or only someone who signed in?](DECISIONS.md#open-operator)**
   I recommend the rule Settings already uses.

Feature · `app` (host, admin, react) + `teammates` · large · epic [FIX-3167](https://github.com/fixpoint-labs/flow-state-dev/pull/6469)
