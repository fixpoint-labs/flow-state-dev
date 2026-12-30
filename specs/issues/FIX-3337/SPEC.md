# FIX-3337 · Plugins declare the kits and plugins they need, and adding one installs them

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **adds a plugin built on another kit or plugin** | Has to know about the other piece and add it first, by hand. If they don't, the whole start fails with "requires kit … which is not installed" | One Add, from the terminal or the Plugins page. The approval card lists the plugin and every plugin it needs that isn't installed yet, each with its source, version and hash. One yes installs and enables them all, or none ([D2](DECISIONS.md#d2)) |
| **writes a plugin that extends one they already have** | No way to say so. The plugin can only fake the other kit's name in code | Names it as a folder dependency (`file:../decision-log`). Nothing is fetched. If that plugin isn't installed and on, this one plugin doesn't load, the report names the folder, and the rest of the app starts |
| **writes a plugin and wants tests and libraries** | `plugin.json`, and no contract for a `package.json` beside it. No native libraries, and a Plugin Builder draft can't be installed or run under a harness | One `package.json`, as any npm package. In developer mode the folder is a normal npm project: `npm install` with scripts and native modules, `npm test`, the harness. The shipped copy carries its lockfile, never `node_modules` or tests ([D1](DECISIONS.md#d1), [D3](DECISIONS.md#d3)) |
| **adds someone else's plugin that uses libraries** | n/a | After the yes, its libraries install from its lockfile with scripts off; prebuilt native ones work. The card lists them, marks those with an install script, and has a switch to allow scripts for this plugin. Safe mode, on by default, can be turned off to allow them for every plugin ([D3](DECISIONS.md#d3)) |
| **adds two plugins that need different versions of one plugin** | n/a | One version that satisfies both is installed, once. If none does, the second Add stops before anything changes and names both plugins and both ranges ([D2](DECISIONS.md#d2)) |
| **turns off or removes a plugin others need** | n/a | The card names the plugins that stop loading with it. Removing the last plugin that needed a dependency offers that dependency too, only if Add brought it in as one |
| **has a plugin with a `plugin.json` today** | It loads | It doesn't load, and the report says to move `plugin.json` into `package.json` → `flowState`. Pack does the move for a source folder (pre-1.0, BP-034) |

## The goal, and how we'll know it's met

**Someone adds one plugin, and every plugin it needs comes with it on the same yes: installed
once, loaded before it, shared by everything that needs it. Its libraries install from its
lockfile after the yes, exactly as the card showed, with others' install scripts run only when
allowed. A folder dependency is never fetched, and its absence stops only the plugin that needs
it. The author builds and tests the plugin as a normal npm project.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake: "how plugins can define kit dependencies, so that they can be installed if needed", "A plugin can also depend on another plugin. Can come from all 3 … if it's a folder then it requires it to be preinstalled", and "leverage a plugin specific package.json file so we can manage dependencies and also allow things like setting up tests" |
| **Smaller, and rejected** | Kit dependencies only, each added on its own card. Leaves out plugin-on-plugin and folder dependencies, which Jake named, and makes the person approve pieces one by one |
| **Bigger, and not this issue's** | Turning on a kit the app ships but has switched off ([FIX-3297](https://linear.app/fixpoint-labs/issue/FIX-3297) adds the switch; until it lands, that case is refused by name). Plugin Builder drafts that declare dependencies ([FIX-3338](https://linear.app/fixpoint-labs/issue/FIX-3338)). A catalogue to browse plugins |
| **Not done if** | A dependency loads as a second copy inside its dependent · npm runs before the yes, or a script runs in safe mode without the card's switch · the installed `node_modules` isn't the lockfile's · it arrives without being on the card, or the tree installed isn't the fetched tree whose hash the card showed · two ranges that don't overlap install both, or one silently · a loop hangs the start instead of being refused · an installed dependency is replaced without being shown · it works only from the terminal, not the Plugins page · it works only on the add, not on the next start · a missing folder dependency stops the whole app · remove offers a dependency something else still needs |

```mermaid
flowchart LR
  I["fixture folder · base installed · local registry · local Git"] --> A["add notes-extra on the real add path · one allow"]
  A --> R["what is on disk, enabled and loaded after a restart"]
  R -->|"tally and board enabled at the shown hashes · load before notes-extra · one module instance · no script without the switch"| P["PASS"]
  C["control · pack bundles the dependency"] -.-> A
  R -.->|"under the control"| F["must FAIL · two instances"]
```

The check reads what is on disk and what the restarted app loaded, not what the card or a log said.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-brings-what-it-needs/` · no model · `pnpm tsx goals/app-kit/a-plugin-brings-what-it-needs/run.mts` · run by the implementer at completion · verdict in the build PR |
| **Signal** | `d:card` one allow lists notes-extra, tally (npm) and board (Git), and each hash shown equals its fetched tree's hash (lockfile included), checked again before `npm ci`; each enable records the tree after `npm ci`, `node_modules` included; a refused allow writes nothing · `d:order` after a restart, the app loads board, then tally, then notes-extra (a chain that alphabetical order would get wrong) · `d:one` the `tally` notes-extra imports is the module tally's kit was built from · `d:scripts` notes-extra's library `stamp` has a `postinstall` that writes a marker: with safe mode on and the switch off, the marker is absent after Add and `stamp` still loads; with the switch on, it is present; a refused card leaves no `node_modules` and no marker · `d:lock` the installed `node_modules` matches the lockfile's integrity hashes, and editing one file in it drops notes-extra at the next start · `d:range` a second plugin whose tally range shares a version with the installed one's range gets that version, shown as a replacement; one whose range shares none is refused, naming both, and nothing changes · `d:loop` two plugins that need each other are refused by name · `d:folder` with `base` absent, notes-extra doesn't load, the report names `../base`, and desk-notes still loads; with `base` present nothing is copied · `d:remove` removing notes-extra offers tally, never `base`, and never tally while another plugin needs it · `d:dev` the fixture's source folder, linked in developer mode after a plain `npm install` (scripts on), loads with `stamp` and passes `npm test` against the peer plugins; its pack keeps the lockfile and leaves out tests and `node_modules` |
| **Input** | A pack of notes-extra with the library `stamp` and needing `tally ^2.1.0` from a registry the goal serves on loopback, `board` from a bare repository the goal serves over `https`, and `base` by folder. The same three through the Plugins page must pass too |
| **Anti-game** | Don't assert on the card's text, on `package.json` parsing, or on the host's own logs. Each passes while a dependency loads twice or arrives unseen |
| **Control that must fail** | `GOAL_CONTROL=bundle-deps` (pack bundles `tally` into notes-extra) must FAIL `d:one`. `GOAL_CONTROL=no-resolve` (add installs the dependent only) must FAIL `d:card`. `GOAL_CONTROL=scripts-on` (Add ignores safe mode) must FAIL `d:scripts` |

## What changes

![Today: a plugin folder holds plugin.json and its bundled kit, and anything it needs is added separately by hand. After: one package.json with a flowState key; Add reads its dependencies, fetches each plugin dependency it lacks into its own plugins folder, and enables them all on one approval; a folder dependency must already be there](figures/what-changes.svg)

Left is today: each plugin is added alone. Right is after: one card covers the plugin and what it needs, and each dependency is its own installed plugin, not a copy inside the dependent.

**A plugin's one manifest, as its author writes it:**

```diff
- plugin.json
- { "name": "notes-extra", "version": "1.0.0",
-   "host": { "flow-state-dev": ">=0.7.0 <0.8.0" },
-   "required": ["notes/hello.md"], "config": { … } }
+ package.json
+ { "name": "notes-extra", "version": "1.0.0",
+   "files": ["kit/bundle.mjs", "notes", "workforce", "ui"],
+   "scripts": { "test": "vitest run" },
+   "peerDependencies": {                                  // one shared copy, supplied beside it
+     "@flow-state-dev/core": ">=0.7.0 <0.8.0",            // the host
+     "tally": "^2.1.0",                                   // a plugin from npm
+     "board": "git+https://github.com/acme/board.git#v1", // a plugin from Git
+     "base": "file:../base"                               // must already be installed
+   },
+   "dependencies": { "date-fns": "^4.1.0" },              // libraries, installed from the lockfile
+   "devDependencies": { "vitest": "^4.0.0" },             // build and test only
+   "flowState": { "required": ["notes/hello.md"], "config": { … } } }
```

```diff
  // kit/index.ts: the dependency's kit is imported, not faked by name
+ import tally from "tally";
  export default defineKit({ name: "notes-extra", requires: [tally], … });
```

**Docs:** update the plugins guide (the manifest is `package.json` → `flowState`; plugin
dependencies in `peerDependencies` and their three sources; libraries in `dependencies` with a
lockfile; developer mode, the script switch and safe mode; tests), the app kit's plugins reference
page and `packages/app/README.md`. No new page. The glossary's *plugin* entry is edited in the
build PR, since it names `plugin.json`.

## How it reaches the start

```mermaid
flowchart LR
  P["package.json · peerDependencies"] --> A["add or the Plugins page · resolve each plugin dependency"]
  A -->|"npm tarball · git clone at the ref · folder already installed"| S["one show: every tree, hash and library"]
  S -->|"one allow · all or none"| N["npm ci from each lockfile · scripts per switch or safe mode"]
  N --> E["enable each at its installed hash · pulled-in marked"]
  E --> G["start · gate: a plugin passes only if its dependencies pass"]
  G --> K["kits ordered by requires"]
  K -->|"import of a dependency resolves to its gated bundle"| R["one instance"]
```

Add fetches with the fetchers it has and runs npm only after the yes; the gate drops a plugin
whose dependency didn't pass; the kit ordering the engine already has does the rest.

## What stays as it is

- Add never runs a plugin's own code, and enables exactly the trees it showed; the lockfile is
  part of what it shows.
- Trust, enables by tree hash, the settings page's config form, the reach check.
- Kit ordering and loop refusal among kits: `createFlowState` keeps both, by `requires`.
- Host libraries (React, zod, `@flow-state-dev/*`) come from the app, never from a plugin.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| **Whatever already does this job** (install what a plugin needs) | **None.** Searched `dependenc`, `requires`, `install`, `peer` across `packages/app`, `packages/engine`, `packages/teammates`, and the mechanism list (`plugins`, `kit-folder`, `app-folder-trust`, `app-admin`). Closest: `addPlugin`, which adds one plugin; this extends it |
| `plugins` · `pluginManifestSchema`, `readPluginManifest`, `checkPlugin`, `PLUGIN_MANIFEST` | **Replaces.** They read `package.json`; `host` becomes `peerDependencies["@flow-state-dev/core"]` through the same range check |
| `plugins` · `addPlugin`, `fetchPluginTree`, `inspectPluginTree`, `clone` | **Extends.** Resolves dependencies, shows every tree on one allow, enables them all or none. An npm tarball goes through the archive extraction; `clone` takes a ref |
| `app-admin` · `stagePlugin` → `previewPlugin` → `applyPlugin`, the upload route | **Extends.** The page's one preview carries the dependency trees too |
| `kit-folder` · the gate (`passedPlugins`), `PLUGIN_LAYOUT` | **Extends.** A plugin passes only if each declared dependency passes; `package.json` joins the layout |
| `kit` · `defineKit({ requires })`, `orderKits` | **Builds on.** Load order and loops among kits, unchanged |
| `host-library-hooks`, `importKit` | **Extends.** A plugin dependency resolves to its gated bundle; a library in `dependencies` from the plugin's own `node_modules`; `@flow-state-dev/*` from the app that runs, not from `@flow-state-dev/app` |
| `bundleEntry` (pack, not confined), `packPlugin` | **Extends.** Peer and library imports stay imports; pack honours `files` and keeps the lockfile |
| `bundleEntry` (confined), Plugin Builder drafts | **Amended**: a draft loads in developer mode, a normal npm folder; the confined build stays for the reach check's import graph |
| `removePlugin`, `turnPluginOff`, `enablePlugin` | **Extends.** An enable records that a dependency pulled it in; the cards name dependents |
| Plugin Builder's draft writer and its four skills | **Extends.** Drafts are written with `package.json` |
| [FIX-3173 D1](../FIX-3173/DECISIONS.md#d1): add never builds or runs plugin code | **Amended**: Add still never runs a plugin's own code or builds it; after the yes it runs `npm ci` for its libraries, scripts off unless allowed ([D3](DECISIONS.md#d3)) |
| [FIX-3173 D3](../FIX-3173/DECISIONS.md#d3): the host range names FSD's version | **Amended**: kept in substance, moved to `peerDependencies["@flow-state-dev/core"]`. The `plugin.json` file is superseded ([D1](DECISIONS.md#d1)) |
| FIX-3180 (settings page from `plugin.json` → `config`) | **Amended**: it reads `flowState.config` |
| [#6318](https://github.com/fixpoint-labs/flow-state-dev/pull/6318), the Teammates and plugins project spec: PR-3 (one layout with `plugin.json`), PD-3 ("Rejected: a folder that installs its own npm dependencies") and "Not an npm plugin ecosystem" | **Amended** by D1 and D3: the layout reads `package.json`, and a plugin's libraries install with npm. The project spec is refreshed once D1–D3 are signed off |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Dependency resolution: the version every dependent accepts, loops, scope | `plugins` · `addPlugin`; `kit` · `orderKits` | Composed: each dependency runs add's fetch and inspect; loops among kits stay `orderKits`' |
| One allow over several trees, all or none | `addPlugin`'s one-tree put-back | Extends that put-back to a set |
| An npm registry fetch for plugin dependencies (metadata, tarball, integrity) | `fetchPluginTree`'s archive path; npm | Composed on the archive path. A plugin must be shown before anything installs it, so npm can't fetch it |
| `npm ci` for a plugin's libraries, after the yes, with the script switch and safe mode | Bundling at pack (the first D3) | npm itself, run under add's registry and host rules. Bundling can't carry native modules or install scripts ([D3](DECISIONS.md#d3)) |
| Developer mode: a plugin loaded from its own folder | Add's installed copy | A second way to load a plugin, kept to folders on this machine; gated by hash like any plugin |
| The gate's dependency rule | `kit-folder` · the gate | Extends the gate's verdict, not a second pass |
| Import of a declared dependency, and host kits from the app | `host-library-hooks` | Extends the one resolve hook |
| A "pulled in by" mark | `app-folder-trust` · enable records | Extends the enable record |

| The debt | |
|---|---|
| **Removes** | `plugin.json`, its schema and the `host` field; the faked kit objects in the example plugin |
| **Adds** | A registry fetch for plugin dependencies, kept to range → version → tarball, on a maintained library where one fits, permanent by design. npm as a host requirement for plugins with libraries, and a safe-mode setting ([D3](DECISIONS.md#d3)). Developer mode, a second way to load a plugin, permanent by design: an author's own folder is not an install. Two places name a kit dependency, `peerDependencies` (what to install) and the kit's `requires` (order, slots); accepted because a file-only dependency has no kit; pack checks they agree both ways, through one rule (a plugin's kit is named after the plugin) |
| **Leaves** | Plugin Builder writing dependencies into drafts and running their tests ([FIX-3338](https://linear.app/fixpoint-labs/issue/FIX-3338)); this issue gives drafts developer mode. Switching on a shipped kit that's off ([FIX-3297](https://linear.app/fixpoint-labs/issue/FIX-3297)) |

**Net: up.** One file, a workaround and the no-native rule go; resolution, a multi-tree install, a registry fetch, an npm step, developer mode and a gate rule arrive. Each is the job itself, not a second way to do an existing one.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one yes installs what a plugin needs, shared and loaded first, its libraries from its lockfile; authors build and test as a normal npm project. If wrong: we ship a manifest move that still leaves people adding pieces by hand.

**[The debt](#whats-already-here-and-the-debt), net up:** `plugin.json` goes; resolution, a multi-tree install, a registry fetch, an npm step and developer mode arrive. If wrong: npm becomes a host requirement we have to keep safe.

1. **[D3](DECISIONS.md#d3) · Libraries install with npm. Your own folder plugin is a normal npm project; others' plugins install from their lockfile with scripts off until the card's switch or safe mode allows them. Plugin dependencies move to `peerDependencies`.** If wrong: a script in someone else's plugin runs at Add when the person allowed it.
2. **[D2](DECISIONS.md#d2) · A plugin dependency installs once per app, as its own plugin, and FSD picks the one version.** If wrong: two plugins whose ranges don't overlap can't both be installed.
3. **[D1](DECISIONS.md#d1) · `package.json` is the one manifest; `plugin.json` is refused by name.** If wrong: every plugin today must be moved before it loads again.

**Open: none.** D3 is the one to weigh: it was reworked on 12-20, and it moves plugin dependencies from `dependencies` to `peerDependencies`. D2 goes against a point in the 12-19 Linear comment.

Feature · `app` + `engine` + `core` + `teammates` + example plugins · large · no epic
