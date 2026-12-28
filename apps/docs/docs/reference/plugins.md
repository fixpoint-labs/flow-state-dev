---
title: Plugins
type: reference
description: "A plugin's package.json and layout, the add, pack, share and link commands, what each import of @flow-state-dev/app exports, limits, and every refusal."
---

# Plugins

A plugin is a folder that fills an app's slots, shipped as a `.fsd-plugin` archive or a git repository. [Build and share a plugin](../build/plugins.md) walks through one.

## Layout

A plugin's tree is every file in its folder, and its hash identifies exactly those files.

| Path in the plugin | What it is |
| --- | --- |
| `package.json` | The manifest. Required |
| `kit/index.ts` | The plugin's kit, default-exported. Optional |
| `kit/bundle.mjs` | The built kit, written by `pack`. Required when there is a `kit/` |
| `package-lock.json` | Required when `dependencies` names a library |
| Files a slot's `files` pattern matches | Fill that slot |
| Any other file | Part of the tree and its hash. Listed in the install report as read by no slot |

Plugins are read from `plugins/<name>/` under `~/.flow-state/` and under `.flow-state/` in the folder the app is opened on, once that folder is trusted. In a file slot, a later scope's file wins a shared key, so the folder's wins over the user's. Two files in one scope that give one key stop the app.

## Manifest

| Field | Rule |
| --- | --- |
| `name` | Required. Lowercase letters, digits and single hyphens, at most 64. No npm scope. Must match the installed folder's name |
| `version` | Required. Such as `1.2.0`. No prereleases |
| `description` | Optional |
| `peerDependencies["@flow-state-dev/core"]` | Required. An npm range of Flow State versions, such as `^0.7.0` or `>=0.7.0 <0.8.0` |
| `dependencies` | npm libraries, installed from the lockfile |
| `files` | When it names anything, `pack` archives only that, plus `package.json` and `package-lock.json`. Negated entries are refused |

Another `@flow-state-dev/*` peer is checked against the version the app has installed. Every other peer dependency names a plugin. Other npm keys, such as `scripts` and `devDependencies`, are not read.

### `flowState`

A `package.json` without a `flowState` key is not a plugin. Use `{}` when there is nothing to say. Unknown keys are refused by name.

| Key | Meaning |
| --- | --- |
| `required` | Paths that a slot in the app must read, or the start fails |
| `config` | The kit's config as JSON Schema. `pack` writes it from `configSchema`, and removes it for a kit with none. A `trustedOnly` field carries `"x-fsd-trustedOnly": true` |
| `icon` | An `.svg` or `.png` in the plugin, at most 32 KB, shown in the plugin list and approval. An SVG needs `xmlns="http://www.w3.org/2000/svg"`. No hidden path |

A plugin kit's settings live at `plugins.<name>` in `settings.json`.

## The kit and its imports

- The kit's `name` is the plugin's name.
- A plugin in `peerDependencies` whose kit this kit can see at `pack` must be in `requires`. A plugin in `requires` must be a peer dependency.
- React, React DOM, `react/jsx-runtime`, zod and `@flow-state-dev/*` come from the app, as do Node's built-ins.
- A plugin dependency is imported by its package name and is one shared instance.
- Libraries in `dependencies` come from the plugin's own `node_modules`.
- `pack` bundles any other package into `kit/bundle.mjs`. A built kit that imports one by name is refused.

## Commands

Every app made with `createAppCli` has them. A command of your own with one of these names throws when the CLI is made.

| Command | What it does |
| --- | --- |
| `add <source> [folder] [--scope folder\|user]` | Shows every tree and hash, then installs and enables them on a yes |
| `pack <plugin-dir> [--out dir]` | Writes `<name>-<version>.fsd-plugin`, rebuilding the kit. `--out` defaults to the current folder |
| `share <plugin-dir> [--out dir]` | `pack`, then prints the `add` commands for the file and the `origin` remote |
| `link <plugin-dir> [folder] [--scope folder\|user]` | Enables a source folder in developer mode |

A source for `add` is a path ending `.fsd-plugin`, or an `https` or `ssh` git address. A git clone uses your credential helpers and none of the rest of your git config. A `.fsd-plugin` file inside a plugin folder or repository is left out, so packing twice gives the same archive.

Bad arguments exit 2. A refusal exits 1 with its message. `add` and `link` with no terminal to ask on change nothing and exit 1.

There is no command to turn a plugin off or remove it. Use the Plugins screen.

## Enabling and loading

- An enable records the hash of the tree you approved. A changed file, including an installed library, means the plugin does not load.
- A plugin that does not load is listed in the install report with why, and the app starts without it.
- A plugin loads only if every plugin it needs loaded.
- Adding an installed plugin again replaces it in one step. If that fails, the old copy stays enabled.
- `flowState.config` that differs from the kit's `configSchema` fails the start, naming the plugin.
- Developer mode leaves `node_modules` and `.git` out of the hash. Flow State runs no command in the folder.

## Plugin dependencies

| Written as | Where it comes from |
| --- | --- |
| A version range, `"^2.1.0"` | The npm package from `registry.npmjs.org` |
| `git+https://…#v1` or `git+ssh://…` | A tag or branch from a public host, with none of your git credentials |
| `file:../base` | Never fetched. It must already be installed and on |

A dependency is installed once per app, at the highest version every plugin that needs it accepts. An installed copy that satisfies every range is reused, and turned on if it is off. A newer version shows as a replacement. One approval covers the whole set, and either all of it installs or none. A missing `file:` dependency is named on the approval screen, and the plugin that needs it does not load.

Removing a plugin on the Plugins screen offers to remove what `add` pulled in for it that nothing else needs. Turning off or removing a plugin that others need names those that stop loading.

## Libraries and install scripts

After the yes, `add` runs `npm ci --omit=dev --omit=peer` in a temporary copy of the tree it showed. It uses one registry, none of your npm config or tokens, and a temporary `HOME`. The approval lists every library and marks those with an install script.

Safe mode keeps install scripts off. It is on unless `~/.flow-state/settings.json` sets `plugins.safeMode` to `false`. With it on, you can allow scripts per plugin, in the terminal or with a checkbox on the screen. The choice is remembered for that tree hash only. The plugin's own lifecycle scripts never run.

## Limits

| Limit | Value |
| --- | --- |
| A plugin's files, and an archive or clone | 20 MB, 2,000 files |
| A plugin with its libraries installed | 256 MB |
| Plugins one `add` pulls in | 32, and 100 MB fetched |
| Icon | 32 KB |
| A worker instruction fill | 250 characters, folded to one line |

## Refusals

| When | What happens |
| --- | --- |
| `add` or `link` into an untrusted folder | Refused. Trust it with `init` |
| `--scope user` on an app with `principals: "multi"` | Refused. User-scope plugins aren't supported there |
| A source that is `http`, `file://`, a bare path or starts with `-` | Refused before any process starts |
| The Flow State version is outside the plugin's range | Refused, naming the range and the version |
| Plugin ranges that share no version, or plugins that need each other | Refused before anything changes, naming them |
| A link in the tree, or a control character in a path | Refused |

| Libraries | What happens |
| --- | --- |
| No `package-lock.json` | Refused |
| An `.npmrc` in the plugin | Refused |
| A lockfile entry off the registry's host or scheme, Git included | Refused |
| A lockfile entry that links a folder as a library | Refused |
| No `npm` on `PATH` | `add` is refused for a plugin with libraries |

| `pack` and `link` | What happens |
| --- | --- |
| `files` leaves out the kit bundle, the icon or a `required` path | `pack` refuses |
| `link` on a folder you don't own, or one others can write | Refused |
| `link` while a plugin of that name is installed in the scope | Refused |

## Worker instruction slots

A Workforce worker declares slots in `WORKER.md` as `instructionSlots:`, a map of slot name to a one-line title. There are two ways to fill one:

- A file at `workforce/org/workers/<worker>/slots/<slot>.md` or `workforce/teams/<team>/workers/<worker>/slots/<slot>.md`.
- A kit contribution to `workforce.slots.instructionFills`, as `{ worker, slot, text }`.

The worker reads each filled slot after its own instructions and before the user's additional instructions, with each line attributed to `kit "<name>"`, `the app`, `plugin "<name>"`, `the user folder` or `the working folder`. A fill over 250 characters or empty, or for a slot the worker doesn't declare, stops the start. A fill for a worker the app doesn't have is skipped with a warning.

To get the same attribution in a slot of your own, declare `slot.list(schema, { authored: true })`. The install receives `{ author, value }` entries. Keyed slots don't take `authored`.

## UI slots

A UI slot is `slot.keyed(uiSlotValue)`. Each fill is `{ entry, title? }`, where `entry` is a module that default-exports a component. `uiSlotValueWith({ order: z.number().optional() })` adds fields of your own, each a string, number or boolean.

On the server, pass the app's kits to `opened.uiFills(kits)` and install the `kit` and `adapter` it returns. Fills are built at start. A fill's own error never stops the start. A stylesheet a fill imports is linked before the fill draws.

A fill shares the page's host libraries. Add another `@flow-state-dev/*` package with `provideHostLibraries`. Any other package is bundled into the fill. Put `UiFillArea` around a part of the page where fills come and go, so a fill that throws while unmounting redraws that part only. `UiSlot` has one already.

### Item renderers

A renderer draws one kind of item in a conversation. Install `itemRenderers()` and wrap the feed in `<UiRenderers renderers={yourOwn}>`. A plugin kit requires `{ kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } }` and fills it, keyed `message`, `data:<dataType>`, `container:<component>` or `component:<name>`.

A tool emits `ctx.emit.data("<plugin>:<card>", value)`, and the component keyed `data:<plugin>:<card>` receives `{ item }`, with the value at `item.value`. Your own renderers win over a plugin's. The built-in fallback draws an item until its renderer loads.

## The Plugins screen

`PluginManager` takes `settings` (from `useAppSettings()`) and optionally `onRestart`, `openPreview` and `appName`. Changes collect into one batch, shown with each tree's hash, source and files. Approving makes them and calls `onRestart` once. Without it, they apply at the next restart. A batch installs at most one new plugin. Export downloads an enabled plugin as a `.fsd-plugin` that enables the same hash elsewhere.

Staging puts a tree aside to be previewed. It is not installed. `openPreview` previews a tree already staged, for a page another window sent a pack to.

### What a change needs

The admin flows come from `opened.admin({ operator })`: `app-admin` for settings, and `app-admin-guarded` for restart and plugin changes. A guarded change needs all of:

- The caller is the operator.
- The server's `resolvePrincipal` is your own. With the development default, every guarded change is refused.
- The start secret. `start` makes one each run, writes it to `.flow-state/data/<app>/start-secret`, readable by your account only, and adds it to the address it opens.

An upload is read up to 20 MB. A git address can be staged only when the server listens on loopback, serves one user and trusts no proxy. Nothing is installed until Apply names the hash the preview showed.

A draft folder under `.flow-state/data/.plugin-drafts/<name>/` can also be staged, with `stagePlugin({ draft, scope? })`, an action of `app-admin-guarded`. Its preview shows a diff against the installed plugin and lists what the code reaches: network, machine, environment variables and host libraries. Code the check can't read, such as `eval` or a computed `import`, is refused. The list reflects what the code says, not all it could do once running.

## Exports

### `@flow-state-dev/app/host`

Server only.

| Export | What it does |
| --- | --- |
| `addPlugin(source, { workingRoot, scope?, principals, allow, registry? })` | `add`. Returns `{ added: false }` or `{ added: true, name, hash, path }` |
| `packPlugin(dir, outDir)`, `sharePlugin(dir, outDir)` | Return `{ file }`, with `name` and `version` for `pack` and `remote` for `share` |
| `linkPlugin(dir, { workingRoot, scope?, principals, allow })` | Returns `{ linked: false }` or `{ linked: true, name, hash, folder }` |
| `startSources({ workingRoot, trust })`, `checkPlugin`, `pluginKits(sources)` | The folders a start reads, the manifest check, and the kits of the plugins that load |
| `pluginSettingsKey(name)`, `listSlots(kits, fill?)` | A plugin's settings key, and every slot the kits declare with the shape each takes |
| `buildUiFills(kits, outDir, { root?, fill? })`, `serveUiFills(fills)` | Build the UI fills and serve them |

`allow` receives what would be installed and returns `true`, `false`, or `{ scripts: [name] }` to let those plugins' libraries run install scripts.

### `@flow-state-dev/app/kit`

For kits and plugin builds: `uiSlotValue`, `uiSlotValueWith`, `itemRenderers`, `trustedOnly`, `bundleEntry` and `HOST_LIBRARIES`.

### `@flow-state-dev/app/react`

| Export | What it does |
| --- | --- |
| `UiSlot`, `useUiSlot`, `UiFill`, `UiFillArea` | Draw a slot's fills, or lay them out yourself |
| `UiRenderers`, `RendererPropsProvider`, `provideHostLibraries` | Item renderers, extra props for them, and extra host libraries |
| `PluginManager`, `PluginApproval`, `usePluginChanges` | The Plugins screen, its approval view and the steps behind it |
| `useAppSettings`, `PluginSettingsPage`, `SettingsStatus` | The plugin list, one plugin's settings form, and the restart notice |
| `withStartSecret`, `PLUGIN_PACK_EXTENSION` | The fetch for admin requests, and `".fsd-plugin"` |
| `APP_DESKTOP_BRIDGE`, `DesktopBridge` | The global a desktop app sets. `onPack(listener)` receives an opened or dropped pack's name and bytes |

### `@flow-state-dev/engine/folder`

`passedPlugins(sources)` returns the plugins a start would load. `listFiles(root)` lists a folder's files as a start reads them.
