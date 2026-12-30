# Kits

A kit is the installable unit above a flow. A feature author ships a feature as a kit; an app installs several kits in one list, in any order, each with one config object:

```ts
createFlowState({
  kits: [harnesses({ workspace }), workforce({ model })],                                                 // any order
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },         // the folders every kit reads
  fill: { [harnesses.slots.harnesses]: [claudeCodeHarness(), codexHarness(), cursorHarness()] },          // the app's own fill
  flows: [readiness, context],                                                                             // the app's own flows
  stores,
});
```

It is the third way to put a feature's pieces into an app, beside a flow's `flows:` entry and a block's `uses`, and it composes the first: a kit's install returns flows, and the flows carry their resources, views and mixins. Design history: `specs/issues/FIX-2626/`; mechanism row `kit` in `docs/mechanisms/mechanisms.yaml`.

## Where each piece lives

| Piece | Package | Why there |
|---|---|---|
| `defineKit`, `slot.keyed` / `slot.list` | `core` (`packages/core/src/kit/`) | A kit's definition has no Node import, so it can sit on any entry |
| `createFlowState({ kits, fill, folders })`, ordering, slot merge, install | `engine` (`packages/engine/src/flowstate/kits.ts`) | Installing is the runtime's job; it registers into the same flow registry `flows:` uses |
| The walk primitives | `engine/folder` (`packages/engine/src/folder/walk.ts`), Node-only | The kit system must not depend on one kit; `fsdev gen`'s walk imports them from here |
| `files` / `read` / `required` on `slot.keyed` / `slot.list`, `files` / `read` on `slot.hooks`, and the `SlotFile` a reader is handed | `core` (`packages/core/src/kit/`) | A declaration only: `core` checks the pattern's spelling and matches no paths |
| The shared walk, `treeHash` and the install report (`createFlowState({ folders })`) | `engine/folder` (`fill.ts`, `tree.ts`), Node-only | One walk per scope. The host supplies the scopes and its trust and enable answers; `engine` imports no host file |
| The naming rule (`segmentNameProblem`) | `core/helpers` | Pure; a kit name and every workforce folder name obey it |

A kit has no client half (FIX-2626 D1). Screens import a kit package's views, hooks and components like any other export.

## A definition

```ts
export const workforce = defineKit({
  name: "workforce",                                  // lowercase-hyphen; half of every slot key
  config: z.object({ model: z.string() }),            // the factory checks it at the app's own call
  slots: {
    workerFlows: slot.keyed(workerFlowSchema),
    workers: slot.keyed(workerSchema, { files: "workforce/{org,teams/*}/workers/*/WORKER.md", read: readWorker }),
  },
  install: ({ config, slots }) => ({ flows: hire(slots.workers, slots.workerFlows, config) }),
});

export const harnesses = defineKit({
  name: "harnesses",
  requires: [workforce],
  slots: { harnesses: slot.keyed(harnessSchema) },
  contributes: ({ config, slots }) => ({ [workforce.slots.workerFlows]: { coder: coderFlow(config, slots.harnesses) } }),
  install: ({ config }) => ({ flows: [readinessFlow(config)] }),
});
```

The factory (`workforce({ model })`) returns a `KitInstance`; it takes the kit's config and nothing else. No kit owns a folder: the app names its folders once, as `folders.scopes`, and every kit's slots read them. `instance.without(slotKey, key?)` drops that kit's contribution to one slot, or one entry of a keyed slot.

## Install, in two halves

```mermaid
flowchart LR
  A["createFlowState · kits"] --> V["each kit factory · config checked"]
  V --> O["order by requires"]
  O --> S["merge slots · dependents first · schema checked"]
  S --> F["fill from files · one walk per scope · merge again · required"]
  F --> I["each install, in order"]
  I --> G["flow registry · one per id"]
  F -.->|"a reader rejects · a link · required unfilled"| X["ready() rejects · app does not start"]
```

**At construction (synchronous).** `planKits` orders the kits so each installs after every kit it requires; ties keep the app's listed order. It then walks that order backwards, so dependents contribute first: for each kit it merges the kit's own slots (contributions in install order, then the app's `fill`, last), and only then calls the kit's `contributes({ config, slots, hasSlot })`. Filling a slot no installed kit declares is refused; `hasSlot(key)` tells a kit that also runs beside a version without the slot. A kit's `contributes` and its `install` therefore see their own slots fully filled. Each slot entry is stored as its schema parsed it, so defaults and coercions apply.

All of these throw one `FlowStateConfigError` naming every problem, as a duplicate flow id does: a kit listed twice, a requirement that is not installed, kits that require each other, a fill of an undeclared slot, a fill by a kit that does not require the slot's owner (directly or through another kit), a keyed key given twice (naming both contributors), and an entry its slot's schema refuses.

**At start-up** (`#buildRuntime`, shared by `ready()`, `getRouter()` and `getRuntime()`). When the app passed `folders`, `installKits` first runs the shared walk (below) and merges the slots again with the files' fills, so a kit's `contributes` and `install` see them; then it checks every `required` slot, before any install runs. Any refusal rejects start-up with every problem named; the stores never open. Then each install runs in order and its flows are registered. `meta.flowKeys` lists a kit's flows only after start-up.

**A change to every flow.** An install may return `everyFlow(flow)`. Once all installs have run, the engine hands it each flow the app's kits installed, whichever kit's, and serves what it returns: the same flow, or a copy under the same id with more on it. The workforce kit uses it to count the tokens of flows it didn't build. A flow in the app's own `flows` is served as given.

**When the app serves.** An install may also return `onStarted(host)`. The engine invokes each hook once when it builds the router, or starts a process-only worker, alongside scheduler startup. Resolving the runtime alone does not invoke it. Hooks run without delaying startup; a rejection is logged with the kit's name and retried on the next app start. Disposal first aborts `host.signal`, so a hook that started a process (a harness readiness check, say) ends it, then gives outstanding hooks and the recovery sweep a shared five-second drain before closing stores.

The hook's `KitStartedHost` lists shared user cells with `userCells()` and reads their stored resources with `readUserResources(cell, keyPrefix)`. The workforce kit uses those reads to restore missing routine and poll index entries with `ScheduleIndex.ensure`: existing due times and stored poll cursors stay unchanged.

## Slots

A slot key is `<kit>.<slot>`, read from the owning factory (`workforce.slots.workerFlows`), never spelled. A kit name refuses `.` so a key always splits back.

- **Keyed**: a contributor gives a record, or a list of entries each keyed by its string `id`. A single entry goes in a list: a plain object is always read as a record. A key given twice is refused, naming both.
- **List**: a contributor gives an entry or an array; entries append in install order, the app's last.
- **Hooks** (`slot.hooks({ point: hook, ... })`): blocks put on named points in the flows the kit installs. The factory gives one key per point (`workforce.slots.hooks.taskSettled`), and `.at(name)` before the point narrows a fill to the one hook block of that name. Each point's fills merge as a list does. How they reach a flow and resolve is in [`hooks.md`](./hooks.md#from-a-kit).

Only the app (`fill`) or a kit that requires the owner can fill a slot, or, with `files`, the host's folders.

## Slots filled from files

A keyed or list slot can name its files: `slot.keyed(noteSchema, { files: "notes/*.md", read, required })`. `files` is a glob relative to each root the walk reads; `read(file)` is handed one `SlotFile` (`path`, `scope`, `plugin`, `text`, and `neighbour(path)`) and returns what a contribution gives: a record of entries for a keyed slot, an entry or a list for a list slot. A reader never lists a folder. `required: true` fails the install unless something fills the slot, a file or code.

The host hands its folders to `createFlowState({ folders: { scopes, trusted, enables, plugin } })`: `scopes` is `{ path, scope }[]`, lowest first (`@flow-state-dev/app/host`'s `resolveScopes`), and the three answers come from the host's own records, never a request (BP-031). `fillFromFiles` (`engine/folder/fill.ts`) then, per scope:

```mermaid
flowchart LR
  S["scopes · user first, folder last"] --> G{"trusted? · enabled?"}
  G -->|"no"| N["report · not trusted / not enabled"]
  G -->|"yes"| W["one walk of the root and plugins/*"]
  W --> M["match each slot's files pattern"]
  M --> R["that slot's reader · one file"]
  M --> U["no slot · report, grouped"]
  R --> I["merged with code contributions"]
```

- **The gate, once per root, before anything is read.** A folder scope is read only when `trusted(path)` answers yes; with `trusted` omitted none is, and the report lists it (its `settings.json` is the host's to read). A `plugins/<name>/` root, in either scope, is read only when its `treeHash` equals the hash `enables(scopePath)` returns for that name and `plugin(root)` answers `fills: true`; otherwise it is listed "not enabled" with the reason. Omitting `enables` or `plugin` enables nothing. The answer may name the plugins it `needs` (FIX-3337 "One gate rule"): such a plugin passes only once each of them passed, in its own scope or the user scope (a user-scope plugin counts only a user-scope dependency, since the next folder wouldn't have it); otherwise it is listed "not enabled", naming the dependency, how its manifest wrote it and why that one didn't load, applied until nothing more drops. The rest of the start runs.
- **An app's own folder.** A scope whose folder is not a `.flow-state/` is an app's own source folder (it holds `workforce/` beside everything else): it has no plugins, and only the top-level folders a slot's pattern reaches are listed, so the rest of the app is never walked (a pattern that starts with a glob reaches them all). A `.flow-state/` and every plugin in it are listed whole, so a file no slot reads there is always reported (FIX-3172's EM amendment).
- **One walk.** Each root that passes is opened through `openRoot` and listed once by `listFiles` (`engine/folder/tree.ts`), which never follows a link and refuses a folder or link named like an OS dropping (`.DS_Store`, `Thumbs.db`; `ignoredEntry` in `walk.ts`, the one rule every listing shares, `fsdev gen`'s by `ignoredName`); `treeHash` hashes the same listing with no exemptions (OS-dropping files included, since a plugin's code can load a file by any name), and `add` shows and installs exactly that set, so a dropping added after the enable makes the plugin "not enabled" until it is added again. A scope's own layout (`settings.json`, `.env`, `data/`, `trust.json`, `plugins/`) and a plugin's (`package.json`, `kit/`), named in `@flow-state-dev/core/flow-state-dir`, are neither read nor reported.
- **Fills.** Each real file is matched against every slot's pattern and handed to each matching reader once. A neighbour a reader asks for is a path relative to its file's folder, refused when absolute, with a `..`, through a link, or resolving outside the root; the refusal fails the install even if the reader catches it, and a neighbour read is not reported. On a keyed slot two files in one scope giving one key fail the install, naming both; across scopes the later scope (the working root's folder) wins. List fills append in scope order, then root order, then path order. File fills merge after every kit's contributions and before the app's `fill`.
- **Hook fills.** `slot.hooks(points, { files, read })` takes files too (a plugin's `hooks/`): the reader returns blocks by point name, each merges as a fill of that point and carries `origin` (`path`, `scope`, `plugin`). A file's fill for a point the slot doesn't take, or that none of that kit's flows joins (a request point: any flow), is a `deadHookFills` report line (FIX-3166 ER-5); it fails start-up only when its plugin's `required` names the file. The two are refused at different times. A point the slot doesn't take is known at planning, so a required one is refused with the slots' problems, before any install. Whether a flow joins a fill is known only once its kit's flows exist, so after each kit installs, every fill of its hooks slot (from code, or from a file) that none of those flows joined, by each flow's own resolver (`FlowInstance.joinedKitFills`), is collected. After the last install, the ones given in code (the app's `fill`, a kit's `contributes`), which must always run, and the files a plugin requires are refused together in one `FlowStateConfigError`, naming each fill, who gave it and the points the kit's flows declare (FIX-3185 D1). An install that throws first is the error start-up rejects with. A kit must hand each flow the fill objects its install was given, not copies: a fill counts as run only when a flow received that same object, so a kit that copies its fills has them refused at `ready()`.
- **Failures**, all named at once with the rest of start-up's: a link or unreadable entry, a reader that rejects, a path a plugin's `required` names that no slot matches, and a required slot with no fill.
- **The report** (`InstallReport`: `skipped` grouped by folder, `notTrusted`, `notEnabled`, `deadHookFills`) prints to stderr on every start that has something to say, with or without a terminal, and is on `getRuntime().installReport`. A file no slot reads is a report line, not a refusal (FIX-3166 D3).

Workforce reads its folder this way: one slot per convention (`workers`, `teams`, `skills`, `packages`, `resources`, `references`, and `code`, the files `fsdev gen` registers), each a pattern under `workforce/` and a reader of one file (`@flow-state-dev/workforce/loader`'s `workforceFileSlots`). Its install puts the fills back together (`assembleRoster`): a worker's skills, packages and team come from the root its `WORKER.md` was found in, matched by path; on one worker id the later scope wins. `readWorkforceRoster(folders)` runs that read with nothing hired.

## Plugins

A plugin is a folder that fills an app's slots. It is not a kit, and it may carry one. Its code is all in `src/host/plugins/` of `@flow-state-dev/app`, exported from `./host`; `engine` holds no manifest, network or git code.

In this repository, top-level `plugins/` is reserved for first-party FSD app-plugin source. Harness- or third-party-specific tie-ins belong under `integrations/`, including the Claude Code plugin in `integrations/claude-code/flow-state-dev/`. Installed FSD plugins live instead under `.flow-state/plugins/<name>/` in the user or working-root scope.

```
release-notes/
  package.json       { name, version, files?, dependencies?: { "<library>": "<range>" }, peerDependencies: { "@flow-state-dev/core": "<npm range>", "<plugin>": "<range | git+https://…#ref | file:../folder>" }, flowState: { required?: [paths], icon?: <path>, config?: <JSON Schema> } }
  package-lock.json  required with dependencies; npm ci installs from it after the yes
  notes/hello.md     a fill of any slot whose files pattern matches it
  kit/index.ts       optional; pack bundles it, with every file it imports, to kit/bundle.mjs
```

- **`package.json`** (`manifest.ts`) is the only plugin manifest. `name`, `version` and `description` are npm's fields (a scoped name is refused); FSD's own fields sit under `flowState`, whose unknown keys are refused by name, and a `package.json` without `flowState` is not a plugin. Every other npm key is the author's and is not read. `peerDependencies["@flow-state-dev/core"]`, an npm range (`semver`), is checked against `@flow-state-dev/core`'s installed version by `add` (a refusal) and at every start by `checkPlugin`, the walk's `plugin` answer (a "not enabled" line naming the range and the version). `flowState.required` is handed to the walk as the answer's `required`. A folder that still has a `plugin.json` is refused by name, never read as a fallback; `pack` moves it into `package.json` for a source folder.
- **The icon** (`icon.ts`, FIX-3368). `flowState.icon` names an `.svg` or `.png` in the plugin, at most 32 KB. `pack` and a draft's stage refuse one that is missing, too large, of another type or left out by `files`. The settings view and the preview answer it as a `data:` address, only for a plugin the gate passed or a tree being shown, and the page draws it in an `<img>`, never inline, so it runs no script and loads nothing. An icon that can't be shown there is left out, and the page draws its own mark.
- **Plugin dependencies** (`dependencies.ts`, FIX-3337 D2). A peer dependency that isn't a host package (`@flow-state-dev/*`) is a plugin the plugin needs, matched by package name (a scoped one is refused): a version range is an npm package, a `git+https:` / `git+ssh:` address is cloned at its `#ref` (a name only, refused otherwise, reaching git as `--branch <ref>` before `--`), and a `file:` folder is never fetched: it names a plugin that must already be installed and on. `checkPlugin` names each as the gate's `needs`. `add` resolves the whole missing set before it shows anything (`resolveDependencies`, pure over the fetchers `add.ts` builds): an installed copy, in a scope the dependent's start reads, that every range accepts is reused (turned on if off); otherwise the highest version every dependent accepts is chosen, the installed plugins that need it included, shown as a replacement where it replaces a copy in the add's scope. Ranges that share no version (naming each plugin and range), a loop, a dependency written two ways, an installed copy in another scope no range accepts, and more than `MAX_DEPENDENCIES` plugins are refused before any tarball is fetched; the fetched bytes are capped by `MAX_DEPENDENCY_BYTES`. The registry is `registry.npmjs.org` unless `add`'s caller names another (`registry`, never an `.npmrc`; no npm config or credential is read or sent): its packument and a tarball on its own host with a matching `sha512` integrity, both through `fetchValidated` (`@flow-state-dev/workspace/internal`, the public-URL guard tools' fetch shares), the tarball's `package/` unwrapped. A Git dependency's host must be public, on the literal and each address it resolves to (`admittedDependencyRemote`), and it is cloned with no host credentials (`clone`'s `hostCredentials: false`: no credential helpers, no `HOST_REMOTE_PASS`). Each fetched tree is inspected as `add` inspects any.
- **`pack`** (`pack.ts`) always rebuilds `kit/bundle.mjs` through `bundleEntry` (platform `node`, `HOST_LIBRARIES` and the plugin dependencies left as imports, never bundled, so the host supplies the one instance; to load the kit, pack resolves each from the author's folder), then imports it once to write `flowState.config` from the kit's `configSchema` as JSON Schema, each `trustedOnly` field carrying `"x-fsd-trustedOnly": true`, and archives the folder (listed by `listFiles`, without `.git` and `node_modules`, and kept to what `package.json` → `files` names when it names anything, `package.json` always; a `flowState.required` file or the kit's `kit/bundle.mjs` that `files` leaves out is refused. `files` is a subset of npm's field: a file, a folder or a glob; a negated `!` entry is refused, and README or LICENSE ship only when named) as `<name>-<version>.fsd-plugin`. **`share`** packs and names the folder's `origin` remote too, any credential removed.
- **`add`** (`add.ts`) judges the source's shape before anything runs: an archive file, or a git remote that `checkRemoteShape` admits as `https` or `ssh` only. Into the folder scope it needs the folder trusted (`resolveTrust`), checked before the fetch. It fetches into a temp folder (archive entries regular files and folders only, no `..`, 20 MB and 2,000 files; a shallow clone under `remoteCallConfig`, its `.git` removed), inspects the tree, resolves its plugin dependencies, shows its files and `treeHash`, with every tree it pulls in (each with its hash, source, the hash it replaces and who needs it) and each folder dependency it waits on, to one `allow`, and on yes copies exactly the listed files of each tree to `<scope>/plugins/<name>/` and records every hash in one write (`enablePlugins`), each dependency's enable carrying `pulledInBy`; a failure puts every copy it replaced back, so the set is installed whole or not at all. It never builds or imports a plugin's code; a `kit/` without its bundle is refused. The Plugins page's preview resolves the same set into its slot and answers it; Apply names every hash shown. `removalOffer` names the plugins that stop loading with a plugin and offers, with its remove, the ones `add` pulled in only for it that nothing else installed needs (never one added on its own, never a folder dependency).
- **The commands.** Every app built on `createAppCli` has `add <source> [folder] [--scope folder|user]`, `pack <plugin-dir> [--out dir]`, `share <plugin-dir> [--out dir]` and `link <plugin-dir> [folder] [--scope folder|user]` (`cli/plugin-commands.ts`), mounted as `AppCommand`s through the same `commands` mount an app's own use, so an app's own command by one of those names is refused. `add` resolves its folder as `init` and `start` do; `pack` and `share` resolve `<plugin-dir>` and `--out` against the io's folder. Each calls `addPlugin`, `packPlugin` or `sharePlugin` and prints their refusals as they are (exit 1). `share` prints the archive and the folder's git remote as `add` commands, each single-quoted, and the remote only when `add` admits it (`admittedRemote` in `add.ts`: `checkRemoteShape`, then `https` or `ssh`, never a local repository; else why, with control characters escaped). `add` prints the tree and its hash and enables it only on a yes at `io.prompt`; with no terminal it adds nothing (exit 1). A source starting with `-` is read as an option (exit 2) unless it follows `--`, where `add`'s shape check refuses it.
- **Libraries** (`libraries.ts`, FIX-3337 D3). A plugin's `dependencies` are npm libraries its kit imports, installed for it alone. `readLibraries` reads them from its `package-lock.json` (required, `pack` and `add` refuse a plugin without one, and an `.npmrc` or an `npm-shrinkwrap.json` by name; a `link: true` entry is refused; dev and peer entries are skipped); each entry's `resolved` must be that library's own address on the registry (another library's there is refused, and a Git address). An alias is listed by the name of the library it installs. The card lists each library, marked when its lockfile entry has `hasInstallScript`. After the yes, `installLibraries` copies the shown tree to a temp folder, checks it still hashes to the card's hash, and runs the host's `npm ci --omit=dev --omit=peer --ignore-scripts` there (refused by name when no `npm` is on `PATH`, checked before the card), with the one registry on the command line, empty user and global npm config, `--no-bin-links` unless scripts are allowed, a temp `HOME` and npm cache, and an environment with no tokens. npm reads more than that lockfile (a dependency named by address), so what it records as laid down (`node_modules/.package-lock.json`) is then held to the card: a library the card didn't list, or one from any other address, and nothing is added. Only then, when scripts are allowed, the same `npm ci` runs once more with scripts on, from the cache the first one filled: npm runs the scripts of the libraries it recorded, never one hidden in a library's own archive, and leaves out an optional library whose script fails. The installed tree, `node_modules` included, is what is copied to `plugins/<name>/` and the hash its enable names, so the gate drops it if a library changes; the card's hash is the fetched tree's. The gate reads an installed plugin up to `PLUGIN_INSTALLED_MAX_BYTES` and keeps no `node_modules` contents in memory. Export archives the shown tree, without `node_modules`; Turn on reinstalls it.
- **Install scripts and safe mode.** Safe mode (user `settings.json` → `plugins.safeMode`, on unless `false`; a folder's settings never turn it off) keeps every install script off unless the person allows them for that plugin on its card (the CLI asks before the yes; the Plugins page has a switch per plugin, sent as Apply's `scripts`). The switch is stored on the enable as `scripts`, the shown tree hash it was given for, so a new version asks again. With safe mode off, every script runs.
- **Developer mode** (`link.ts`). `link` enables a plugin's source folder where it is, by the hash of the folder past `DEVELOPER_SKIP` (`.git`, `node_modules`: the author's own install and repository), on one yes; the enable records the folder's real path as `developer`. FSD runs nothing there; its kit is the bundle the author built (`pack`). A folder this user doesn't own, a link, and a plugin by the same name already in `plugins/` are refused. The gate reads the folder past `DEVELOPER_SKIP` at each start and drops it on any edit until it is linked again. The Plugins page marks it *developer* and offers only Turn off, which unlinks it. A developer plugin can satisfy another's folder dependency.
- **`pack` checks the kit against `package.json`, both ways.** The kit's name must be the package's; every plugin kit in its `requires` that is installed beside it must be a `peerDependencies` entry, and every plugin dependency the kit's bundle imports must be in `requires` (`KitFactory.requires`, core). A host package other than core in `peerDependencies` is checked against the version this host has installed, at `add` and each start.
- **Loading a plugin's kit.** `pluginKits(folders)` imports `kit/bundle.mjs` only for the plugins `passedPlugins` (`engine/folder/fill.ts`) lists: the walk's own gate, so code runs only from a tree whose hash is the one enabled, in a scope the walk reads. The app lists each factory in `createFlowState({ kits })`. `importKit` (which `pack` uses too) first registers `host-library-hooks.ts` with `module.register`, once per process, and marks the bundle's URL with the plugin's name; each file the bundle imports by path carries the mark on. `pluginKits` imports each passed plugin from one URL, which carries (`PLUGIN_NEEDS_MARK`) the URL of each dependency's kit among the passed plugins; from a module so marked, a bare import of a dependency's package name resolves to that URL, so every plugin that needs a kit shares the module the host loaded for it, and only for a dependency the gate passed. From a marked module, a bare import of `HOST_LIBRARIES` resolves from `@flow-state-dev/app`'s own location, or, for a package only the app depends on, from the app that named itself with `hostLibrariesFrom(import.meta.url)` (Workstation does, so a plugin can import `@flow-state-dev/workforce`), so the kit runs on the host's zod and `@flow-state-dev/*` with no `node_modules` above the plugin; a node builtin resolves as itself; a bare import of one of the plugin's own libraries (`PLUGIN_LIBRARIES_MARK`) resolves from its own `node_modules` and must land there; any other bare import is refused, naming it and the plugin. `pack` leaves its libraries as imports. A plugin whose `package.json` → `flowState.config` is not its kit's `configSchema` as `pack` writes it (`kitConfigJson`) fails the start: the Settings page draws that `config` without loading the plugin's code.

## The walk primitives

`classify`, `openStructuralDirectory`, `openRoot`, `ignoredEntry` / `ignoredName` and the refusal wordings (`engine/folder/walk.ts`) are what every listing asks of a path before it walks it: a symlink is never followed, absence is silent, an unreadable entry is reported, and an OS-dropping name is skipped only when it is the file it names. `listFiles` and `fsdev gen`'s walk import them from `@flow-state-dev/engine/folder`.

## The kits that ship

| Kit | From | Slots | Contributes | Serves |
|---|---|---|---|---|
| `workforce` | `@flow-state-dev/workforce/kit` | `workerFlows` (keyed: `workerFlow(…)` entries, built on the installation), `uses` (list: mixins for the agent and coordinator flows it builds), `hooks` (`requestStarted`, `requestFinished`, `taskSettled`, on every worker flow, after Workforce's own fills), and one slot per file convention, filled from `workforce/` in every folder in scope (`workers`, `teams`, `skills`, `packages`, `resources`, `references`, `code`) | nothing | one copy per worker flow, the roster flow, GitHub's service flow when configured |
| `harnesses` | `@flow-state-dev/harness-manager/kit` (the only entry of that package that imports workforce) | `harnesses` (keyed: `Harness` values) | `coder`, the one coding worker flow, to `workerFlows`; the readiness mixin to `uses` | the `harnesses` flow, its `readiness` view |

Harnesses are plain values (`Harness`, from `@flow-state-dev/core/harness`), filled by the app: `claudeCodeHarness()` (with `plan: true` for its plan-mode value), `codexHarness()`, `cursorHarness()`. None is a kit. What a run records into is declared on its block, so the coder flow that runs it serves those collections. The workforce kit adds three mixins of its own to the flows it builds, over its installation: consulting another conversation, the routine tools, and hiring and firing on the user's roster (`hireWorkers`: `hire` and `fire`, the roster flow's own blocks, only on a turn the user's own message started; a fire waits for the user's approval), each reaching only a worker whose file picks it or names its tools. The kit's `hire` config (`models`) is checked by the roster's own hire and edit, so the Hire form and a conversation refuse the same models. `createWorkerInstallation` and `hireWorkforce` are what its install runs.

## Not here yet

- `init` (starter files for a kit's folder through `fsdev ui add`'s registry copy-in) is decided but not built: no kit has starter files until FIX-2627.
