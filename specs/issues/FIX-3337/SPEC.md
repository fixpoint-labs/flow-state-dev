# FIX-3337 · Plugins declare the kits and plugins they need, and adding one installs them

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **adds a plugin built on another kit or plugin** | Has to know about the other piece and add it first, by hand. If they don't, the whole start fails with "requires kit … which is not installed" | One Add, from the terminal or the Plugins page. The approval card lists the plugin and every plugin it needs that isn't installed yet, each with its source, version and hash. One yes installs and enables them all, or none ([D2](DECISIONS.md#d2)) |
| **writes a plugin that extends one they already have** | No way to say so. The plugin can only fake the other kit's name in code | Names it as a folder dependency (`file:../decision-log`). Nothing is fetched. If that plugin isn't installed and on, this one plugin doesn't load, the report names the folder, and the rest of the app starts |
| **writes a plugin and wants tests and libraries** | `plugin.json`, and no contract for a `package.json` beside it | One `package.json`: `scripts.test` and `devDependencies` (libraries, which pack bundles, and test tools). `node_modules`, lockfiles and test files are never shipped ([D1](DECISIONS.md#d1), [D3](DECISIONS.md#d3)) |
| **adds two plugins that need different versions of one plugin** | n/a | One version that satisfies both is installed, once. If none does, the second Add stops before anything changes and names both plugins and both ranges ([D2](DECISIONS.md#d2)) |
| **turns off or removes a plugin others need** | n/a | The card names the plugins that stop loading with it. Removing the last plugin that needed a dependency offers that dependency too, only if Add brought it in as one |
| **has a plugin with a `plugin.json` today** | It loads | It doesn't load, and the report says to move `plugin.json` into `package.json` → `flowState`. Pack does the move for a source folder (pre-1.0, BP-034) |

## The goal, and how we'll know it's met

**Someone adds one plugin, and every plugin it needs comes with it on the same yes: installed
once, loaded before it, shared by everything that needs it, with no package manager or plugin
code run to install it. A folder dependency is never fetched, and its absence stops only the
plugin that needs it. The author tests the plugin from its own `package.json`.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake: "how plugins can define kit dependencies, so that they can be installed if needed", "A plugin can also depend on another plugin. Can come from all 3 … if it's a folder then it requires it to be preinstalled", and "leverage a plugin specific package.json file so we can manage dependencies and also allow things like setting up tests" |
| **Smaller, and rejected** | Kit dependencies only, each added on its own card. Leaves out plugin-on-plugin and folder dependencies, which Jake named, and makes the person approve pieces one by one |
| **Bigger, and not this issue's** | Turning on a kit the app ships but has switched off ([FIX-3297](https://linear.app/fixpoint-labs/issue/FIX-3297) adds the switch; until it lands, that case is refused by name). Plugin Builder drafts that declare dependencies ([FIX-3338](https://linear.app/fixpoint-labs/issue/FIX-3338)). A catalogue to browse plugins |
| **Not done if** | A dependency loads as a second copy inside its dependent · it arrives without being on the card, or the card's hash isn't the installed tree's · two ranges that don't overlap install both, or one silently · a loop hangs the start instead of being refused · an installed dependency is replaced without being shown · it works only from the terminal, not the Plugins page · it works only on the add, not on the next start · a missing folder dependency stops the whole app · remove offers a dependency something else still needs |

```mermaid
flowchart LR
  I["fixture folder · base installed · local registry · local Git"] --> A["add notes-extra on the real add path · one allow"]
  A --> R["what is on disk, enabled and loaded after a restart"]
  R -->|"tally and board enabled at the shown hashes · load before notes-extra · one module instance · no plugin code during add"| P["PASS"]
  C["control · pack bundles the dependency"] -.-> A
  R -.->|"under the control"| F["must FAIL · two instances"]
```

The check reads what is on disk and what the restarted app loaded, not what the card or a log said.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/a-plugin-brings-what-it-needs/` · no model · `pnpm tsx goals/app-kit/a-plugin-brings-what-it-needs/run.mts` · run by the implementer at completion · verdict in the build PR |
| **Signal** | `d:card` one allow lists notes-extra, tally (npm) and board (Git), and each hash shown equals the installed tree's hash; a refused allow writes nothing · `d:order` after a restart, the app loads board, then tally, then notes-extra (a chain that alphabetical order would get wrong) · `d:one` the `tally` notes-extra imports is the module tally's kit was built from · `d:no-run` a marker file tally's top-level code writes is absent until the start; no package manager is spawned · `d:range` a second plugin whose tally range shares a version with the installed one's range gets that version, shown as a replacement; one whose range shares none is refused, naming both, and nothing changes · `d:loop` two plugins that need each other are refused by name · `d:folder` with `base` absent, notes-extra doesn't load, the report names `../base`, and desk-notes still loads; with `base` present nothing is copied · `d:remove` removing notes-extra offers tally, never `base`, and never tally while another plugin needs it · `d:author` in the fixture's source folder, `npm test` passes against the installed dependency, and its pack leaves out tests, lockfile and `node_modules` |
| **Input** | A pack of notes-extra needing `tally ^2.1.0` from a registry the goal serves on loopback, `board` from a bare repository the goal serves over `https`, and `base` by folder. The same three through the Plugins page must pass too |
| **Anti-game** | Don't assert on the card's text, on `package.json` parsing, or on the host's own logs. Each passes while a dependency loads twice or arrives unseen |
| **Control that must fail** | `GOAL_CONTROL=bundle-deps` (pack bundles `tally` into notes-extra) must FAIL `d:one`. `GOAL_CONTROL=no-resolve` (add installs the dependent only) must FAIL `d:card` |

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
+   "peerDependencies": { "@flow-state-dev/core": ">=0.7.0 <0.8.0" },
+   "dependencies": {
+     "tally": "^2.1.0",                                   // a plugin from npm
+     "board": "git+https://github.com/acme/board.git#v1", // a plugin from Git
+     "base": "file:../base"                               // must already be installed
+   },
+   "devDependencies": { "date-fns": "^4.1.0", "vitest": "^4.0.0" },   // bundled, or dev only
+   "flowState": { "required": ["notes/hello.md"], "config": { … } } }
```

```diff
  // kit/index.ts: the dependency's kit is imported, not faked by name
+ import tally from "tally";
  export default defineKit({ name: "notes-extra", requires: [tally], … });
```

**Docs:** update the plugins guide (the manifest is `package.json` → `flowState`; `dependencies`
and their three sources; libraries in `devDependencies`; tests), the app kit's plugins reference
page and `packages/app/README.md`. No new page. The glossary's *plugin* entry is edited in the
build PR, since it names `plugin.json`.

## How it reaches the start

```mermaid
flowchart LR
  P["package.json · dependencies"] --> A["add or the Plugins page · resolve each plugin dependency"]
  A -->|"npm tarball · git clone at the ref · folder already installed"| S["one show: every tree and hash"]
  S -->|"one allow · all or none"| E["enable each · pulled-in marked"]
  E --> G["start · gate: a plugin passes only if its dependencies pass"]
  G --> K["kits ordered by requires"]
  K -->|"import of a dependency resolves to its gated bundle"| R["one instance"]
```

Add fetches with the fetchers it has; the gate drops a plugin whose dependency didn't pass; the
kit ordering the engine already has does the rest.

## What stays as it is

- Add never builds or runs a plugin's code, and enables exactly the trees it showed.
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
| `host-library-hooks`, `importKit` | **Extends.** A declared dependency resolves to its gated bundle; `@flow-state-dev/*` resolves from the app that runs, not from `@flow-state-dev/app` |
| `bundleEntry` (pack, not confined), `packPlugin` | **Extends.** Declared dependencies stay imports; pack honours `files` |
| `removePlugin`, `turnPluginOff`, `enablePlugin` | **Extends.** An enable records that a dependency pulled it in; the cards name dependents |
| Plugin Builder's draft writer and its four skills | **Extends.** Drafts are written with `package.json` |
| [FIX-3173 D1](../FIX-3173/DECISIONS.md#d1): add never builds or runs plugin code | **Kept.** Dependencies are fetched and shown as bytes ([D3](DECISIONS.md#d3)) |
| [FIX-3173 D3](../FIX-3173/DECISIONS.md#d3): the host range names FSD's version | **Amended**: kept in substance, moved to `peerDependencies["@flow-state-dev/core"]`. The `plugin.json` file is superseded ([D1](DECISIONS.md#d1)) |
| FIX-3180 (settings page from `plugin.json` → `config`) | **Amended**: it reads `flowState.config` |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Dependency resolution: the version every dependent accepts, loops, scope | `plugins` · `addPlugin`; `kit` · `orderKits` | Composed: each dependency runs add's fetch and inspect; loops among kits stay `orderKits`' |
| One allow over several trees, all or none | `addPlugin`'s one-tree put-back | Extends that put-back to a set |
| An npm registry fetch (metadata, tarball, integrity) | `fetchPluginTree`'s archive path; a package manager | Composed on the archive path. A package manager would run code and write files nobody was shown ([D3](DECISIONS.md#d3)) |
| The gate's dependency rule | `kit-folder` · the gate | Extends the gate's verdict, not a second pass |
| Import of a declared dependency, and host kits from the app | `host-library-hooks` | Extends the one resolve hook |
| A "pulled in by" mark | `app-folder-trust` · enable records | Extends the enable record |

| The debt | |
|---|---|
| **Removes** | `plugin.json`, its schema and the `host` field; the faked kit objects in the example plugin |
| **Adds** | A registry fetch, kept to range → version → tarball, on a maintained library where one fits, permanent by design ([D3](DECISIONS.md#d3)). Two places name a kit dependency, `dependencies` (what to install) and the kit's `requires` (order, slots); accepted because a file-only dependency has no kit; pack checks they agree both ways, through one rule (a plugin's kit is named after the plugin) |
| **Leaves** | Plugin Builder's confined drafts can't declare dependencies ([FIX-3338](https://linear.app/fixpoint-labs/issue/FIX-3338)). Switching on a shipped kit that's off ([FIX-3297](https://linear.app/fixpoint-labs/issue/FIX-3297)) |

**Net: up.** One file and a workaround go; resolution, a multi-tree install, a registry fetch and a gate rule arrive. Each is the job itself, not a second way to do an existing one.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one yes installs what a plugin needs, shared and loaded first, with nothing run; authors test from `package.json`. If wrong: we ship a manifest move that still leaves people adding pieces by hand.

**[The debt](#whats-already-here-and-the-debt), net up:** `plugin.json` goes; resolution, a multi-tree install and a registry fetch arrive. If wrong: a registry fetch we keep in step with npm's.

1. **[D2](DECISIONS.md#d2) · A plugin dependency installs once per app, as its own plugin, and FSD picks the one version.** If wrong: two plugins whose ranges don't overlap can't both be installed.
2. **[D3](DECISIONS.md#d3) · Nothing runs to install: no package manager, no install scripts. Libraries are bundled at pack, from `devDependencies`.** If wrong: a plugin can't use a library with native code.
3. **[D1](DECISIONS.md#d1) · `package.json` is the one manifest; `plugin.json` is refused by name.** If wrong: every plugin today must be moved before it loads again.

**Open: none.** D2 and D3 are the ones to weigh: each goes against a point in the 12-19 Linear comment, and DECISIONS.md says why.

Feature · `app` + `engine` + `core` + `teammates` + example plugins · large · no epic
