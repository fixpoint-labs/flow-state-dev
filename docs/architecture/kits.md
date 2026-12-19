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

**At construction (synchronous).** `planKits` orders the kits so each installs after every kit it requires; ties keep the app's listed order. It then walks that order backwards, so dependents contribute first: for each kit it merges the kit's own slots (contributions in install order, then the app's `fill`, last), and only then calls the kit's `contributes({ config, slots })`. A kit's `contributes` and its `install` therefore see their own slots fully filled. Each slot entry is stored as its schema parsed it, so defaults and coercions apply.

All of these throw one `FlowStateConfigError` naming every problem, as a duplicate flow id does: a kit listed twice, a requirement that is not installed, kits that require each other, a fill of an undeclared slot, a fill by a kit that does not require the slot's owner (directly or through another kit), a keyed key given twice (naming both contributors), and an entry its slot's schema refuses.

**At start-up** (`#buildRuntime`, shared by `ready()`, `getRouter()` and `getRuntime()`). When the app passed `folders`, `installKits` first runs the shared walk (below) and merges the slots again with the files' fills, so a kit's `contributes` and `install` see them; then it checks every `required` slot, before any install runs. Any refusal rejects start-up with every problem named; the stores never open. Then each install runs in order and its flows are registered. `meta.flowKeys` lists a kit's flows only after start-up.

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

- **The gate, once per root, before anything is read.** A folder scope is read only when `trusted(path)` answers yes; with `trusted` omitted none is, and the report lists it (its `settings.json` is the host's to read). A `plugins/<name>/` root, in either scope, is read only when its hash (`readPluginTree`, `engine/folder/tree.ts`: its `treeHash`, or with `workingRoot` the hash below) equals the hash `enables(scopePath)` returns for that name and `plugin(root)` answers `fills: true`; otherwise it is listed "not enabled" with the reason. Omitting `enables` or `plugin` enables nothing.
- **An app's own folder.** A scope whose folder is not a `.flow-state/` is an app's own source folder (it holds `workforce/` beside everything else): it has no plugins, and only the top-level folders a slot's pattern reaches are listed, so the rest of the app is never walked (a pattern that starts with a glob reaches them all). A `.flow-state/` and every plugin in it are listed whole, so a file no slot reads there is always reported (FIX-3172's EM amendment).
- **One walk.** Each root that passes is opened through `openRoot` and listed once by `listFiles` (`engine/folder/tree.ts`), which never follows a link and refuses a folder or link named like an OS dropping (`.DS_Store`, `Thumbs.db`; `ignoredEntry` in `walk.ts`, the one rule every listing shares, `fsdev gen`'s by `ignoredName`); `treeHash` hashes the same listing with no exemptions (OS-dropping files included, since a plugin's code can load a file by any name), and `add` shows and installs exactly that set, so a dropping added after the enable makes the plugin "not enabled" until it is added again. A scope's own layout (`settings.json`, `.env`, `data/`, `trust.json`, `plugins/`) and a plugin's (`plugin.json`, `kit/`), named in `@flow-state-dev/core/flow-state-dir`, are neither read nor reported.
- **Fills.** Each real file is matched against every slot's pattern and handed to each matching reader once. A neighbour a reader asks for is a path relative to its file's folder, refused when absolute, with a `..`, through a link, or resolving outside the root; the refusal fails the install even if the reader catches it, and a neighbour read is not reported. On a keyed slot two files in one scope giving one key fail the install, naming both; across scopes the later scope (the working root's folder) wins. List fills append in scope order, then root order, then path order. File fills merge after every kit's contributions and before the app's `fill`.
- **Hook fills.** `slot.hooks(points, { files, read })` takes files too (a plugin's `hooks/`): the reader returns blocks by point name, each merges as a fill of that point and carries `origin` (`path`, `scope`, `plugin`). A file's fill for a point the slot doesn't take, or that none of that kit's flows joins (a request point: any flow), is a `deadHookFills` report line (FIX-3166 ER-5); it fails start-up only when its plugin's `required` names the file. The two are refused at different times. A point the slot doesn't take is known at planning, so a required one is refused with the slots' problems, before any install. Whether a flow joins a fill is known only once its kit's flows exist, so after each kit installs, every fill of its hooks slot (from code, or from a file) that none of those flows joined, by each flow's own resolver (`FlowInstance.joinedKitFills`), is collected. After the last install, the ones given in code (the app's `fill`, a kit's `contributes`), which must always run, and the files a plugin requires are refused together in one `FlowStateConfigError`, naming each fill, who gave it and the points the kit's flows declare (FIX-3185 D1). An install that throws first is the error start-up rejects with. A kit must hand each flow the fill objects its install was given, not copies: a fill counts as run only when a flow received that same object, so a kit that copies its fills has them refused at `ready()`.
- **Failures**, all named at once with the rest of start-up's: a link or unreadable entry, a reader that rejects, a path a plugin's `required` names that no slot matches, and a required slot with no fill.
- **The report** (`InstallReport`: `skipped` grouped by folder, `notTrusted`, `notEnabled`, `deadHookFills`) prints to stderr on every start that has something to say, with or without a terminal, and is on `getRuntime().installReport`. A file no slot reads is a report line, not a refusal (FIX-3166 D3).

Workforce reads its folder this way: one slot per convention (`workers`, `teams`, `skills`, `packages`, `resources`, `references`, and `code`, the files `fsdev gen` registers), each a pattern under `workforce/` and a reader of one file (`@flow-state-dev/workforce/loader`'s `workforceFileSlots`). Its install puts the fills back together (`assembleRoster`): a worker's skills, packages and team come from the root its `WORKER.md` was found in, matched by path; on one worker id the later scope wins. One exception: a plugin that hires no worker lends to every worker in the app the org skills its `workingRoot` reads (library skills): the walk hands each such file with `SlotFile.workingRoot`, its path from the working root, and the skills reader keeps it as `fromWorkingRoot`. A plugin's own skill files never lend, so a skills-only plugin enabled before lending existed, whose hash still matches, reaches no new worker; a plugin with `workingRoot` is new by construction and its enable hash covers the lent files. A library skill whose name a worker already gets fails the start, naming both copies (`plugin "<name>"'s org/skills/<skill>` for the library one) and the fix: turn one plugin off when two plugins lend it, remove one copy otherwise; there is no precedence rule. A user-scope plugin never lends: it can't name a `workingRoot`. A `references/` file a plugin reads through its `workingRoot` (a file kept for other tools, such as `AGENTS.md`) with no frontmatter is read under the description "The <name> reference"; any other `references/` or `resources/` file with none fails the start, naming the file. `readWorkforceRoster(folders)` runs that read with nothing hired.

## Plugins

A plugin is a folder that fills an app's slots. It is not a kit, and it may carry one. Its code is all in `src/host/plugins/` of `@flow-state-dev/app`, exported from `./host`; `engine` holds no manifest, network or git code.

```
release-notes/
  plugin.json        { name, version, host: { "flow-state-dev": "<range>" }, required?: [paths], workingRoot?: { <plugin path>: <working-root path> }, config?: <JSON Schema> }
  notes/hello.md     a fill of any slot whose files pattern matches it
  kit/index.ts       optional; pack bundles it, with every file it imports, to kit/bundle.mjs
```

- **`plugin.json`** (`manifest.ts`) is the only plugin manifest; unknown keys are refused by name. `host["flow-state-dev"]` is checked against `@flow-state-dev/core`'s installed version by `add` (a refusal) and at every start by `checkPlugin`, the walk's `plugin` answer (a "not enabled" line naming the range and the version). `required` is handed to the walk as the answer's `required`.
- **`workingRoot`** names files of the folder the plugin is added to (the folder holding its `.flow-state/`), each mapped to a path in the plugin: a folder (`"workforce/org/skills/": ".agents/skills/"`, both ending in `/`) or a file. It is read only by the gate, through `readPluginTree`, the one read `add`, Turn on, export and the put-back's `treeOutcome` share. Each target must pass `workingRootRefusal`, an allow-list: `.agents/skills/`, `.claude/skills/`, a path under either, or `AGENTS.md`; anything else (a settings file, `.env`, `.mcp.json`, hooks, `.flow-state/`, a glob, a `..`) refuses the whole plugin, naming the path, at `add` and as a "not enabled" line at the gate, so nothing off the list is ever listed, read or hashed. A key may not be a path the plugin's own files use, `plugin.json` or `kit/`. Only the named paths are listed; a link anywhere on the way is refused, naming it, and never followed (a start failure, like a link in a plugin); an absent path is no files. Each file is read once into the root's `contents`, under the plugin's mapped path (and handed to a reader with `SlotFile.workingRoot`, its path from the working root), under the same `PLUGIN_MAX_BYTES` cap as the plugin's own files, and the walk fills from those bytes. The enable hash is the sha256 of the plugin folder's digest and the named files' digest (by their sorted paths from the working root); a plugin with no `workingRoot` keeps exactly its `treeHash`. So a changed, added or removed named file turns the plugin off ("its files changed since it was added") until `add` with a yes on a terminal, or the Plugins screen's Turn on, shows the files and enables it again; `add` with no terminal and `init --trust` change nothing. Such a plugin is added to and read in a folder scope only: in the user scope `add` refuses it and the gate lists it "not enabled". `add` shows the working-root files beside the plugin's own (`PluginShown.workingRootFiles`); the plugin folder holds only its own files.
- **The bundled plugins** live in `@flow-state-dev/workforce`'s `plugins/` (shipped with the package; `pack` the folder, then `add` the archive): `agents-skills` (`.agents/skills/` into `workforce/org/skills/`, and `AGENTS.md` as the org reference `agents`) and `claude-skills` (`.claude/skills/` only; `.claude/agents/`, `.claude/commands/`, settings and `.mcp.json` are never named). Neither hires a worker, so their skills are library skills. Neither carries a `kit/`.
- **`pack`** (`pack.ts`) always rebuilds `kit/bundle.mjs` through `bundleEntry` (platform `node`, `HOST_LIBRARIES` left as imports), then imports it once to write `config` from the kit's `configSchema` as JSON Schema, each `trustedOnly` field carrying `"x-fsd-trustedOnly": true`, and archives the folder (listed by `listFiles`, without `.git` and `node_modules`) as `<name>-<version>.fsd-plugin`. **`share`** packs and names the folder's `origin` remote too, any credential removed.
- **`add`** (`add.ts`) judges the source's shape before anything runs: an archive file, or a git remote that `checkRemoteShape` admits as `https` or `ssh` only. Into the folder scope it needs the folder trusted (`resolveTrust`), checked before the fetch. It fetches into a temp folder (archive entries regular files and folders only, no `..`, 20 MB and 2,000 files; a shallow clone under `remoteCallConfig`, its `.git` removed), inspects the tree, shows its files and `treeHash` to `allow`, and on yes copies exactly the listed files to `<scope>/plugins/<name>/` and records the hash with `enablePlugin`. It never builds or imports the plugin's code; a `kit/` without its bundle is refused.
- **The commands.** Every app built on `createAppCli` has `add <source> [folder] [--scope folder|user]`, `pack <plugin-dir> [--out dir]` and `share <plugin-dir> [--out dir]` (`cli/plugin-commands.ts`), mounted as `AppCommand`s through the same `commands` mount an app's own use, so an app's own command by one of those names is refused. `add` resolves its folder as `init` and `start` do; `pack` and `share` resolve `<plugin-dir>` and `--out` against the io's folder. Each calls `addPlugin`, `packPlugin` or `sharePlugin` and prints their refusals as they are (exit 1). `share` prints the archive and the folder's git remote as `add` commands, each single-quoted, and the remote only when `add` admits it (`admittedRemote` in `add.ts`: `checkRemoteShape`, then `https` or `ssh`, never a local repository; else why, with control characters escaped). `add` prints the tree and its hash and enables it only on a yes at `io.prompt`; with no terminal it adds nothing (exit 1). A source starting with `-` is read as an option (exit 2) unless it follows `--`, where `add`'s shape check refuses it.
- **Loading a plugin's kit.** `pluginKits(folders)` imports `kit/bundle.mjs` only for the plugins `passedPlugins` (`engine/folder/fill.ts`) lists: the walk's own gate, so code runs only from a tree whose hash is the one enabled, in a scope the walk reads. The app lists each factory in `createFlowState({ kits })`. `importKit` (which `pack` uses too) first registers `host-library-hooks.ts` with `module.register`, once per process, and marks the bundle's URL with the plugin's name; each file the bundle imports by path carries the mark on. From a marked module, a bare import of `HOST_LIBRARIES` resolves from `@flow-state-dev/app`'s own location, so the kit runs on the host's zod and `@flow-state-dev/*` with no `node_modules` above the plugin; a node builtin resolves as itself; any other bare import is refused, naming it and the plugin. A plugin whose `plugin.json` → `config` is not its kit's `configSchema` as `pack` writes it (`kitConfigJson`) fails the start: the Settings page draws that `config` without loading the plugin's code.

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
