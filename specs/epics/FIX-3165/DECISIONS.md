# FIX-3165 · Decisions

[Spec](SPEC.md) · **Decisions**

The owner's decisions of 2026-12-10 (kit and plugin as two nouns, UI slots as a kit, config per
app, data in `.flow-state/data/<app>/`) are inputs, not cards.

## The tree

```mermaid
flowchart TD
  E["FIX-3165"] --> D1["D1 · six children and a closure · Teammates' move is FIX-3169's"]
  D1 -.->|"rejected"| X1["a seventh child that moves Teammates"]
  E --> D2["D2 · a new package, @flow-state-dev/app · folder names in core"]
  D2 -.->|"rejected"| X2["inside fsdev"]
  E --> D3["D3 · run files in the checkout, under data/"]
  D3 -.->|"rejected"| X3["under the checkout's git dir"]
  E --> D4["D4 · a UI slot is an ordinary kit slot"]
  D4 -.->|"rejected"| X4["a new slot kind and a kit client runtime"]
  E --> D5["D5 · settings are a kit's config"]
  D5 -.->|"rejected"| X5["a separate defineAppSettings"]
```

<a name="d1"></a>
## D1 · Six children and a closure; Teammates' move onto the folder is FIX-3169's

| | |
|---|---|
| **Instead of** | The brief's seventh child, "Teammates onto the app kit and `.flow-state/`", here |
| **Because** | FIX-3169, under FIX-3151, already owns the move. A second owner of one move is a seam with two sides |
| **Locks in** | Teammates swaps onto the kit and deletes its copy in FIX-3169; the closure's leg b checks it |

**What would change my mind:** FIX-3151 dropping or re-scoping FIX-3169.

![D1, the division of the set. Chosen: six children and a closure, with Teammates' move left to FIX-3169. Instead of: a seventh child that moves Teammates here. Decides it: who owns the move. FIX-3169 already does, so a seventh child makes two owners. Price: leg b of the closure waits on another epic's child. Locks in: FIX-3181 moves only layout-neutral pieces. Flips if FIX-3151 drops FIX-3169](figures/d1-division.svg)

It comes down to ownership: a seventh child would give one move two owners.

<a name="d2"></a>
## D2 · A new package, `@flow-state-dev/app`; the folder's names live in core

| | |
|---|---|
| **Instead of** | The kit inside `@flow-state-dev/fsdev`, or inside `@flow-state-dev/ui` |
| **Because** | An installed app would ship fsdev's `testing`, `claude-code` and `cursor`; Shift Manager and Teammates pay that today. `ui` is browser-only |
| **Locks in** | `./kit`, `./host`, `./react`, as `workforce` is laid out. fsdev depends on app, never the reverse, so what moves in from fsdev (`load-env.ts`, `dev-watch.ts`, the host) is extended in its new home. The folder's names are `@flow-state-dev/core/flow-state-dir`, for lower packages |

**What would change my mind:** a second app that needs only the folder; then the folder half splits.

![D2, where the app kit lives. Chosen: a new package, @flow-state-dev/app. Instead of: inside fsdev. Decides it: what an installed app ships. Inside fsdev it would ship the dev tool's testing and coding-agent dependencies. Price: one more package, and the folder's names in a core module because lower packages can't import the kit. Locks in: fsdev depends on app, never the reverse. Flips if a second app needs only the folder](figures/d2-package.svg)

It comes down to what an installed app ships: inside fsdev, it ships the dev tool too.

<a name="d3"></a>
## D3 · harness-manager's run files stay in the checkout, under `.flow-state/data/harness-manager/`

| | |
|---|---|
| **Instead of** | The checkout's git dir, never committed by construction |
| **Because** | Checkouts are `git worktree add` checkouts, so their git dir is outside them. A run writes only inside its `cwd`, and a denied write still ends as success (`ask.ts`): the question is lost. Checked on a scratch worktree: with `data/.gitignore` = `*`, `git add -A` stages nothing under `data/` |
| **Locks in** | `ask/` and `replies/` under `<checkout>/.flow-state/data/harness-manager/`. `dataDir` is the one writer of `data/.gitignore` ([ER-2](#who-owns-what)). `IgnoredDirectory` (`workspace/src/worktree.ts`) reads the last commit's `.gitignore`, so it would refuse every repository; FIX-3177 extends it to accept a host-written rule. `ASK_MARKER_IGNORE_RULE` goes. A run that deletes the `.gitignore` can stage its files |

**What would change my mind:** every harness able to write outside its `cwd` without extra configuration.

![D3, where a coding run's question and reply files live. Chosen: in the checkout under .flow-state/data/harness-manager, ignored by their own .gitignore. Instead of: the checkout's git dir. Decides it: whether the run can write there. A worktree's git dir is outside the checkout, so the write is denied and the question is lost while the run reports success. Price: a run that deletes the .gitignore can stage its files. Locks in: no .gitignore line in target repositories. Flips if every harness can write outside its cwd](figures/d3-run-files.svg)

It comes down to the write: a worktree's git dir is outside the checkout, so the question is lost.

<a name="d4"></a>
## D4 · A UI slot is an ordinary kit slot; its fills reach the page through a view

| | |
|---|---|
| **Instead of** | A new slot kind in core (`slot.ui`) and a kit client runtime |
| **Because** | `slot.keyed` gives a typed place and a merge policy; a fill adds a value and a build. [FIX-2626 D1](../../issues/FIX-2626/DECISIONS.md) and [FIX-2618](../FIX-2618/DECISIONS.md) ER-5 rejected a kit client runtime; a client's bytes come through a view (FIX-2618 ER-1, ER-2) |
| **Locks in** | No `client` field, no `slot.ui`. `bundleEntry` (from #6285's `buildKitScreens`) builds each fill; a view lists them; `UiSlot` imports each, supplying `HOST_LIBRARIES` as #6285 does. Item renderers are a UI slot resolving to the `RendererRegistry` `FlowProvider` takes. A failing fill draws its error in place |

**What would change my mind:** a fill that must run before the page's providers mount.

![D4, how a UI slot is declared and reaches the page. Chosen: an ordinary keyed kit slot with a UI value schema, with fills listed through a view. Instead of: a new slot kind and a kit client runtime. Decides it: the approved rule that a kit has no client runtime and every byte reaches a client through a view. Price: the page loads fills one view read late. Locks in: no client field on defineKit. Flips if a fill must run before the page's providers mount](figures/d4-ui-slot.svg)

It comes down to the approved rule: a kit has no client runtime, so the page's half is a package export.

<a name="d5"></a>
## D5 · An app's settings are its kit's `config`; Teammates declares a kit to carry them

| | |
|---|---|
| **Instead of** | `defineAppSettings(app, schema)`, a declarer beside a kit's zod `config` and `plugin.json` → `config` |
| **Because** | `defineKit` already takes a zod `config` (`core/src/kit/define-kit.ts:234`), and FIX-3166 generates `plugin.json` → `config` from it. A separate declarer is a third way. VS Code uses one mechanism for core and extensions |
| **Locks in** | `kitSettings(kit)` on `settings.json` → `<kit name>`, merged user then folder ([contract](#the-contract-fix-3169-and-fix-3166-build-against)). The kit factory gains a read-only `configSchema` (FIX-3176). The read needs the schema, not an installed kit, so settings can still choose which kits install. Teammates has no kit (#6282's `host.mts` configures `workforce`); the smallest honest shape is a `teammates` kit whose `config` is its settings and whose slots are FIX-3179's, which D4 needs a kit for anyway. Its `install` returns no flows until then |

**What would change my mind:** an app with settings and no kit or slot of any kind; then a kit
only to carry `config` is ceremony, and a bare schema read beats it.

![D5, how an app declares its settings. Chosen: its kit's zod config, read by kitSettings. Instead of: a separate defineAppSettings declarer. Decides it: how many ways there are to declare config. A separate declarer is a third beside a kit's config and plugin.json config, which FIX-3166 generates from the kit's config. Price: Teammates declares a kit whose install is empty until its slots arrive. Locks in: settings at settings.json under the kit's name, and a configSchema on the kit factory. Flips if an app has settings and no slot of any kind](figures/d5-settings.svg)

It comes down to the count: a separate declarer makes a third way to declare config.

## Who owns what

![Who owns what: ten rules across FIX-3176 to FIX-3182; each rule has exactly one owner, and the other cells say who uses it](figures/ownership.svg)

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | `.flow-state` is spelled only in `@flow-state-dev/core/flow-state-dir`, `resolveScopes` and `dataDir` | FIX-3176 · 3177, 3178, 3181 use | FIX-3177's repository check |
| ER-2 | Only `data/` and `.env` stay out of git: `dataDir` writes `data/.gitignore` = `*`, `init` a folder `.gitignore` of `.env` | FIX-3176 · 3177, 3181 use | Closure legs a, c |
| ER-3 | Keys never go in `settings.json`; one loader reads every `.env`, in the contract's precedence | FIX-3176 · 3180, 3181 use | A repository check for a second parser |
| ER-4 | `.fsdev/` is refused by name and nothing writes it (BP-034) | FIX-3177 · FIX-3169 applies it | The closure's controls |
| ER-5 | One app host and one restart parent (`dev-watch`'s), restarting on a file change and on exit 75 (FIX-3151 D7) | FIX-3181 · 3179 uses | The closure |
| ER-6 | A UI slot is a keyed kit slot ([D4](#d4)); one bundler, leaving out `HOST_LIBRARIES` | FIX-3178 · 3179 uses | FIX-3179's, FIX-3166's spec reviews |
| ER-7 | A coined name enters the glossary in its PR; settings scopes are not state scopes | FIX-3176 · 3178 uses | PR checks |
| ER-8 | Settings are declared one way, a kit's `config`, through `kitSettings` ([D5](#d5)) | FIX-3176 · 3180, 3181 use | Closure legs a, b |
| ER-9 | `data/<app>/` is a root only: per-principal paths under it come from `scopeFolder` (`workspace/src/segments.ts`) or `checkoutPathFor` (`harness-manager/src/workspace.ts`), tenant, org and user kept | FIX-3177 | Closure leg d |
| ER-10 | A plugin's page reads only `plugin.json` → `config`, never its code; fields from `analyzeResumeSchema`; values under `plugins.<name>` | FIX-3180 | The closure |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| Scopes, plugin settings, UI slot, bundler | This epic and FIX-3166 (FIX-3171, FIX-3173) | **Confirmed by both, 2026-12-10.** FIX-3166 expands each scope's `plugins/` through `kit-folder`'s `openRoot`; `data/` is ours. `plugin.json` → `config` is generated from the carried kit's zod `config`, whose values `kitSettings(kit, { key: "plugins.<name>" })` reads. Plugin `ui/` fills use FIX-3166's `files`. The install report is FIX-3166's. FIX-3173 calls `bundleEntry` with `node` |
| Teammates on `.flow-state/` | This epic and FIX-3169 (FIX-3151) | FIX-3169 declares the `teammates` kit ([D5](#d5)), swaps onto the kit's APIs and CLI, deletes its copy, and refuses its old layout by name. FIX-3176 and FIX-3181 block it; it blocks the closure |
| Goals and labs | FIX-3177 and FIX-3170 (FIX-3151) | Both edit them: FIX-3177 their `.fsdev` spellings, FIX-3170 this repository's `.flow-state/` and the goals move. The second to merge rebases; FIX-3177 moves no goal |
| Settings screen, restart | FIX-3180, 3181 and FIX-3154 | FIX-3154's screen mounts FIX-3180's page; its restart exits 75 to the kit's parent |
| Glossary | ER-7 and FIX-3166 | FIX-3166 owns *Kit* and *Plugin*; this set adds *App kit*, *UI slot*, *working root*, the scopes |

## The contract FIX-3169 and FIX-3166 build against

Every export names its subpath; a child's spec may refine a type, not a name or a subpath.
`./host` holds the runtime readers of the folder; `./kit` holds the build-time and declaration
exports, which a plugin build imports and a running host doesn't. `./react` is unchanged.

From `@flow-state-dev/app/host`, built by FIX-3176: `resolveScopes`, `dataDir`, `kitSettings`,
`readKeys`, `writeKey`, and the trust-record API once [Open](#open) resolves.

```ts
type SettingsScope = "user" | "folder";

/** User `~/.flow-state/` first, then `<workingRoot>/.flow-state/`: the folder wins. */
function resolveScopes(workingRoot: string): { path: string; scope: SettingsScope }[];
/** `<workingRoot>/.flow-state/data/<app>/`, a root only (ER-9); creating `data/` writes its `.gitignore`. */
function dataDir(workingRoot: string, app: string): string;

/** A kit's settings: its `config` schema, at `settings.json` → `key` (default `kit.kitName`). */
function kitSettings<C extends z.ZodTypeAny>(
  kit: { readonly kitName: string; readonly configSchema: C },
  options?: { key?: string },
): KitSettings<C>;
interface KitSettings<C extends z.ZodTypeAny> {
  /** The user file's value, then the folder's over it, validated. */
  read(workingRoot: string): Promise<z.output<C>>;
  /** One scope's own value, unmerged, for a screen that edits it. */
  readScope(workingRoot: string, scope: SettingsScope): Promise<z.input<C> | undefined>;
  /** Validate, then replace that key in that scope's file atomically; other keys kept. */
  write(workingRoot: string, scope: SettingsScope, value: z.input<C>): Promise<void>;
}

/** Keys, from the one `.env` loader. Highest first: the process environment, fsdev's `--env-file`
 *  paths, `<workingRoot>/.flow-state/.env`, `~/.flow-state/.env`, then (under fsdev only) the
 *  `.env.local` walk-up. A higher source wins; a set variable is never overwritten. */
function readKeys(workingRoot: string): Promise<Readonly<Record<string, string>>>;
/** Set or remove (`null`) one key in that scope's `.env`, mode 0600. */
function writeKey(workingRoot: string, scope: SettingsScope, name: string, value: string | null): Promise<void>;
```

From `@flow-state-dev/app/kit`, built by FIX-3178, for FIX-3173: `HOST_LIBRARIES`, `bundleEntry`.

```ts
/** React, React DOM, zod, `@flow-state-dev/*`: supplied by the host, never bundled. */
const HOST_LIBRARIES: readonly string[];
/** esbuild one entry, `HOST_LIBRARIES` external. Never throws for the entry's own code. */
function bundleEntry(options: { entry: string; platform: "browser" | "node"; outDir: string }):
  Promise<{ ok: true; files: readonly string[]; hash: string } | { ok: false; error: string }>;
```

An app's own environment overrides (`TEAMMATES_*`) stay the app's, over `read`. A file that
doesn't validate throws naming its path and every problem.

<a name="decided-in-review"></a>
## Decided in review, recorded so no child reopens them

- **Teammates keeps its own Settings screen; the restart parent is extracted, not redesigned;
  settings are async** (coordinator, Dec 10).
- **Round 1, on f0556897:** [analysis](https://github.com/fixpoint-labs/flow-state-dev/pull/6320#issuecomment-7596279032) (right approach, with changes) and [`reuse-review`](https://github.com/fixpoint-labs/flow-state-dev/pull/6320#issuecomment-7596266789). Folded D5,
  one `.env` loader, one restart parent, the plugin page on `analyzeResumeSchema`, the extended
  `IgnoredDirectory`, Shift Manager as a caller, `doctor` on `harnessReadiness`, ER-9 (project
  security review) and leg b's deletion check (owner's review of #6318). Corrected: one app host,
  not two. Recorded: no local, gitignored settings scope; adding one widens `SettingsScope`, so a
  team asking for personal per-repo values reopens it.
- **The FIX-3169 relation, resolved:** on 2026-12-10 the EM removed the epic-level "FIX-3165 blocks
  FIX-3169" relation, which made the closure unreachable. FIX-3176 and FIX-3181 block FIX-3169; it
  blocks FIX-3182.
- **The `.fsdev` list:** 22 non-test files under `packages/` on d3c23f73; 131 in all. FIX-3177's.

<a name="open"></a>
## Open

### Need your sign-off: when does a folder's `.flow-state/` get to change what an app does?

- **Plain terms.** Opening a folder reads its committed `.flow-state/`: settings, and through
  FIX-3166, plugins with code. A cloned repository could set a model, a command or a plugin the
  person never chose.
- **The trade-off.** Trust every folder: no friction, and any clone steers the app. Ask on every
  open: safe, and nags. Trust once: one question per folder.
- **My recommendation (the working assumption until you answer):** a folder is trusted once, on
  first open; until then it loads settings only, never plugin code. The record lives in
  `~/.flow-state/` (FIX-3176 owns its API), FIX-3166's walk enforces it, and a server install
  trusts its own folder at `init`. No enforcement is built until you answer.
- **What would change my mind:** it already half-has. Teammates' `setup` and `checks` settings
  are commands, so "settings only" still runs what a clone chose; those settings should wait for
  trust too.
- **What being wrong costs:** too loose, a cloned repository runs a plugin on someone's machine;
  too strict, every new folder opens to a question before it is useful.

![Open: folder trust. Options: trust every folder, ask on every open, or trust once on first open. Recommended: trust once on first open; until trusted, a folder loads settings only, never plugin code. The record lives in the user folder, FIX-3166's walk enforces it, and a server trusts its own folder at init. Caveat: Teammates' setup and checks settings are commands, so those wait for trust too](figures/open-folder-trust.svg)
