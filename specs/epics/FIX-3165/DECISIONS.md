# FIX-3165 · Decisions

[Spec](SPEC.md) · **Decisions**

The calls that sit above any single child: what was chosen, what lost, and what each locks in for
the six children and the closure. The product owner's decisions of 2026-12-10 (kit and plugin as two
nouns, UI slots as a kit, config namespaced per app, data in `.flow-state/data/<app>/`) are inputs,
not cards. D1 to D4 are the epic's engineering calls inside them.

## The tree

```mermaid
flowchart TD
  E["FIX-3165"] --> D1["D1 · six children and a closure · Teammates' move is FIX-3169's"]
  D1 -.->|"rejected"| X1["a seventh child that moves Teammates"]
  E --> D2["D2 · a new package, @flow-state-dev/app · folder names in core"]
  D2 -.->|"rejected"| X2["inside fsdev"]
  E --> D3["D3 · run files stay in the checkout, ignored by their own .gitignore"]
  D3 -.->|"rejected"| X3["under the checkout's git dir"]
  E --> D4["D4 · a UI slot is an ordinary kit slot · fills reach the page through a view"]
  D4 -.->|"rejected"| X4["a new slot kind and a kit client runtime"]
```

<a name="d1"></a>
## D1 · Six children and a closure; Teammates' move onto the folder is FIX-3169's

| | |
|---|---|
| **Instead of** | The brief's seventh child, "Teammates onto the app kit and `.flow-state/`", here |
| **Because** | FIX-3169, under FIX-3151, already owns the move (`teammates.json` to a `teammates` key, `.env.local` to `.flow-state/.env`) and is blocked by this epic. A second owner of one move is a seam with two sides. The children here deliver the API it swaps onto (FIX-3176, FIX-3181) and the closure checks it landed (leg b) |
| **Locks in** | FIX-3181 moves only Teammates' layout-neutral pieces (host, supervise, open); Teammates' `init`, settings and `doctor` swap onto the kit in FIX-3169. Leg b of the closure waits for FIX-3169. Collapse triggers: FIX-3179 into FIX-3178, FIX-3180 into FIX-3176, if either finds no decision of its own |

**What would change my mind:** FIX-3151 dropping FIX-3169 or re-scoping it; then the move comes
back here as a child.

![D1, the division of the set. Chosen: six children and a closure, with Teammates' move left to FIX-3169. Instead of: a seventh child that moves Teammates here. Decides it: who owns the move. FIX-3169 already does, so a seventh child makes two owners. Price: leg b of the closure waits on another epic's child. Locks in: FIX-3181 moves only layout-neutral pieces. Flips if FIX-3151 drops FIX-3169](figures/d1-division.svg)

It comes down to ownership: a seventh child would give one move two owners.

<a name="d2"></a>
## D2 · A new package, `@flow-state-dev/app`; the folder's names live in core

| | |
|---|---|
| **Instead of** | The kit inside `@flow-state-dev/fsdev`, beside the app hook it absorbs · or inside `@flow-state-dev/ui` |
| **Because** | fsdev is the dev terminal: its dependencies include `@flow-state-dev/testing`, `claude-code` and `cursor`, and an installed app would ship them. `ui` is browser-only, and the kit's half is Node (scopes, `.env`, esbuild, a supervisor). The owner asked for a base kit independent of Workforce, so not `workforce`. A package like `workforce` (`./kit` for the kit, a server entry, a browser entry) fits the shape we already have |
| **Locks in** | `@flow-state-dev/app`: `appKit` from `./kit`; scopes, settings, keys, host, CLI and `HOST_LIBRARIES` from `./host`; `UiSlot` and the plugin settings page from `./react`. fsdev depends on it, never the reverse. The packages below it that write under the folder today (engine, workspace, tools, orchestration, harness-manager) can't import it, so the folder's names (`FLOW_STATE_DIR`, the data path for an owner) are one module in core, `@flow-state-dev/core/flow-state-dir`, which the kit's `dataDir` also uses |

**What would change my mind:** a second app that needs only the folder and not the host; then the
folder half splits into its own package.

![D2, where the app kit lives. Chosen: a new package, @flow-state-dev/app. Instead of: inside fsdev. Decides it: what an installed app ships. Inside fsdev it would ship the dev tool's testing and coding-agent dependencies. Price: one more package, and the folder's names in a core module because lower packages can't import the kit. Locks in: fsdev depends on app, never the reverse. Flips if a second app needs only the folder](figures/d2-package.svg)

It comes down to what an installed app ships: inside fsdev, it ships the dev tool too.

<a name="d3"></a>
## D3 · harness-manager's run files stay in the checkout, under `.flow-state/data/harness-manager/`, ignored by a `.gitignore` of their own

| | |
|---|---|
| **Instead of** | The checkout's git dir (`git rev-parse --git-dir`), never committed by construction |
| **Because** | Read against the code: checkouts are cut with `git worktree add` (`harness-manager/src/workspace.ts:442`, `guards.ts:58`), so a checkout's git dir is `<source>/.git/worktrees/<name>`, outside the checkout. The run may write only inside its `cwd`, and "a denied write still ends the run as success" (`ask.ts:19-20`): the question would be lost silently. The read refuses it too: `realFolderInCheckout` (`run-files.ts`) accepts only a folder whose real path is inside the checkout. In the checkout, the host writes `.flow-state/data/.gitignore` holding `*` before the run starts. Git honours an untracked `.gitignore`, and `*` ignores the file itself, so nothing under `data/` is staged in any repository, with or without a committed `.flow-state/`. Checked on a scratch worktree: `--absolute-git-dir` is `<source>/.git/worktrees/wt`, and after `git add -A` with a file under `.flow-state/data/harness-manager/ask/`, `git status --porcelain --untracked-files=all` is empty |
| **Locks in** | `ask/` and `replies/` under `<checkout>/.flow-state/data/harness-manager/`. A target repository needs no `.gitignore` line: `ASK_MARKER_IGNORE_RULE` and its refusal go. The provisioning check stays and now asks git about the new path. A run that deletes the `.gitignore` can stage its files, as a run that edits the repository's `.gitignore` can today |

**What would change my mind:** a harness that lets a run write outside its `cwd` without extra
configuration, for all three harnesses; then the git dir wins.

![D3, where a coding run's question and reply files live. Chosen: in the checkout under .flow-state/data/harness-manager, ignored by their own .gitignore. Instead of: the checkout's git dir. Decides it: whether the run can write there. A worktree's git dir is outside the checkout, so the write is denied and the question is lost while the run reports success. Price: a run that deletes the .gitignore can stage its files. Locks in: no .gitignore line in target repositories. Flips if every harness can write outside its cwd](figures/d3-run-files.svg)

It comes down to the write: a worktree's git dir is outside the checkout, so the question is lost.

<a name="d4"></a>
## D4 · A UI slot is an ordinary kit slot; its fills reach the page through a view

| | |
|---|---|
| **Instead of** | A new slot kind in core (`slot.ui`) and a kit client runtime that loads it |
| **Because** | `slot.keyed` and `slot.list` already give a typed place and a merge policy (`core/src/kit/define-kit.ts:98`); what a UI fill adds is a value (a component module, an id, a label) and a build. [FIX-2626 D1](../../issues/FIX-2626/DECISIONS.md) and [FIX-2618](../FIX-2618/DECISIONS.md) ER-5 rejected a kit client runtime, and every byte a client sees comes through a view (FIX-2618 ER-1, ER-2). So the kit's UI slots are keyed slots with the UI value schema; the host bundles each fill; a view lists the built fills; `UiSlot` from `@flow-state-dev/app/react` reads that view and imports each bundle. Item renderers are a UI slot keyed by item type and `dataType`, whose resolved value is the `RendererRegistry` `FlowProvider` already takes |
| **Locks in** | No `client` field on `defineKit`, no `slot.ui`. FIX-3166's `files` option fills a UI slot the way it fills any slot. A fill that fails to build or throws draws its error in its place. The left nav and command palette are two more keyed slots when they come |

**What would change my mind:** a UI fill that needs something a slot value can't carry, such as a
fill that must run before the page's providers mount.

![D4, how a UI slot is declared and reaches the page. Chosen: an ordinary keyed kit slot with a UI value schema, with fills listed through a view. Instead of: a new slot kind and a kit client runtime. Decides it: the approved rule that a kit has no client runtime and every byte reaches a client through a view. Price: the page loads fills one view read late. Locks in: no client field on defineKit. Flips if a fill must run before the page's providers mount](figures/d4-ui-slot.svg)

It comes down to the approved rule: a kit has no client runtime, so the page's half is a package export.

## Who owns what

![Who owns what: eight rules across FIX-3176 to FIX-3182; each rule has exactly one owner, and the other cells say who uses it](figures/ownership.svg)

Every rule has one owner. A *uses* cell is a place a child must not re-decide.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | `.flow-state` is spelled in one module, `@flow-state-dev/core/flow-state-dir`, and the kit's `resolveScopes` and `dataDir`. No other package joins the folder's name or a data path itself | FIX-3176 · FIX-3177, 3178, 3181 use | FIX-3177's repository check; the closure |
| ER-2 | The folder's `.gitignore` ignores `data/` and `.env`, nothing else: the rest of `.flow-state/` is committed config | FIX-3176 · FIX-3181 uses (`init`) | The closure, leg a |
| ER-3 | Keys and secrets never go in `settings.json`; they go through the keys API to a `.env` file | FIX-3176 · FIX-3180 uses | FIX-3180's spec review |
| ER-4 | No dual-read (BP-034): `.fsdev/` is refused by name, and nothing writes it | FIX-3177 · FIX-3169 applies it to `teammates.json` and `.teammates/` | The repository check; the closure's controls |
| ER-5 | One app host and one supervisor, in the kit. `fsdev dev --app` and every app's command call it; no copy | FIX-3181 · FIX-3179 uses | The closure |
| ER-6 | A UI slot is a keyed kit slot with the UI value schema ([D4](#d4)); fills reach the page through a view; item renderers are one such slot. One bundler, `bundleEntry`, for both platforms; every bundle leaves out `HOST_LIBRARIES`, exported once | FIX-3178 · FIX-3179 uses | FIX-3179's spec review; FIX-3166's spec review |
| ER-7 | Every public name the set coins is in the glossary in the PR that coins it, and none uses a word an entry retires. The settings scopes `user` and `folder` are not the state scopes `user` and `org`; the entry says so | FIX-3176 · FIX-3178 adds UI slot | Each child's PR checks |
| ER-8 | A plugin's settings page reads only `plugin.json` → `config` and never loads the plugin's code; its values go under `settings.json` → `plugins.<name>` | FIX-3180 | FIX-3180's spec review; the closure |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| Scopes, plugin settings, the UI slot, host libraries | This epic and FIX-3166 (FIX-3171, FIX-3173) | **Confirmed by both sides, 2026-12-10.** (a) `resolveScopes(workingRoot)` returns `{ path, scope: "user" \| "folder" }[]`, user first and folder last, so the folder wins; `path` is the `.flow-state/` folder. FIX-3166 treats each scope folder as a plugin and expands its `plugins/`; the data folder is ours. (b) A plugin's config schema is JSON Schema in `plugin.json` → `config`, hand-written, or generated by FIX-3166's bundler from a carried kit's zod `config`. FIX-3180 reads only that field. (c) The UI slot, its build and loading are ours; fills from a plugin's `ui/` use FIX-3166's `files` option; until it lands, fills register in code. (d) The install report and `required` are FIX-3166's; UI slots get no special case. (e) We export `HOST_LIBRARIES`; FIX-3166's `kit/` bundling imports it. (f) Replacing `.fsdev/` is ours. (g) The app kit owns the one bundler: `bundleEntry` (below) takes any entry and a platform, `browser` for UI fills and `node` for a plugin's `kit/`, and applies `HOST_LIBRARIES` as externals on both. FIX-3173 calls it and adds no bundler of its own |
| Teammates on `.flow-state/` | This epic and FIX-3169 (FIX-3151) | This epic's outcome, delivered by FIX-3169. It consumes FIX-3176's APIs and FIX-3181's CLI, and refuses `teammates.json`, `.teammates/` and `workdir` by name. Wired: FIX-3176 and FIX-3181 block it; the closure relates to it |
| Teammates' Settings screen | FIX-3180 and FIX-3154 (FIX-3151) | FIX-3154 owns the screen (model, keys, harness, checks) and its *Plugins* area; FIX-3180 supplies the page it mounts there |
| Restart | FIX-3181 and FIX-3154 | The supervisor moves to the kit as it is: exit code 75, restart by the supervisor (FIX-3151 D7). FIX-3154's restart calls it |
| `fsdev dev --app` | FIX-3181 and every goal and lab that runs it | The flag stays and calls the kit's host; goals and labs change nothing |
| Kit and plugin in the glossary | ER-7 and FIX-3166 | FIX-3166 redefines *Kit* and adds *Plugin*; this set adds *App kit*, *UI slot*, *working root* and the settings scopes, and does not edit those two |

## The contract FIX-3169 and FIX-3166 build against

Names and signatures, from `@flow-state-dev/app` (`./host`), built by FIX-3176. The issue spec may
refine a type, not a name.

```ts
type SettingsScope = "user" | "folder";

/** User `~/.flow-state/` first, then `<workingRoot>/.flow-state/`: the folder wins. */
function resolveScopes(workingRoot: string): { path: string; scope: SettingsScope }[];
/** `<workingRoot>/.flow-state/data/<app>/`. */
function dataDir(workingRoot: string, app: string): string;

/** Register the app's key in `settings.json` (`teammates`, …) with its schema. */
function defineAppSettings<S extends z.ZodTypeAny>(app: string, schema: S): AppSettings<S>;
interface AppSettings<S extends z.ZodTypeAny> {
  /** The merged view: the user file's `<app>` key, then the folder's over it, validated. */
  read(workingRoot: string): Promise<z.output<S>>;
  /** One scope's own value, unmerged, for a screen that edits it. */
  readScope(workingRoot: string, scope: SettingsScope): Promise<z.input<S> | undefined>;
  /** Validate against the schema, then replace the `<app>` key in that scope's file, atomically; other keys kept. */
  write(workingRoot: string, scope: SettingsScope, value: z.input<S>): Promise<void>;
}

/** Keys from `~/.flow-state/.env`, then `<workingRoot>/.flow-state/.env` over them. */
function readKeys(workingRoot: string): Promise<Readonly<Record<string, string>>>;
/** Set or remove (`null`) one key in that scope's `.env`, mode 0600. */
function writeKey(workingRoot: string, scope: SettingsScope, name: string, value: string | null): Promise<void>;
```

Built by FIX-3178, for seam (g):

```ts
/** The libraries the host supplies: React, React DOM, zod, `@flow-state-dev/*`. Never bundled. */
const HOST_LIBRARIES: readonly string[];

/** Bundle one entry with esbuild, every `HOST_LIBRARIES` import left external. Never throws for the entry's own code. */
function bundleEntry(options: {
  entry: string;
  platform: "browser" | "node";
  outDir: string;
}): Promise<{ ok: true; files: readonly string[]; hash: string } | { ok: false; error: string }>;
```

An app's own environment-variable overrides (Teammates' `TEAMMATES_*`) stay the app's, layered
over `read`. A file that doesn't validate throws naming its path and every problem, as
Teammates' `SettingsError` does today.

## Decided in review, recorded so no child reopens them

- **Teammates keeps its own Settings screen** (coordinator, Dec 10). The kit supplies plugin pages,
  not a settings frame; a generic frame waits for a second app.
- **The supervisor is extracted, not redesigned** (coordinator, Dec 10). No live reload.
- **Settings are async**; writes name their scope and validate against the app's zod schema; keys
  have their own API over `.env` (coordinator, Dec 10; signatures above).
- **The brief's `.fsdev` list was short.** On `main` at d3c23f73, 22 non-test files under
  `packages/` spell `.fsdev`, including `engine/src/stores/index.ts`, `fsdev/src/commands/chat.ts`
  and Shift Manager's devteam configs; with tests, goals, labs and apps, 131. FIX-3177 owns all.
- **Plugin values sit under `plugins.<name>`**, so a plugin named like an app can't overwrite the app's key.

<a name="open"></a>
## Open

- **For the coordinator, not the owner: the epic-level block on FIX-3169.** FIX-3165 (this epic)
  blocks FIX-3169, and the closure's leg b waits for FIX-3169, so the closure can never run while
  the epic is open. FIX-3176 and FIX-3181 now block FIX-3169 directly, which carries the real
  dependency. Recommendation: remove the FIX-3165 → FIX-3169 relation, then make the closure
  blocked by FIX-3169. Until then, the closure only relates to it. If wrong: the closure waits on
  a relation nobody can clear.

## What the end-state POC showed

None built. The box is the code already written in #6282 and #6285, extracted; no division
question needs a running composition to answer.

<a name="analysis"></a>
## Analysis

**Not run in this dispatch (2026-12-10):** it had no sub-agent tool to give the analyst its own
context. The reuse questions were checked by hand against the code, and the verdicts are the Adds
table in [SPEC.md](SPEC.md#whats-already-here-and-the-debt): two reuse (`slot.keyed`, views), two
extracted, three new. The coordinator should dispatch `analysis` with `reuse-review` on this head
before the gate.

## How it got here

- **Drafted (Dec 10)** from the owner's brief and decisions, the coordinator's EM calls, and the
  seam both epics confirmed. The brief's seventh child moved to FIX-3169 (D1). The git-dir lean for
  run files failed against worktrees (D3).
