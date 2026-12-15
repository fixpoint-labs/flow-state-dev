# FIX-3166 · Decisions

[Spec](SPEC.md) · **Decisions**

These are the calls above any single child. Each card says what was chosen, what lost, and what
it locks in for the children. The owner fixed the model on 2026-12-10 (kit and plugin as two
nouns, `files` on `slot.*`, skipped fills reported, required fills fail, and bundled plugin code).
`agents` / `claude` support, first in that model as optional plugins, is now separate kits outside
this epic ([decided](#decided-3174)). The cards record that model where it crosses children.
They do not open it again.

## The tree

```mermaid
flowchart TD
  E["FIX-3166"] --> D1["D1 · three children and a closure, now"]
  D1 -.->|"rejected"| X1["plugins inside Teammates 1.0"]
  E --> D2["D2 · one walk, one reader per convention"]
  D2 -.->|"rejected"| X2["one loader that parses every convention"]
  E --> D3["D3 · no slot means reported, not refused"]
  D3 -.->|"rejected"| X3["every unclaimed file stops the app"]
  E --> D4["D4 · PR #6284 is a quarry"]
  D4 -.->|"rejected"| X4["merge #6284 and build on it"]
```

<a name="d1"></a>
## D1 · Plugins and slots filled from files are worth three children and a closure, now

| | |
|---|---|
| **Instead of** | Building plugins inside Teammates 1.0 (FIX-3151), as PR #6284 started to |
| **Because** | Plugin Builder and every later app need the same mechanism. If it is built inside one app, the next app copies it, and the loaders stay as they are |
| **Locks in** | Teammates 1.0 waits for FIX-3171 and FIX-3173 only. After FIX-3171, two paths run in parallel: the Teammates path (FIX-3171 to FIX-3173) and the measure path (FIX-3171 to FIX-3172). There is no gate of FIX-3173 on FIX-3172's count, because one would delay Teammates 1.0. A line-count measure that the closure re-runs |

**What would change my mind:** the count does not go down after FIX-3172. Then the mechanism
adds code. This is checked when FIX-3172 merges, and if it fires D1 goes back to the owner then.
It holds no child already under way. It is checked earlier too, against one ceiling: **the
ceiling is about 970 lines (the walks and the joins), plus whatever listing leaves the readers**
([What the count can lose](SPEC.md#what-the-count-can-lose) states it in the same words). If
FIX-3171's walk and report and FIX-3173's `plugin.json` reader add more than that ceiling, net
down is lost before FIX-3172 lands. Then D1 goes back to the owner as a capability bet, not a
line-count win.

![D1: is this its own epic now? Three children and a closure, chosen, beside plugins built inside Teammates 1.0. Decides it: the second app, which would copy an app-local mechanism. Price: Teammates 1.0 waits for two children. Locks in a measured line count. Flips if the count does not go down after the workforce move](figures/d1-worth-it.svg)

It comes down to the second app: a mechanism inside Teammates is copied by the next app.

<a name="d2"></a>
## D2 · One shared walk; each convention keeps its own reader and schema

| | |
|---|---|
| **Instead of** | One loader that knows every convention · or each convention keeping its own walk |
| **Because** | `resource-convention.ts` already warns against the mega-loader. The walks are what repeat. With one walk, a new convention costs a pattern and a reader |
| **Locks in** | The walk knows only paths, patterns and scope order. It runs once per scope, not once per slot. It reads in place, reuses the kit-folder claim dispatch, and copies nothing at start. A reader never lists a folder. Pack and add enumerate with the same walk primitive |

**What would change my mind:** a convention that its reader cannot parse without seeing its
neighbours, for example two files that must be read together.

![D2: what is shared? One walk with a reader per convention, chosen, beside one loader for every convention. Decides it: the cost of the next convention, a pattern and a reader against a new case in the loader. Price: readers that need a neighbouring file must ask for it by path. Flips if a convention cannot be read one file at a time](figures/d2-one-walk.svg)

It comes down to the next convention: one pattern and one reader, not a new case in a loader.

<a name="d3"></a>
## D3 · A file with no slot in this app is reported, not refused; `required` is how a plugin asks for strict

| | |
|---|---|
| **Instead of** | [FIX-2626 D2](../../issues/FIX-2626/DECISIONS.md#d2): every unclaimed file in a kit's folder stops the app |
| **Because** | The owner's rule. One plugin installs into apps that offer different slots. A plugin with a `ui/` fill must still work in an app with no UI. A reader that rejects a file still stops the install, so a broken `WORKER.md` is never quiet |
| **Scope** | D3 supersedes FIX-2626 D2 for fills on the shared walk everywhere: kit conventions and Workforce's own folders, not only `plugins/*`. A path no slot pattern matches is reported. The install fails only on a reader rejection, a required fill with no slot, or a required slot with no fill ([ER-5](#who-owns-what)) |
| **Locks in** | One install report for every slot, the UI slots of FIX-3165 included. The report is a new policy layer that reuses the claim-coverage machinery. It is not a softened `unclaimed()`. Skips are grouped by folder with a count, so a large `plugins/` tree does not print thousands of lines at every start. A typo in a file name becomes a report line, not a stop |

![D3: what happens to a file no slot reads? Reported, chosen, beside refused. Decides it: one plugin in apps with different slots. Price: a misnamed file is a report line, not a stop. Locks in one install report for every slot. Flips if apps never differ in the slots they offer](figures/d3-reported.svg)

It comes down to a plugin in apps with different slots: refusal would make each plugin per-app.

<a name="d4"></a>
## D4 · PR #6284 is a source of code, not a base to merge

| | |
|---|---|
| **Instead of** | Merging #6284 (FIX-3153) and building on it |
| **Because** | Its core is `assemble.ts`, the copy-and-merge this epic exists to remove, and `kit.json`, which `plugin.json` replaces. Its manifest code, `share.ts` (pack, add) and the starter team are good, and FIX-3173 takes them |
| **Locks in** | FIX-3153 has no work left. [Decided](#decided-fix-3153): it and #6284 close as superseded when FIX-3173's spec merges. #6284's `walkKit()` is not ported (ER-2) |

![D4: what to do with PR 6284? Use it as a quarry, chosen, beside merging it. Decides it: its core is the copy-and-merge this epic removes. Price: the code FIX-3173 takes moves by hand. Flips if the copy-and-merge were a small part of it](figures/d4-quarry.svg)

It comes down to `assemble.ts`: merging #6284 lands the copy-and-merge this epic deletes.

## Who owns what

![Who owns what: nine rules by four issues, each rule with exactly one owner and consumes cells elsewhere](figures/ownership.svg)

Each rule has one owner. Read a row to see where a rule is built and where it is only used. A
child must not decide again in a *uses* cell.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | "Slot" means only a `defineKit` extension point. The loader's `RESOURCES_SLOT`, `REFERENCES_SLOT`, `DOCUMENT_SLOTS` and their wording are renamed | FIX-3172 | FIX-3172's PR; the spec-set review |
| ER-2 | One walk, run once per scope, not once per slot. It reads in place, reuses the kit-folder claim dispatch, and copies nothing at start. No child adds its own directory walk: no `readdir` or walk is left outside the shared walk, so never one shared walk plus N legacy ones. Pack and add enumerate with the same walk primitive. Every slot reader is fed by the walk and lists no folder, `readSkillsDirectory` (`orchestration/skills/read-directory.ts`) and `read-worker-skills.ts` included; this does not depend on the separate `agents` and `claude` kits ([decided](#decided-3174)). A convention adds a `files` pattern and a reader. Each reader and schema stays separate, with the kit that owns the convention. The walk lives in `engine/folder`. `files` on `slot.*` is a declaration in `core/kit`, and `core` matches no paths and imports no `fs` | FIX-3171 builds · all use | The spec-set review; the closure gap sweep, which looks for any `readdir` or walk outside the shared walk |
| ER-3 | The walk takes only the `{ path, scope }[]` from FIX-3165's `resolveScopes({ workingRoot, principal? })` (`@flow-state-dev/app/host`; `path` is the `.flow-state/` folder). It treats each as a plugin folder and expands its `plugins/*`. It opens every plugin root through `openKitFolder` (`packages/engine/src/folder/claim.ts`), which refuses symlink roots, `..` and symlinks below the root, and slot patterns are confined to the root after realpath. A neighbour a reader asks for by path is confined like a pattern match ([FIX-3171 D1](../../issues/FIX-3171/DECISIONS.md#d1)). **Presence is not install** ([decided](#decided-enable)): a `plugins/<name>` root, in either scope, contributes no fill (no prompt, hook or bundle) until it is enabled. The enable is the sha256 of the tree that was shown, per scope path, recorded by `add`. A tree whose hash does not match, or a folder dropped in by hand, is a "not enabled" line in the install report with the `add` command, and nothing in it is read. A folder-scope tree never satisfies a user-scope enable of the same name. A scope's own root needs no enable. **The gate fails closed:** with no trust answer from the host's trust record (`./host`, never caller input, BP-031), every folder-scope root is untrusted; only the user scope is open by default. **The repo's own `.flow-state/` is trusted once** ([decided](#decided-trust)): until FIX-3165's trust record holds that folder (the host OS user's; `init` grants it only on confirmation, or with `--trust` non-interactively; see FIX-3165's decided-trust, #6320, merged to `main` at `3f16e9d`), one reader runs on it: `kitSettings` (`@flow-state-dev/app/host`) reads its `settings.json`. An untrusted folder provides settings but never a `hostCommand` field (`setup` / `checks`), FIX-3165's merged rule; that marker is renamed (the TypeScript helper `trustedOnly`, the JSON Schema key `"x-fsd-trustedOnly": true`) and widened to identity (`user`), edited paths (`workdir`) and `harness` by FIX-3165 in #6328, merged at `296060a` ([FIX-3176 D:101](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L101)): `read` keeps the user file's value or the default ([decided](#decided-trust)). The walk skips the root's conventions, its `plugins/*` and its `kit/`, and lists the root as untrusted in the install report. No worker or skill text, hooks, bundles, or `setup` / `checks` commands load. Trust is once, with no re-ask and no re-prompt for code (workers, skills, hooks, bundles): once trusted, code that later arrives by `git pull` loads on the next start without asking; `trustedOnly` fields fall back to the user value or the default on a `trustedOnlyHash` mismatch until re-confirmed (FIX-3176; FIX-3165's [A1 (b)](https://github.com/fixpoint-labs/flow-state-dev/blob/c2f8a36/specs/epics/FIX-3165/DECISIONS.md#decided-trust), #6339). No child finds `.flow-state/` or orders scopes | FIX-3171 · FIX-3173 uses (`add` records the enable) | FIX-3171's spec review; the closure's test on the real resolver, and its untrusted-folder case |
| ER-4 | The lead measure ([SPEC.md](SPEC.md#the-goal-and-how-well-know-its-met)). The list is frozen at the `d3c23f73e` baseline and only grows. A PR that adds or moves a walk, a reader, the report or the `plugin.json` reader adds the file to the list, wherever it lands, and prints the count. Pack / add / share print on a line beside it, outside the bar | FIX-3172 · FIX-3171 and FIX-3173 use | Each PR; the closure |
| ER-5 | No slot: skip and report. Only a real file with no slot is a report line: a `symlink` or `unreadable` entry fails the install, as `installKits` does today. A slot pattern matches only a path `classify` (`engine/folder/walk.ts`) calls a real file whose realpath stays under its plugin root. A reader rejects: the install fails. A required fill with no slot, or a required slot with no fill: the install fails. This holds on the shared walk everywhere ([D3](#d3)). One report shape for every slot, a new policy layer on the claim-coverage machinery. Skips are grouped by folder with a count. The report prints with no terminal attached (`fsdev run`, CI), not only in a terminal. A hook fill from a file (a plugin's `hooks/`) for a point no installed flow declares is the same case: a report line, and the install fails only if the fill is `required` ([decided](#decided-hooks-reader)) | FIX-3171 | The closure, legs a, b and d |
| ER-6 | `plugin.json` is the only plugin manifest. Its `config` is JSON Schema, generated by FIX-3173's bundler from the carried kit's read-only `configSchema`, or written by hand. Values live in FIX-3165's one settings shape, read through `kitSettings` (`@flow-state-dev/app/host`): a plugin's carried kit uses `plugins.<name>` in `settings.json`, validated by that same schema. A host-range field names the host or FSD versions the plugin works with, and a mismatch refuses the install with a report line. Nothing loads plugin code to show settings | FIX-3173 | FIX-3165's settings page; the closure |
| ER-7 | Plugin code runs only bundled, `kit/` and code beside a convention alike, without the libraries the host supplies (FIX-3165's `HOST_LIBRARIES`), and only from an enabled tree in a trusted scope (ER-3). For `plugins/*`, the enable binds the bytes shown, not the source. The repo's own root is bound by trust once, not by its bytes ([A1](#decided-trust)). `add` takes an archive **file**, never a URL (owner, 2026-12-12, [recorded on #6394](https://github.com/fixpoint-labs/flow-state-dev/pull/6394#issuecomment-7662099979): a URL is downloaded first, then added), with confined extraction: regular files only, no links, no `..`. **A git remote** is admitted by `checkRemoteShape` (`packages/workspace/src/remotes.ts`) and then only as `https` or `ssh`: no `file` or absolute path (which `checkRemoteShape` would accept), no `http`, no `<name>::` helper, no leading `-`. Git runs as an argv with the remote after `--`, under `remoteCallConfig` (`packages/workspace/src/host-git.ts`), upload-pack pinned as `local-host.ts` pins it, and `--no-recurse-submodules`. Every add fetches into a temp dir, then inspects, hashes, allows and renames into `plugins/`. A package is needed only for native code | FIX-3173 | FIX-3173's spec review; the closure, which fails if a hostile remote string starts a child process |
| ER-8 | *Kit* and *plugin* are two nouns. FIX-3173 adds *Plugin* to `docs/contributing/glossary.mjs` and keeps *Kit* a separate entry. FIX-3172 removes `directory` with no alias (BP-034), in the PR that moves its last definer, the workforce kit, and every consumer ([the list](SPEC.md#directorys-consumers-and-who-moves-them)). By the glossary's own rule that PR fixes *Kit*'s "an optional folder it owns" wording | FIX-3173 · FIX-3172 uses | Each PR's vocabulary check; typecheck, since a removed `directory` fails every caller left |
| ER-9 | A plugin that only fills slots declares none. No registry, discovery or versions anywhere in the set | FIX-3173 | The spec-set review |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| **The scope resolver.** Final, merged on `main` in #6320 (`3f16e9d`) ([decided](#decided-subpaths)) | FIX-3165 and FIX-3171 | `@flow-state-dev/app/host` holds the runtime readers of the folder: `resolveScopes({ workingRoot, principal? }) → { path, scope }[]` (moved from `./kit`; `principal` per FIX-3165's D8), `dataDir`, `kitSettings`, `readKeys`, `writeKey`, and the trust record. `scope` is `"user" \| "folder"`, user first, folder last (the folder wins). `path` is the `.flow-state/` folder itself. The folder names stay in `@flow-state-dev/core/flow-state-dir`. 3165 also owns `data/<app>/` |
| **UI fills.** Agreed | FIX-3165 and FIX-3171 | 3165's UI slot kind takes `files`, so `ui/` fills on the same walk. Until `files` lands, UI fills register in code. `required` and the install report cover UI slots like any slot |
| **Settings.** Final, merged on `main` in #6320 (`3f16e9d`) ([decided](#decided-subpaths)) | FIX-3165 and FIX-3173 | `@flow-state-dev/app/host` exports `kitSettings<C>(kit: { kitName; configSchema: C }, { key? }) → { read, readScope, write }`. The settings key defaults to the kit name, and a plugin's carried kit uses `plugins.<name>` in `settings.json`. The kit factory gains a read-only `configSchema`, and FIX-3173's bundler generates `plugin.json` `config` from it, marking each host-authority field with the JSON Schema key `"x-fsd-trustedOnly": true` (FIX-3165's marker, whose TypeScript helper is `trustedOnly`, widened to identity (`user`), edited paths (`workdir`) and `harness`, merged in #6328 at `296060a`: [FIX-3176 D:101](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L101), [FIX-3165 D:250](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/epics/FIX-3165/DECISIONS.md#L250)) so FIX-3180's settings page labels it without loading plugin code. The app kit shows it as a settings page (ER-6) |
| **Shared libraries and bundling.** Final, merged on `main` in #6320 (`3f16e9d`) ([decided](#decided-subpaths)) | FIX-3165 and FIX-3173 | `@flow-state-dev/app/kit` holds the build-time exports a plugin build imports: `HOST_LIBRARIES` (React, zod, `@flow-state-dev/*`) and `bundleEntry({ entry, platform: "browser"\|"node", outDir })`, which FIX-3178 builds. `bundleEntry` extends #6285's `buildKitScreens`. FIX-3173 calls `bundleEntry` with platform `node` for `kit/` |
| **The plugin enable.** Decided | FIX-3171 and FIX-3173 | 3173's `add` records the tree hash per scope path. 3171's walk checks it (ER-3). The record lives in FIX-3165's `~/.flow-state/trust.json`, never inside the folder it vouches for, under each scope's `.flow-state/` realpath as `plugins: { <name>: { hash, enabledAt } }`; the user scope has its own entry and needs no grant. It is written by `enablePlugin(scopePath, name, hash)` and read by `readEnables(scopePath)` from `@flow-state-dev/app/host` (FIX-3176). No separate enables file. Merged in #6328 at `296060a`: [the record's shape](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L28), [the exports](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/SPEC.md#L126), [one allow file](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/epics/FIX-3165/DECISIONS.md#L180). `add` into a repo's `.flow-state/plugins/` needs that folder trusted first, through `init`: `add` checks before it fetches, and `enablePlugin` is the write-time backstop ([FIX-3176 D:89](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L89); [FIX-3173](../../issues/FIX-3173/DECISIONS.md#decided-not-asked)) |
| **Trusting the repo's own `.flow-state/`.** Decided ([A1](#decided-trust)) | FIX-3165 and FIX-3171 | 3165 owns the trust record in `~/.flow-state/`, the host process's OS user's, never a principal's directory; principals cannot grant or revoke it. Its reader comes from `@flow-state-dev/app/host` (FIX-3176). `init` grants it only on confirmation, or with `--trust` non-interactively; see FIX-3165's [decided-trust](https://github.com/fixpoint-labs/flow-state-dev/blob/3f16e9d/specs/epics/FIX-3165/DECISIONS.md#decided-trust) (#6320, merged at `3f16e9d`). Nothing else grants it. 3171's walk enforces it: on an untrusted folder-scope root only `kitSettings` reads its `settings.json`, and never a `hostCommand` field (`setup` / `checks`; renamed to the TypeScript helper `trustedOnly`, the JSON Schema key `"x-fsd-trustedOnly": true`, and widened to identity (`user`), edited paths (`workdir`) and `harness` by FIX-3165 in #6328, merged at `296060a`, [FIX-3176 D:101](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L101)) from it, and the walk skips the root and lists it in the install report (ER-3) |
| **The plugin commands.** Decided; FIX-3165's matching row is in FIX-3165 #6330, merged at `e56eda8`. FIX-3181 merged with no mount, so FIX-3173 took it (Amendment 4) | FIX-3173 | The FIX-3165 epic owns the CLI host, `createAppCli`, built in its child FIX-3181. 3173 owns its one mount, `createAppCli({ commands })`, through which `add`, `pack` and `share` are mounted and which apps such as Teammates (`serve`, `hash-password`) use too, and `createAppCli({ gitRepository })`. 3173 owns what those commands do. Their code exports from `@flow-state-dev/app/host`, in its own folder (`src/host/plugins/`); there is no `./plugins` subpath, since FIX-3165 locks the package to `./kit`, `./host` and `./react` ([its D2](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/epics/FIX-3165/DECISIONS.md#L54)). The mount sits beside `init`, `start` and `doctor` |
| The `slot.*` API | FIX-3171, FIX-3172 and FIX-3173 | 3171 owns the options, `files` and a reader on `slot.hooks` included. That lands in a follow-up PR under FIX-3171, after #6342 merges, so #6342 does not grow: a plugin's `hooks/` files fill hook points through the shared walk, and each merged fill carries a file-sourced origin ([decided](#decided-hooks-reader)). 3172 and 3173 use the options and add none. 3173 fills `hooks/` through that reader and has no reader of its own |
| Code beside a convention (`workforce/blocks/*.ts`) | FIX-3172 and FIX-3173 | In a plugin it is bundled with the plugin (ER-7). `fsdev gen` reads only an app's own folder |
| `files` for kits outside the set | FIX-3171 and FIX-3174 ([outside this epic](#decided-3174)) | 3171's `files` option is what the separate `agents` and `claude` kits declare their slots with. No child here waits on them or adds a case for them |
| The glossary | FIX-3172 and FIX-3173 | Each edits only its own entry (ER-8) |
| Teammates' layout | FIX-3173 and FIX-3151 | FIX-3169 moves Teammates onto the plugin layout. In Linear FIX-3173 blocks FIX-3169, in place of the epic-level block. The closure proves "a folder extends an app" on a fixture host, so it never depends on FIX-3169. This epic changes one Teammates line: FIX-3172 moves the `workforce({ directory })` call in `packages/teammates/host.mts` when `directory` goes |
| Refusing an old `kits/` folder by name | FIX-3169 | Out of scope here. It is Teammates' old layout, so FIX-3169 refuses it |

## Decided in review, recorded so no child reopens them

- **No schedule file convention.** The brief lists schedules among the conventions. On `main`
  routines come from config (`routines.declared`), not from files. FIX-3172 moves the file
  conventions that exist. A schedules folder would be a new Adds item with its own case.
  Confirmed by the EM on 2026-12-10.
- **The lead measure is frozen and inclusive** (PR #6319, round 1, from the owner and gitar).
  A fixed list could drop while new walk or manifest code landed outside it. The list is now
  frozen at the baseline, everything the set adds to the foundation joins it, and pack / add /
  share print beside it. The count was split into what can go and what
  stays ([What the count can lose](SPEC.md#what-the-count-can-lose)), and D1 gained an early check.
- **The walk is `engine`'s, the declaration is `core`'s** (round 1, from the owner). `core` stays
  isomorphic, so "one walk" cannot drift into a matcher in `core` (ER-2).
- **The report must be seen where a typo would hide** (round 1, from the owner). D3 makes a
  misnamed file a report line, so the closure reads the report from output with no terminal
  (ER-5).
- **The EM's calls on the round 1 threads** (2026-12-10), each recorded where it binds: one
  critical path, two parallel paths, and one ceiling ([D1](#d1)); D3 on the shared walk
  everywhere, as a new policy layer ([D3](#d3), ER-5); one walk per scope and no `walkKit()` port
  (ER-2); the report rollup (ER-5); the security guards (ER-3, ER-7); FIX-3165's final exports
  (the seams); the closure on a fixture host. Do not reopen them.

<a name="decided-fix-3153"></a>
- **FIX-3153 and draft PR #6284 close as superseded** (the EM, answering the open question). The
  coordinator closes both when FIX-3173's spec merges, after that spec names what it takes from
  #6284. FIX-3153's block on the closure, FIX-3175, is removed in the same step. Its trade-off is
  [D4](#d4)'s figure.

<a name="decided-enable"></a>
- **An installed plugin is enabled by the hash of its tree** (the EM, answering A1 for
  `plugins/*` only, and Cursor threads 4877176218 and 4877192919). Presence is not install: a
  `plugins/<name>` root in either scope fills nothing until `add` records the sha256 of the tree
  it showed, per scope path. It stages, hashes, allows and renames, as #6284's `installKitFile`
  does. A mismatch or a hand-dropped folder is "not enabled" in the report, with the `add`
  command. A folder-scope tree never satisfies a user-scope enable of the same name.
  `~/.flow-state/` itself needs no enable. FIX-3171 enforces it, FIX-3173 records it (ER-3,
  ER-7). Trusting the repo's own `.flow-state/` root is [decided](#decided-trust) separately.
- **The EM's calls on the round 3 threads** (2026-12-10), each recorded where it binds. Git
  remotes for `add`: `checkRemoteShape`, `https` or `ssh` only, argv after `--` under
  `remoteCallConfig`, into a temp dir first (ER-7, Cursor thread 4877176199). Symlinks and
  unreadable entries stay install failures, and only a real file with no slot is a report line
  (ER-5, Cursor thread 4877192856). Every `directory` consumer is listed with the child that
  moves it, with no alias ([SPEC](SPEC.md#directorys-consumers-and-who-moves-them), ER-8; owner
  review on #6318, routed by FIX-3165). A host range in `plugin.json` (ER-6; owner review on
  #6318). FIX-3165's one settings shape (the settings seam). `kits/` refused by FIX-3169, out of
  scope (the seams). Do not reopen them.
- **`directory` is removed by FIX-3172, not FIX-3171** (the EM, confirming). It can go only with
  its last definer, the workforce kit, or `main` breaks, and FIX-3172 moves that kit (ER-8,
  [the consumers](SPEC.md#directorys-consumers-and-who-moves-them)). FIX-3171 adds `files` and
  removes nothing. Do not reopen it.

<a name="decided-hooks-reader"></a>
- **The plugin `hooks/` reader is FIX-3171's** (the EM, on the Architect's comment 7604337569
  on #6341). The Reuse line said `hooks/` fills reuse `slot.hooks`, but no child owned the reader:
  FIX-3171 added `files` only to `slot.keyed` / `slot.list`, and FIX-3173 named no reader.
  FIX-3171 owns every `slot.*` option, so it extends `files`, with a reader, to `slot.hooks`, in a
  follow-up PR after #6342 merges. Each merged fill carries a file-sourced origin. FIX-3173 fills
  `hooks/` through that reader and adds none. A file-sourced fill for a hook no installed flow
  declares follows [D3](#d3) and ER-5: an install-report line, unless `required`. A dead hook fill
  from code is refused at start by FIX-3185, a code-only `engine` fix that cites D3, waits on no
  child here and blocks the closure. The closure's leg d proves both. **This card is the one place
  the assignment lives.** #6342 ships no `hooks/` reader; the reader is its own PR under FIX-3171
  after #6342 merges. FIX-3185's spec names no builder: it says only that the plugin-file case
  follows D3 / ER-5 wherever the `hooks/` reader lands. Do not reopen it.

<a name="decided-subpaths"></a>
- **FIX-3165's export subpaths and settings names, as pinned in #6320** (the owner, answering;
  the Architect's comment on this PR). `@flow-state-dev/app/kit` holds the build-time exports a
  plugin build imports: `HOST_LIBRARIES` and `bundleEntry({ entry, platform: "browser"|"node",
  outDir })`. `bundleEntry` extends #6285's `buildKitScreens`. `@flow-state-dev/app/host` holds
  the runtime readers of the folder: `resolveScopes({ workingRoot, principal? }) → { path, scope }[]`
  (moved from `./kit`; `principal` per FIX-3165's D8), `dataDir`, `kitSettings<C>(kit: { kitName; configSchema: C }, { key? }) → {
  read, readScope, write }`, `readKeys`, `writeKey`, and the trust record. The settings key
  defaults to the kit name, and a plugin's carried kit uses `plugins.<name>` in `settings.json`.
  The kit factory gains a read-only `configSchema`, and FIX-3173's bundler generates
  `plugin.json` `config` from it. The folder names stay in `@flow-state-dev/core/flow-state-dir`.
  Bound in the seams and ER-3, ER-6. #6320 merged to `main` at `3f16e9d`, so these subpaths are
  final; cite them from `main`. Do not reopen it.

<a name="decided-trust"></a><a name="a1"></a>
- **A1 · A cloned repo's own `.flow-state/` is trusted once, on first open** (the owner,
  answering A1; relayed by FIX-3165 on 2026-12-10; wording corrected on Gitar's two threads at
  `a66269c`, the decision unchanged). Until FIX-3165's trust record holds that folder, one
  reader runs on it: `kitSettings` (`@flow-state-dev/app/host`) reads its `settings.json`. The
  walk skips the root's conventions, its `plugins/*` and its `kit/`, and lists the root as
  untrusted in the install report. No worker or skill text, hooks, bundles, or `setup` /
  `checks` commands load. The trust record lives in `~/.flow-state/` and belongs to the host
  process's OS user, never to a principal's directory, on single-user and multi-principal hosts
  alike; principals cannot grant or revoke it. Its reader comes from `@flow-state-dev/app/host`
  (FIX-3165's FIX-3176). FIX-3171's walk enforces it. `init` grants it only on confirmation,
  or with `--trust` non-interactively; see FIX-3165's
  [decided-trust](https://github.com/fixpoint-labs/flow-state-dev/blob/3f16e9d/specs/epics/FIX-3165/DECISIONS.md#decided-trust)
  (#6320, merged at `3f16e9d`). Without that the folder stays untrusted, and nothing else grants trust (the EM,
  correcting on the Architect's comment 7597740308, 2026-12-10). **An untrusted folder provides
  settings, never commands** (the EM, answering, 2026-12-10): `kitSettings` reads its
  `settings.json`, but a `hostCommand` field (`setup` / `checks`) keeps the user file's value or
  the default, never the folder's (FIX-3165's commands rule, merged at `3f16e9d`). Its rename to
  the TypeScript helper `trustedOnly` (the JSON Schema key `"x-fsd-trustedOnly": true`) and its widening are FIX-3165's, merged in #6328 at `296060a`; see the trust seam.
  - **The trade-off, plainly:** trust binds the folder, not its content. Trust is once, with no
    re-ask and no hash re-prompt: once trusted, code that later arrives by `git pull` loads on
    the next start without asking, the same as Claude Code's folder trust. A server install
    the operator confirmed at `init` takes later deploys the same way. Trust does not stop a repo's author from
    changing your agent's prompt after you trusted the folder. Installed `plugins/*` are
    hash-bound ([decided](#decided-enable)), so the repo root is the weaker of the two, by the
    owner's choice. Whether to bind the root's trust to its content is the owner's to reopen,
    not a child's. Bound in ER-3, ER-7 and the trust seam. Do not reopen it.
  - **(b), the owner, 2026-12-10** (joint amendment #6339 with FIX-3165, reopened there). The
    trust record also stores `trustedOnlyHash`, a hash of the folder's `trustedOnly` values at
    grant time. On a mismatch those fields fall back to the user value or the default until
    `init` or `init --trust` confirms again; nothing else re-prompts.
  - **Accepted risk: (b) fingerprints only the `trustedOnly` values.** Other content pulled into
    an already-trusted folder still loads without a prompt. **(i) This epic owns** what the walk
    loads: inside an enabled `plugins/<name>`, the enable's tree hash covers every file (worker
    and skill text, hooks, `kit/bundle.mjs`) and is checked at load, so a changed tree is not
    enabled ([decided](#decided-enable), ER-3). This epic also owns everything in a trusted root
    that neither hash covers, including the root's own conventions and `kit/`.
    **(ii) [FIX-3174](https://linear.app/fixpoint-labs/issue/FIX-3174) owns only** the opt-in
    `.agents/` and `.claude/` kits.

## What the end-state POC showed

None built. The division follows the owner's model and the agreed seam with FIX-3165.

## Analysis

### Analysis — FIX-3166 epic spec · 2026-12-10 · watermark 2026-12-10

The author ran it inline. This dispatch had no tool to start a sub-agent, so the reuse verdicts
are from the author's own search. Spec-set review and Codex can check them again.

**Verdict:** right approach, with one change: code in a plugin has one path, the bundle.

1. **Reuse.** The walk **extends** `engine/folder` (`walk.ts`, `claim.ts`). The install report
   **reuses** the claim-coverage machinery behind `unclaimed()`, as a new policy layer (corrected
   in review). Pack, add, share and the manifest **reuse** #6284's `share.ts` and
   `manifest.ts`. The `agents` kit, now [separate](#decided-3174), would **reuse**
   `orchestration/skills/read-directory.ts` as a reader. `hooks/` fills **reuse** `slot.hooks`, through the `files` option and reader FIX-3171
   adds to it ([decided](#decided-hooks-reader); this line had named no owner). Bundling has no piece on `main`. It shares
   FIX-3165's UI build step, so it is not a second bundler.
2. **Prior art.** [VS Code](https://code.visualstudio.com/api/references/contribution-points):
   the host declares contribution points, an extension fills them, and VS Code ignores and
   reports points it does not know. That is D3. Extensions are bundled, and the host supplies
   `vscode`. [Obsidian](https://docs.obsidian.md/Plugins/Getting+started/Build+a+plugin): a
   folder with `manifest.json` and one bundled `main.js`, and the host supplies `obsidian`. That
   is ER-7. [Claude Code plugins](https://docs.anthropic.com/en/docs/claude-code/plugins): a
   fixed layout (`plugin.json`, `skills/`, `agents/`, `hooks/`) and no new extension points. Our
   `kit/` adds what Claude Code lacks.
3. **Other shapes.** Three children: fold FIX-3174 into FIX-3173. It loses because FIX-3174
   needs FIX-3172's skills slot and FIX-3173 does not. Or split FIX-3173 into layout and
   sharing. It is the largest child. The split trigger: its spec names more than one new
   public format besides `plugin.json`.
4. **New factors.** The seam with FIX-3165 was agreed today. FIX-3169 (Teammates on the
   `.flow-state/` layout) is filed under FIX-3151. #6282 is still open.
5. **Necessity.** At this size. The leaner version drops FIX-3174.
6. **Ergonomics.** A kit author writes `slot.keyed(schema, { files, read })`. A plugin author
   writes a folder and `plugin.json`. One surprise: a misnamed file is a report line (D3). The
   report prints at start, so it is seen.
7. **Concerns.** Code beside a convention (`workforce/blocks/*.ts`) had two possible paths:
   `fsdev gen` or the plugin bundle. **Folded:** plugin code has one path, the bundle (ER-7 and
   a seam below). `fsdev gen` stays for an app's own folder.

| Finding | Objective | Changes the approach? | Disposition |
|---|---|---|---|
| Plugin code had two paths | 7 | Yes | Folded: ER-7 and the seam row |
| FIX-3173 may be two issues | 3 | No | Recorded: split trigger above |
| Bundler must be FIX-3165's | 1 | No | Already a seam |

Since this analysis, FIX-3174 left the epic ([decided](#decided-3174)): the set is the leaner one
item 5 named, and item 3's fold no longer applies.

<a name="open"></a>
## Open

None.

<a name="decided-3174"></a><a name="open-3174"></a>
## Decided: `agents` and `claude` are separate kits, and FIX-3174 leaves the epic

> **Amended 2026-12-15:** the owner picked plugins over kits on FIX-3174's spec PR. FIX-3174 ships
> `agents-skills` and `claude-skills` as optional plugins that name their files through a
> `workingRoot` field in `plugin.json`; see [FIX-3174 D0](../../issues/FIX-3174/DECISIONS.md#d0).
> Where this page says "kits" for them, read "plugins". FIX-3174 still sits outside this epic.

The owner, 2026-12-10, relayed by the coordinator: "Agents/claude plugins are separate kits to
support them."

- **What it means:** `agents` and `claude` are kits of their own, not plugins this epic ships.
  Each declares the `.agents/` / `.claude/` file conventions as slots filled from files, with
  FIX-3171's `files` option. FIX-3174 leaves the epic: in Linear it has no parent, sits in
  Backlog, and is blocked only by FIX-3171.
- **What moves here:** the set is FIX-3171, FIX-3172, FIX-3173 and the closure, FIX-3175, which
  never waited on FIX-3174 and has no `.agents/` journey. No rule changes owner: ER-9 was already
  FIX-3173's, and ER-2's walk-fed skills readers hold either way. Nothing here changes
  FIX-3165's resolver for those folders; how those kits find them is their issue's.
- **The exposure is opt-in, and it is theirs:** `.agents/` and `.claude/` load only where one of
  those kits is installed. Trust is once and binds the folder, not its content
  ([A1](#decided-trust)). `.agents/` and `.claude/` are edited often, by agent tooling and in
  pull requests, so a prompt or hook pulled in later loads on the next start without asking.
  A1 (b) hashes only `trustedOnly` values, so it does not cover them: an accepted risk FIX-3174
  owns ([A1](#decided-trust), [#6339](https://github.com/fixpoint-labs/flow-state-dev/commit/c2f8a36c2f450a6735d9b4c507155848f74ab52f)).
  FIX-3174 is now the separate opt-in `agents` / `claude` kits; this epic does not own that risk.
- **What the owner accepted, and what is gated** (Gitar 4879447543): on 2026-12-10 the owner
  accepted A1 (b)'s risk split and the opt-in exposure (#6339), not the outcome for unhashed
  `.agents/` / `.claude/` content. **Ship gate:** before the `agents` / `claude` kits ship,
  FIX-3174's spec either binds that folder content (a content hash checked at load, or a
  re-prompt when it changes) or puts an explicit re-acceptance to the owner at its spec gate.
  The same gate is posted on FIX-3174 in Linear.
- **For those kits:** `.claude/skills` is a symlink to `.agents/skills` in this repo, and
  `openKitFolder` refuses a symlink root. One canonical root, `.agents/`, avoids it.
- **What was asked:** keep FIX-3174 in this epic, or drop it until a team asks (recommended:
  drop). The answer takes neither path: the support ships, as separate kits, outside this set.

## How it got here

- **Drafted (2026-12-10)** — from the owner's model, the EM's direction, and the seam with
  FIX-3165, which both epics agreed before the draft.
- **Analysis (2026-12-10)** — plugin code has one path, the bundle. Added to ER-7 and the seams.
- **Review round 1 (2026-12-10)** — the lead measure frozen and inclusive, with what it can lose
  and an early check on D1; the walk and declaration split by package; the report read from
  output with no terminal; a closure test on the real resolver. Dropping FIX-3174 is now open.
- **Answers folded (2026-12-10)** — FIX-3153 closes as superseded; the EM's calls on the round 1
  threads ([Decided in review](#decided-in-review-recorded-so-no-child-reopens-them)); trust
  recorded as A1, pending the owner.
- **Answers folded, round 3 (2026-12-10)** — installed plugins enabled by tree hash, so A1
  narrows to the repo's own `.flow-state/`; git remotes guarded; symlinks stay failures; the
  `directory` consumers listed, and its removal moved to FIX-3172, which moves the workforce
  kit; a host range in `plugin.json`; one settings shape; `kits/` left to FIX-3169.
- **Answers folded, round 4 (2026-12-10)** — `directory`'s removal in FIX-3172 confirmed; the
  seams match FIX-3165's pinned subpaths (#6320): `resolveScopes` and `kitSettings` from
  `./host`, `HOST_LIBRARIES` and `bundleEntry` from `./kit`, plugin settings under
  `plugins.<name>`.
- **Answers folded, round 5 (2026-12-10)** — A1 decided by the owner: a cloned repo's own
  `.flow-state/` is trusted once, on first open, with no re-ask; FIX-3165 holds the record and
  FIX-3171's walk enforces it (ER-3, the trust seam). #6320 approved at `dc64f4a`. Codex's
  finding that FIX-3174's folders lie outside the walk's roots is added to the FIX-3174 ask.
- **A1 wording corrected (2026-12-10)** — on Gitar's threads at `a66269c`, by the owner: ER-3,
  the A1 card and the trust seam now say the same thing. Only `kitSettings` reads an untrusted
  root; the walk skips its conventions, `plugins/*` and `kit/`. The A1 card names the residual
  risk: a trusted folder's later pulls load without asking. No hash re-prompt. ER-7 no longer
  says the repo root's trust binds bytes.
- **Who grants trust corrected (2026-12-10)** — by the EM, on the Architect's comment
  7597740308, to match FIX-3165's decided-trust at `c7b1f90`: the record is the host OS user's,
  principals cannot grant or revoke it, and `init` grants it only on confirmation or `--trust`.
  The trust seam and the A1 card no longer read as an automatic grant at `init`. A1 is
  otherwise unchanged.
- **Spec-set amendment (2026-12-10, #6326)** — an earlier fold kept FIX-3174 and made `.agents/`
  and `.claude/` extra walk roots. Reverted by the EM on the Architect's comment 7598203473:
  extra roots would fork FIX-3165's root-discovery seam. ER-2, ER-3 and ER-5 and the ownership
  figure are as merged in #6319. FIX-3174 is [open](#open-3174), its spec deferred, with the
  keep path running through FIX-3165's resolver. Citations only, no rule change: FIX-3165's
  links pinned to its merge commit `3f16e9d` (#6320), and an untrusted folder's command
  fields cited from FIX-3165's commands rule (since renamed `trustedOnly`) (ER-3, [A1](#decided-trust)).
- **Seam items from FIX-3165 (2026-12-10, #6328)** — `resolveScopes` takes `{ workingRoot,
  principal? }`, per FIX-3165's D8 (ER-3, the scope-resolver seam, the subpaths card). The EM's
  call: FIX-3173's schema generator marks host-command fields in `plugin.json` `config` with
  a marker for FIX-3180's settings page (the settings seam), since renamed
  `"x-fsd-trustedOnly": true`.
- **`trustedOnly`, pending (2026-12-10, FIX-3165's security review on #6328)** — FIX-3165 is
  renaming `hostCommand` to `trustedOnly` and widening it to identity (`user`), edited paths
  (`workdir`) and `harness`, in #6328 (FIX-3176/FIX-3180). Until it lands, ER-3 and the trust and
  settings seams word it as pending, A1 keeps the merged rule, and FIX-3173 names the
  `"x-fsd-trustedOnly"` marker conditionally. The spec-set gate is held until #6328 carries both
  the marker and the enable record. *Superseded by Amendment 1 (#6328 merged at `296060a`).*
- **Seam addition from FIX-3165 (2026-12-10, #6328)** — the plugin enable lives in FIX-3165's
  `~/.flow-state/trust.json` beside folder trust, through FIX-3176's `enablePlugin` and
  `readEnables` (the plugin-enable seam). Teammates' host path corrected to
  `packages/teammates/host.mts` (the consumers table, the Teammates seam).
- **Cursor's review 6287224400 (2026-12-10)** — ER-2 says every slot reader is walk-fed, the
  skills readers included, independent of FIX-3174 (thread 4878337920). ER-3's tail about
  hand-built test arrays removed (thread 4878337954). The FIX-3174 entry notes the
  `.claude/skills` symlink for a revival.
- **The Architect's comment 7598637331 (2026-12-10)** — ER-9 moves to FIX-3173, with FIX-3174 a
  user, so no rule's only owner could leave the epic (the table and the ownership figure). The
  enable seam reads "agreed with FIX-3165; lands in #6328 (FIX-3176 D1), pending".
  *Superseded by Amendment 1 (#6328 merged at `296060a`).*
- **Gitar's thread 4878351720 (2026-12-10)** — ER-3 states that the gate fails closed: no trust
  answer means no folder scope is trusted, and only the user scope is open by default. FIX-3171
  tests the omitted case.
- **Amendment 1 (2026-12-10, after #6328 merged at `296060a`)** — three calls from FIX-3165,
  folded. FIX-3173 owns the `add`, `pack` and `share` commands; FIX-3181's `createAppCli` mounts
  them, and their code exports from `./host`, never a `./plugins` subpath (FIX-3165 D2) (the
  plugin-commands seam, formerly "The CLI"). The enable record and `trustedOnly` are merged, so
  ER-3, A1 and the settings, enable and trust seams cite them at `296060a`; A1's rule is
  unchanged. `enablePlugin` throws on an untrusted folder, so `add` into a repo's
  `.flow-state/plugins/` needs `init` first (the enable seam). From Cursor's security review
  6287348746 on #6326: a neighbour a reader asks for by path is confined like a pattern match
  (ER-3, FIX-3171), and the closure proves a second principal's user scope is not loaded
  (FIX-3175). FIX-3174 stays open. *The mount superseded by Amendment 4 (2026-12-11).*
- **Amendment 1, review round 1 (#6329; Cursor 6287493434, Gitar)** — wording only. Earlier
  "pending #6328" entries marked superseded; the marker named once (the TypeScript helper
  `trustedOnly`, the JSON Schema key `"x-fsd-trustedOnly": true`); `createAppCli` is the FIX-3165
  epic's, built in FIX-3181, which mounts FIX-3173's commands, with FIX-3165's matching row in
  #6330, pending merge; ER-3's neighbour rule points at FIX-3171 D1.
  *The mount superseded by Amendment 4 (2026-12-11).*
- **Amendment 2 (2026-12-10)** — the owner on FIX-3174: `agents` and `claude` are separate
  kits, and FIX-3174 leaves the epic ([decided](#decided-3174)). Open is now none. The set table,
  the dependency graph, the box and ownership figures, ER-2, ER-4, ER-9, the seams and the Adds
  table drop it as a child; D1 counts three children. No other decision changes.
  After #6339 merged at `c2f8a36`: its A1 (b) links pinned to that commit, and Gitar's
  finding 4879447543 folded as FIX-3174's ship gate in the decided card.
- **Amendment 3 (2026-12-10)** — the EM, on the Architect's comment 7604337569 on #6341: the
  plugin `hooks/` reader had no owner ([decided](#decided-hooks-reader)). FIX-3171 owns it, in a
  follow-up PR after #6342; FIX-3173 uses it. ER-5 covers a file-sourced fill for a hook no flow
  declares, the `slot.*` seam and the Reuse line name the owner, and the closure gains leg d.
  FIX-3185 joins the set table, the dependency graph and the closure's blockers. The box figure
  now lists `slot.hooks`. The ownership figure is unchanged: FIX-3185 owns and uses no rule, and
  ER-5 stays FIX-3171's. No other decision changes.
- **Amendment 4 (2026-12-11)** — FIX-3181 merged with no way to mount a command, so FIX-3173
  took the mount in a second PR: `createAppCli({ commands })`, the one mount, used by `add`,
  `pack` and `share` and by apps such as Teammates (`serve`, `hash-password`). FIX-3173 also
  owns `createAppCli({ gitRepository })`, from FIX-3151 through FIX-3165. The plugin-commands
  seam, the What-stays line, the Reuse row and the box figure say so. No other decision changes.
