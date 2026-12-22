# FIX-3165 · Decisions

[Spec](SPEC.md) · **Decisions**

The owner's decisions of 2026-12-10 (kit and plugin as two nouns, UI slots as a kit, config per
app, data in `.flow-state/data/<app>/`) and of 2026-12-13 ([keys per install](#keys-per-install),
which replaces 2026-12-12's per-app wording) are inputs, not cards.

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
  E --> D6["D6 · run files guarded by the host's info/exclude and both checks"]
  D6 -.->|"rejected"| X6["data/.gitignore as the guard"]
  E --> D7["D7 · keys · the user file outranks the folder · discovered env files only fill"]
  D7 -.->|"rejected"| X7["the folder .env above the user file"]
  E --> D8["D8 · user-scope settings per principal on a shared host"]
  D8 -.->|"rejected"| X8["one ~/.flow-state for the process"]
  E --> A1["Decided · A1 · a folder is trusted once, by path"]
  A1 --> Q1["Decided · A1 b · a changed trustedOnly hash holds those fields until re-confirmed"]
  Q1 -.->|"rejected"| QX["keep A1 as merged · re-prompt on any change"]
  E --> K1["Decided · keys per install"]
  K1 -.->|"rejected"| KX["keys per principal"]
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
| **Locks in** | `ask/` and `replies/` under `<checkout>/.flow-state/data/harness-manager/`. What keeps them out of a commit is [D6](#d6), not `data/.gitignore`. No target repository needs a `.gitignore` line |

**What would change my mind:** every harness able to write outside its `cwd` without extra configuration.

![D3, where a coding run's question and reply files live. Chosen: in the checkout under .flow-state/data/harness-manager. Instead of: the checkout's git dir. Decides it: whether the run can write there. A worktree's git dir is outside the checkout, so the write is denied and the question is lost while the run reports success. Price: the files stay out of a commit only through a rule the host writes, D6. Locks in: no .gitignore line in target repositories. Flips if every harness can write outside its cwd](figures/d3-run-files.svg)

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

<a name="d6"></a>
## D6 · The run files are guarded by a host-written `info/exclude` and both halves of `ignoredProblem`

| | |
|---|---|
| **Instead of** | `data/.gitignore` as the guard, with `IgnoredDirectory` extended to accept a host-written rule (round 1) |
| **Because** | The run can delete an untracked `data/.gitignore`, then `git add -A` stages its question and drafts with no `.gitignore` diff. `checkoutGitDirs` (`workspace/src/checkout-git-dirs.ts`) grants the run its worktree admin dir, `objects` and its branch's ref folders, never the common dir, so a Codex run can't write the common dir's `info/exclude`. Cursor, and Claude Code where `.git` sits inside the checkout, can; the settlement refusal holds whatever the harness |
| **Locks in** | Before provisioning, the host writes `/.flow-state/data/harness-manager/` into the common git dir's `info/exclude`. `ignoredProblem` (`workspace/src/worktree.ts`) runs unchanged on `ask/` and on `replies/`: tracked paths refused through `git ls-files`, then `git check-ignore -q --no-index` required. The tracked-`\d+-\d+.md` refusal (`isAskMarkerPath`) carries over to the new `ask/`; reply drafts get the same refusal for any tracked file under `replies/`. `data/.gitignore` stays as a convenience, never the guard. `checkRepository` counts the rule the host will write; a clone checkout gets it in its own `.git/info/exclude`, read-only to a Codex run (`codex/src/access.ts`). FIX-3177 owns the guard: it writes the `info/exclude` rule before provisioning and again before each git command the host runs, keeps `ignoredProblem` and the tracked-file refusal on `ask/` and `replies/`, and refuses at settlement any branch whose diff against its base touches `.flow-state/`, whatever the ignore state. Added by the spec set: Cursor and Claude Code can write `info/exclude` when the git dir is reachable, so the settlement check holds whatever the harness |

**What would change my mind:** the host making the git dir unwritable to every harness; then `info/exclude` alone is the guard. (Round 1 of the spec set found Cursor and Claude Code can write it, which fired this card's first flip; the settlement refusal is the answer.)

![D6, what keeps a coding run's question and replies out of a commit. Chosen: the host writes the ignore rule into the common git dir's info/exclude before each git command, both halves of ignoredProblem stay, and settlement refuses a branch whose diff touches .flow-state. Instead of: data/.gitignore as the guard. Decides it: whether the run can get them committed. Settlement refuses it whatever the ignore state, but a run can delete an untracked data/.gitignore and stage both channels. Second row: a tracked 1-1.md the repository ships is refused, where the gitignore would let it be read and posted. Price: the host writes a line into the operator's repository's info/exclude. Locks in: ignoredProblem unchanged on ask and replies. Flips if a harness can write the common git dir](figures/d6-run-file-guard.svg)

It comes down to whether the run can get them committed: settlement refuses the branch, whatever it did to the ignore rules.

<a name="d7"></a>
## D7 · Keys: the user file outranks the folder, and a discovered env file only fills

*Amended 2026-12-13: [keys per install](#keys-per-install). No user file is read for keys any more,
so this card's "user file first" half no longer holds: the order is the process environment,
`--dotenv`, then the install's `.flow-state/.env` and the `.env.local` walk-up. The rest stands: a
discovered file is read only once trusted, fills only unset names, and never sets a
`FOLDER_ENV_REFUSED` name. The figure shows the card as decided.*

| | |
|---|---|
| **Instead of** | The folder `.env` above `~/.flow-state/.env` (round 1), so a repository could replace the person's key |
| **Because** | `applyEnvFile` (`fsdev/src/load-env.ts`) writes `process.env` and never overwrites a set name, so the first file read wins. A cloned `.env` read first sets `OPENAI_API_KEY`, which `createModelResolver` hands to the provider as its only option (`factory({ apiKey })`), and `https_proxy`, which `HARNESS_BASE_PASS` (`core/src/helpers/harness-env.ts`) passes to every child, git remotes included. fsdev's `loadEnvFiles` (called from `resolve-runtime.ts`) also walks `.env.local` up from the working directory, a second source a repository controls |
| **Locks in** | `readKeys`, highest first: the process environment, fsdev's `--dotenv` files, the user `.env`, then the discovered files: the folder `.env`, then (under fsdev only) the `.env.local` walk-up. A discovered file is any env file found by searching rather than named by the operator. None is read until the folder is trusted ([A1](#decided-trust)), each fills only names still unset, and none sets a `FOLDER_ENV_REFUSED` name ([contract](#the-contract-fix-3169-and-fix-3166-build-against)); a refused name is skipped and reported with its file. The process environment and `--dotenv` are the operator's explicit choices and stay unrestricted. FIX-3176's `readKeys` is the one loader that applies this (ER-3) |

**What would change my mind:** teams routinely needing a per-repository key that differs from their own; then a trusted folder may outrank the user file for names off the deny-list.

![D7, the order keys are read in. Chosen: the process, --dotenv, the user file, then the folder file, which only fills unset names and never sets any name in FOLDER_ENV_REFUSED (packages/app/src/keys.ts). Instead of: the folder file above the user file. Decides it: whether a cloned .env replaces the person's key or proxy. Above the user file, its OPENAI_API_KEY and https_proxy win, so prompts go out under another key and every child, git included, uses its proxy. Price: a folder can't override a user key; a per-repository key goes through --dotenv or the shell. Locks in: the named deny-list in the contract, for the folder file and the .env.local walk-up alike. Flips if teams routinely need a per-repository key](figures/d7-key-precedence.svg)

*The figure shows the original two refused classes, proxies and base URLs; the shipped list (#6383) is wider, as the [contract](#the-contract-fix-3169-and-fix-3166-build-against) says.*

It comes down to a cloned env file, in `.flow-state/` or a `.env.local`: unrestricted, its key and proxy win.

<a name="d8"></a>
## D8 · On a host that serves more than one principal, user-scope settings are per principal

*Amended 2026-12-12: settings only. Keys are per install ([the owner's decision of 2026-12-13](#keys-per-install), replacing 2026-12-12's per-app wording).*

| | |
|---|---|
| **Instead of** | One `~/.flow-state/` for the process, as round 1's `resolveScopes` and `kitSettings` read it |
| **Because** | Neither took a principal, so on a server the second user reads the first's settings, and a user-scope `write` replaces them |
| **Locks in** | A single-user install keeps `~/.flow-state/`. A host declared multi-principal resolves the user scope to `~/.flow-state/principals/<tenant>/<org>/<user>/`, each segment from `scopeFolder`'s encoder (`workspace/src/segments.ts`, absence tagged). `scopeFolder`'s own user scope keys on the user alone, so FIX-3176 adds the tenant- and org-keyed path beside it rather than calling it. `resolveScopes` and `kitSettings` take the principal; a multi-principal host that omits it throws, never falls back. The principal comes from the verified identity (BP-031). An anonymous request gets no user scope. The per-principal directory holds settings only. The user scope is not read for keys on any host: keys are per install ([keys per install](#keys-per-install)), and `writeKey` to the user scope refuses by name. Folder trust stays in the host OS user's `~/.flow-state/` ([A1](#decided-trust)). Leg d reads settings and data |
| **Open with the owner** | Whether per-principal settings stay at all. They stay until he decides; if they go, this card and ER-11 go with them ([keys per install](#keys-per-install)). Tracked as [FIX-3254](https://linear.app/fixpoint-labs/issue/FIX-3254) since the wrap |

**What would change my mind:** no host ever serving more than one principal from one process; then the principal is dead weight on every call.

![D8, where user-scope settings live on a server; model keys are per install, not here. Chosen: a directory per principal, encoded as scopeFolder encodes, on a host that serves more than one principal; a single-user install keeps ~/.flow-state. Instead of: one ~/.flow-state for the whole process. Decides it: whether a second principal reads the first's settings. With one directory it does, and its write replaces them. Price: every read and write takes the principal, and a multi-principal host that omits it throws. Tie: a single-user install keeps ~/.flow-state either way. Locks in: leg d reads settings and data; keys are the install's. Flips if no host ever serves more than one principal](figures/d8-user-scope.svg)

It comes down to a second principal: with one directory, it reads and replaces the first's settings.

## Who owns what

![Who owns what: eleven rules across FIX-3176 to FIX-3182; each rule has exactly one owner, and the other cells say who uses it](figures/ownership.svg)

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | `.flow-state` is spelled only in `@flow-state-dev/core/flow-state-dir`, `resolveScopes` and `dataDir` | FIX-3176 · 3177, 3178, 3181 use | FIX-3177's repository check |
| ER-2 | Only `data/` and `.env` stay out of git: `dataDir` writes `data/.gitignore` = `*`, `init` a folder `.gitignore` of `.env`. A convenience: what guards run files is [D6](#d6) | FIX-3176 · 3177, 3181 use | Closure legs a, c |
| ER-3 | Keys never go in `settings.json`; one loader reads every `.env`, in the contract's precedence. A discovered env file (the folder `.env`, the `.env.local` walk-up) is read only once the folder is trusted, only fills, and never sets a `FOLDER_ENV_REFUSED` name; `--dotenv` and the process environment stay unrestricted ([D7](#d7)); the process environment is `launchEnv`, snapshotted before any env file is read, and the loader never assigns `process.env` (FIX-3176 D2) | FIX-3176 · 3180, 3181 use | A repository check for a second parser; a unit test per refused name; the closure: an `https_proxy` in a checkout's `.env.local` is refused |
| ER-4 | `.fsdev/` is refused by name and nothing writes it (BP-034) | FIX-3177 · FIX-3169 applies it | The closure's controls |
| ER-5 | One app host and one restart parent (`dev-watch`'s), restarting on a file change and on exit 75 (FIX-3151 D7) | FIX-3181 · 3179 uses | The closure |
| ER-6 | A UI slot is a keyed kit slot ([D4](#d4)); one bundler, leaving out `HOST_LIBRARIES` | FIX-3178 · 3179 uses | FIX-3179's, FIX-3166's spec reviews |
| ER-7 | A coined name enters the glossary in its PR; settings scopes are not state scopes | FIX-3176 · 3178 uses | PR checks |
| ER-8 | Settings are declared one way, a kit's `config`, through `kitSettings` ([D5](#d5)) | FIX-3176 · 3180, 3181 use | Closure legs a, b |
| ER-9 | `data/<app>/` is a root only: per-principal paths under it come from `scopeFolder` (`workspace/src/segments.ts`) or `checkoutPathFor` (`harness-manager/src/workspace.ts`), tenant, org and user kept. **Known gap at the wrap:** `scopeFolder`'s user and org scopes key on the id alone, so they break this rule. The fix is [FIX-3247](https://linear.app/fixpoint-labs/issue/FIX-3247), owner-deferred on 2026-12-15. The rule's text is unchanged | FIX-3177 | Closure leg d, through `principalFolder`. It never reached `scopeFolder` (FIX-3247) |
| ER-10 | A plugin's page reads only `plugin.json` → `config`, never its code; fields from `analyzeResumeSchema`; values under `plugins.<name>` | FIX-3180 | The closure |
| ER-11 | On a multi-principal host user-scope settings are per principal, from the verified identity; no settings call falls back to `~/.flow-state/`. Keys are the install's, never a principal's ([D8](#d8), [keys per install](#keys-per-install)) | FIX-3176 · 3180, 3181 use | Closure leg d |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| Scopes, plugin settings, UI slot, bundler | This epic and FIX-3166 (FIX-3171, FIX-3173) | **Confirmed by both, 2026-12-10.** FIX-3166 expands each scope's `plugins/` through `kit-folder`'s `openRoot`; `data/` is ours. `plugin.json` → `config` is generated from the carried kit's zod `config`, whose values `kitSettings(kit, { key: "plugins.<name>" })` reads. Plugin `ui/` fills use FIX-3166's `files`. The install report is FIX-3166's. FIX-3173 calls `bundleEntry` with `node` |
| Teammates on `.flow-state/` | This epic and FIX-3169 (FIX-3151) | **Acknowledged by FIX-3151, 2026-12-10.** Whichever of FIX-3169 and FIX-3179 merges first declares the `teammates` kit ([D5](#d5)), and the second rebases onto it. FIX-3169 owns its `config`; FIX-3179 owns its slots and the `teammatesSidebar` kit that fills them with the built-in tabs. FIX-3169 reads `TEAMMATES_ALLOW_HTTP` and `TEAMMATES_SECURE_COOKIE` from `launchEnv` (FIX-3176 D2) and deletes #6322's snapshot. It later deletes `teammates-admin` and moves Settings onto the app kit's admin flow. FIX-3169 swaps onto the kit's APIs and CLI, deletes its copy, and refuses its old layout by name. FIX-3176 and FIX-3181 block it; it blocks the closure |
| Goals and labs | FIX-3177 and FIX-3170 (FIX-3151) | Both edit them: FIX-3177 their `.fsdev` spellings, FIX-3170 this repository's `.flow-state/` and the goals move. The second to merge rebases; FIX-3177 moves no goal |
| Settings screen, restart | FIX-3180, 3181 and FIX-3154 | FIX-3154's screen mounts FIX-3180's page; its restart exits 75 to the kit's parent |
| The app kit's admin flow | FIX-3180, FIX-3181, FIX-3154 and FIX-3169 (FIX-3151) | **Accepted by FIX-3151, 2026-12-10.** FIX-3151 D7's operator-only `teammates-admin` flow, extended into the app kit's. FIX-3180 owns its view of each enabled plugin's `plugin.json` → `config`, its settings and key actions, the last failed start and the `changed` flag; FIX-3181 mounts it and owns the restart (exit 75). Re-owned 2026-12-12 ([Decided in review](#decided-in-review)). A save never grants trust: a folder-scope save that sets a `trustedOnly` field answers `needsInit`. Every view and action is refused unless the principal is the folder's operator. FIX-3154 reuses it, and FIX-3169 later deletes `teammates-admin` |
| One allow file | FIX-3176 and FIX-3166 (FIX-3171, FIX-3173) | **Confirmed by both, 2026-12-10.** `~/.flow-state/trust.json`, keyed by real path: `{ trusted?, grantedAt?, trustedOnlyHash?: { <settings key>: hash }, plugins: { <name>: { hash, enabledAt } } }` (`trustedOnlyHash` added by [A1 (b)](#decided-trust), #6339; a hash per kit's settings key, as #6331 shipped). FIX-3176 exports `resolveTrust`, `grantTrust`, `enablePlugin` (FIX-3173's `add` calls it) and `readEnables` (FIX-3171's walk). One lock; temp file then rename. FIX-3166 moves to `resolveScopes({ workingRoot, principal? })` |
| Plugin commands | FIX-3181 and FIX-3166 (FIX-3173) | **Confirmed by both, 2026-12-10**, with FIX-3181's command registration mounting `add`, `pack` and `share`; *superseded by the 2026-12-11 amendment* ([below](#decided-in-review-recorded-so-no-child-reopens-them)). FIX-3181 hosts `createAppCli`; FIX-3173 owns its one mount, `createAppCli({ commands })`, through which `add`, `pack` and `share` are mounted, and `createAppCli({ gitRepository })`. FIX-3173 owns what they do. FIX-3173's host-side code is exported from `./host` (folder `src/host/plugins/`); there is no new subpath, so D2's `./kit`, `./host`, `./react` stand |
| Glossary | ER-7 and FIX-3166 | FIX-3166 owns *Kit* and *Plugin*; this set adds *App kit*, *UI slot*, *working root*, the scopes |

## The contract FIX-3169 and FIX-3166 build against

Every export names its subpath; a child's spec may refine a type, not a name or a subpath.
`./host` holds the runtime readers of the folder; `./kit` holds the build-time and declaration
exports, which a plugin build imports and a running host doesn't. `./react` is unchanged.

From `@flow-state-dev/app/host`, built by FIX-3176: `resolveScopes`, `dataDir`, `kitSettings`,
`readKeys`, `writeKey`, `FOLDER_ENV_REFUSED`, and the trust record's reader and its one
writer, the person's confirmation ([A1](#decided-trust)).

```ts
type SettingsScope = "user" | "folder";

/** Who a read is for, from the verified identity (BP-031). Omitted only on a single-user install (D8). */
interface SettingsPrincipal { tenantId?: string; orgId?: string; userId: string }
/** Whether this folder is in the trust record, bound to its path (A1). `confirmed`, by settings key:
 *  whether that kit's `trustedOnly` values still hash to what `grantTrust` recorded for its key (A1 (b)). */
type FolderTrust = { trusted: boolean; confirmed?: Readonly<Record<string, boolean>> };
// `trustedOnlyHash` is a map, one hash per settings key. A key with no recorded hash, a trusted
// record with no `trustedOnlyHash` included, is not confirmed (fails closed); `grantTrust` always
// writes each kit's hash, the empty set's included. A missing field's rule, not a migration (BP-034).
interface Where { workingRoot: string; principal?: SettingsPrincipal }
interface ReadFrom extends Where { trust: FolderTrust }

/** Reads the record for this folder and hashes each kit's folder-scope `trustedOnly` values. */
function resolveTrust(workingRoot: string, kits: readonly KitWithConfig[]): Promise<FolderTrust>;
/** The one writer, called only by `init` after confirmation: records trust and, per kit's settings
 *  key, the hash of the `trustedOnly` values it showed the operator. */
function grantTrust(workingRoot: string, kits: readonly KitWithConfig[]): Promise<void>;
type KitWithConfig = { readonly kitName: string; readonly configSchema: z.ZodTypeAny };

/** The user scope, then `<workingRoot>/.flow-state/`. User: `~/.flow-state/`, or the principal's
 *  directory on a multi-principal host, which throws when `principal` is missing. */
function resolveScopes(where: Where): { path: string; scope: SettingsScope }[];
/** `<workingRoot>/.flow-state/data/<app>/`, a root only (ER-9); creating `data/` writes its `.gitignore`. */
function dataDir(workingRoot: string, app: string): string;

/** A kit's settings: its `config` schema, at `settings.json` → `key` (default `kit.kitName`). */
function kitSettings<C extends z.ZodTypeAny>(
  kit: { readonly kitName: string; readonly configSchema: C },
  options?: { key?: string },
): KitSettings<C>;
interface KitSettings<C extends z.ZodTypeAny> {
  /** The user file's value, then the folder's over it, validated. On an untrusted folder, or for a
   *  kit not `confirmed`, every `trustedOnly` field keeps the user file's value or the default,
   *  never the folder's. */
  read(from: ReadFrom): Promise<z.output<C>>;
  /** One scope's own value, unmerged, for a screen that edits it. */
  readScope(from: ReadFrom, scope: SettingsScope): Promise<z.input<C> | undefined>;
  /** Validate, then replace that key in that scope's file atomically; other keys kept. A
   *  `"folder"` write to an untrusted folder throws, naming it. A write never records trust. */
  write(from: ReadFrom, scope: SettingsScope, value: z.input<C>): Promise<void>;
}

/** Keys, from the one `.env` loader. Highest first: the process environment, fsdev's `--dotenv`
 *  paths, the install's `.flow-state/.env` (keys are per install: no user `.env` is read for keys), then (under fsdev only) the `.env.local`
 *  walk-up. A set variable is never overwritten. A discovered file (the folder `.env`, the walk-up)
 *  is read only when `trust` is trusted, fills only names still unset, and never sets a
 *  `FOLDER_ENV_REFUSED` name (D7). `--dotenv` paths and the process environment are unrestricted.
 *  The process environment is `launchEnv`, a snapshot taken before any env file is read; this never
 *  assigns `process.env`. `refused` names each skipped name with its file (FIX-3176). */
function readKeys(from: ReadFrom, options?: { dotenv?: readonly string[]; walkUp?: boolean }):
  Promise<{ keys: Readonly<Record<string, string>>; refused: readonly { name: string; file: string }[] }>;
/** Set or remove (`null`) one key in the install's `.env`, mode 0600. Untrusted `"folder"`: throws, as `write`.
 *  `"user"`: throws on every host, naming the install's file, as keys are per install. */
function writeKey(from: ReadFrom, scope: SettingsScope, name: string, value: string | null): Promise<void>;

/** Never set from a discovered env file, compared case-insensitively: any name that steers what a
 *  child process loads, runs or reads its config from. Proxies and provider base URLs, and also
 *  certificates, home and config directories, the programs git runs, shell start-up files and
 *  language loaders. The list is `packages/app/src/keys.ts` (#6383, FIX-3200). */
const FOLDER_ENV_REFUSED: {
  /** The proxy names (`PROXY_ENV_NAMES`), `NODE_OPTIONS`, `HOME`, `CODEX_HOME`, `EDITOR`, `BASH_ENV`, `PYTHONPATH`, … */
  readonly names: readonly string[];
  /** Every provider's base URL, and every `LD_`, `DYLD_`, `GIT_`, `npm_config_` and `COREPACK_` name. */
  readonly pattern: RegExp; // /_(BASE_URL|API_BASE)$|^(LD|DYLD|GIT|NPM_CONFIG|COREPACK)_/i
};
```

From `@flow-state-dev/app/kit`, built by FIX-3178, for FIX-3173: `HOST_LIBRARIES`, `bundleEntry`;
`trustedOnly` is FIX-3176's.

```ts
/** Marks a config field the host acts on with authority: a command it spawns, an identity, a path
 *  it edits, the harness it runs. Never read from an untrusted folder. JSON Schema: `"x-fsd-trustedOnly": true`. */
function trustedOnly<S extends z.ZodTypeAny>(schema: S): S;
/** React, React DOM, zod, `@flow-state-dev/*`: supplied by the host, never bundled. */
const HOST_LIBRARIES: readonly string[];
/** esbuild one entry, `HOST_LIBRARIES` external. Never throws for the entry's own code. */
function bundleEntry(options: { entry: string; platform: "browser" | "node"; outDir: string }):
  Promise<{ ok: true; files: readonly string[]; hash: string } | { ok: false; error: string }>;
```

An app's own environment overrides (`TEAMMATES_*`) stay the app's, over `read`. A file that
doesn't validate throws naming its path and every problem. A field the host acts on with
authority is never applied from an untrusted folder: every command, identity, edited path and
harness choice is declared with `trustedOnly`, and a repository check finds no spawn of a config value that isn't.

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
- **Round 2, on fa25198a:** [Cursor's security review](https://github.com/fixpoint-labs/flow-state-dev/pull/6320#pullrequestreview-6286373947),
  four findings, each verified against the code. Folded as [D6](#d6) (the run-file guard),
  [D7](#d7) (key precedence and the deny-list), [D8](#d8) (per-principal user scope) and, under
  [A1](#decided-trust), the commands rule (`trustedOnly`). Corrected: round 1 said
  `IgnoredDirectory` reads the last commit's `.gitignore`; that is `checkRepository`'s pre-check,
  and `ignoredProblem` itself is `git ls-files` plus `git check-ignore`.
- **The spec set (#6328), 2026-12-10, after its round 1:** the `teammates` kit is declared by
  whichever of FIX-3169 and FIX-3179 merges first, the second rebasing; the built-in tabs are a
  `teammatesSidebar` kit's fills. `processEnvOnly` was proposed and withdrawn: the host passes
  `launchEnv` instead (FIX-3176 D2). `readKeys` returns `refused`. `hostCommand` became
  `trustedOnly` and covers identity, edited paths and the harness too (Cursor's security review
  6287220909). D6 gained a settlement refusal; leg d checks each model call's key. The admin flow
  and the one allow file are seams, acknowledged by FIX-3151 and FIX-3166.
- **A1 reopened and answered (b), the owner, 2026-12-10; joint amendment #6339 with FIX-3166.**
  The trust record gains `trustedOnlyHash`; `resolveTrust` reports `trustedOnlyChanged`
  (superseded 2026-12-12: per-key `confirmed`);
  `grantTrust` records the hash it showed. Recorded in [A1](#decided-trust) with its accepted
  risk; FIX-3176 D1 and its goal check, FIX-3181's `init` and FIX-3166's A1 and ER-3 follow.
- **Amendment, 2026-12-11 (FIX-3173's second PR, #6359):** FIX-3181 merged with no way to mount
  a command, so FIX-3173 took the mount. FIX-3181 hosts `createAppCli`; FIX-3173 owns its one
  mount, `createAppCli({ commands })`, used by `add`, `pack` and `share` and by apps such as
  Teammates (`serve`, `hash-password`), and `createAppCli({ gitRepository })`, from FIX-3151.
  The plugin-commands seam says so; its 2026-12-10 confirmation is kept, marked superseded.
- **Amendment, 2026-12-12: what the children shipped, recorded.** No direction changes, except
  that the closure's refused-name check now covers every `FOLDER_ENV_REFUSED` name (EM call).
  `trustedOnlyHash` is a map by settings key and `resolveTrust` reports `confirmed` per key, not
  one `trustedOnlyChanged` (FIX-3176, #6331). `init` is `grantTrust`'s only caller; an admin save
  that sets a `trustedOnly` field answers `needsInit` (the product owner; FIX-3180, #6358).
  On 2026-12-12, for FIX-3169's condition (c), FIX-3151 accepts FIX-3180 (#6358, `host/server/last-failure.ts`) as owner of `last-failure.json` and the `changed` flag, replacing FIX-3181, which keeps only the restart (exit 75). `FOLDER_ENV_REFUSED`
  covers every name that steers what a child loads, runs or reads config from (FIX-3200, #6383).
  The children's own records: FIX-3178 (`buildUiFills`' third argument, a CSS debt line), FIX-3179
  (`uiSlotValueWith`, `UiFill`, the fold's key), FIX-3181 (no plugin commands mounted; a debt line
  for evaluators on a multi-principal host). The debt lines are FIX-3203 and FIX-3204. FIX-3176's
  owner ask (does fsdev read an untrusted `.env.local`?) was answered (a) on 2026-12-12, as #6331 built it (FIX-3176 D3).
- **At the wrap, 2026-12-15** ([the wrap](SPEC.md#wrapped)). The closure (#6478)
  found that `scopeFolder`'s user and org scopes key on the id alone, against [ER-9](#who-owns-what).
  The owner deferred the fix, [FIX-3247](https://linear.app/fixpoint-labs/issue/FIX-3247), and moved it out of the epic. ER-9 is marked
  with the gap and its text is unchanged: narrowing it would change direction. FIX-3198's D1 and
  D2 are the owner's sign-in rules ([#6403](https://github.com/fixpoint-labs/flow-state-dev/pull/6403)).
- **Amendment, 2026-12-13: keys per install** ([the owner's decision](#keys-per-install)). It
  replaces the per-app wording below; [FIX-3230](https://linear.app/fixpoint-labs/issue/FIX-3230)
  builds it, D7's user-file half and the user-scope key paths go, and FIX-3182's leg d checks it.
- **Amendment, 2026-12-12: model keys are per app** (now [keys per install](#keys-per-install)). D8,
  ER-11 and the contract's key functions narrow to settings; the per-principal key code that
  FIX-3181 shipped is removed by FIX-3212, into which FIX-3204 folds. The epic-wide control
  "today's `main`: every leg fails" is replaced by FIX-3182's per-leg controls, because leg b's
  checks already pass on `main`.

<a name="decided-trust"></a><a name="a1"></a>
## Decided: folder trust (A1, owner 2026-12-10; (b) added 2026-12-10)

The owner's answer, recorded in [#6319's A1](https://github.com/fixpoint-labs/flow-state-dev/blob/epic/FIX-3166-plugins/specs/epics/FIX-3166/DECISIONS.md#decided-trust); an input here, not a card.

- **Trust binds the folder, not all of its content.** A folder is trusted once, by path; a later
  `git pull` loads without asking, except for the `trustedOnly` values (below). Installed
  `plugins/*` are hash-bound by their own tree, and that is FIX-3166's. FIX-3176 owns the record's
  reader, and FIX-3171's walk enforces it.
- **Trust belongs to the host process, not a principal** (EM call, 2026-12-10). The folder's code
  and host-spawned commands run as the host's OS user, so the record lives in that user's
  `~/.flow-state/`, never a principal's directory, on single-user and multi-principal hosts alike.
  Principals can neither grant nor revoke it ([D8](#d8)).
- **Trust is granted only by explicit confirmation.** Nothing records it as a side effect: a
  folder-scope `write` or `writeKey` never does, and on an untrusted folder it throws rather than
  writing. `init` is a confirmation: on a terminal it asks the operator; non-interactively it
  needs `--trust`, and without it leaves the folder untrusted. Nothing else grants trust.
- **An untrusted folder has one reader: `kitSettings` reads its `settings.json`.** Conventions,
  `plugins/*`, `kit/`, the folder `.env` and the `.env.local` walk-up ([D7](#d7)) and anything the
  host spawns are skipped until trust. A field the host acts on with authority (`setup`, `checks`,
  and since the spec set also `user`, `workdir` and `harness`) is never applied untrusted: it is
  declared with `trustedOnly`, and `read` takes it from the user file or the default. Stricter than
  the owner's wording, not a change of direction.
- **A changed `trustedOnly` value is held until confirmed again** (the owner, answering the
  reopened A1 with (b), 2026-12-10; #6339). `grantTrust` records `trustedOnlyHash`, a hash of the
  folder's `trustedOnly` values it showed the operator. `resolveTrust` recomputes it and reports a kit
  not `confirmed` on a mismatch (the hash is kept per kit's settings key). For that kit, every
  `trustedOnly` field is read as on an untrusted folder: the user file's value or the default, never the folder's. Everything else
  trust opens stays open. Confirmation is still explicit only: `init`'s prompt or `--trust`, which
  records the new hash; `init` is `grantTrust`'s only caller. Other settings edits never prompt,
  and an admin save that sets a `trustedOnly` field answers `needsInit` instead of granting trust
  (the product owner, recorded 2026-12-12). This closes the residual risk the
  merged A1 carried, where a pulled commit or an agent's write changed `setup` and it ran unasked.
- **Accepted risk: (b) fingerprints only the `trustedOnly` values.** Other content pulled into an
  already-trusted folder still loads on the next start without a prompt. Two owners revisit it:
  - **(i) [FIX-3166](https://linear.app/fixpoint-labs/issue/FIX-3166), for what its walk loads.**
    Inside an enabled `plugins/<name>`, the tree hash from `enablePlugin` covers every file of the
    tree (worker and skill text, hooks, `kit/bundle.mjs`), and the walk checks it at load: a
    changed tree is "not enabled" and nothing in it is read (FIX-3166 ER-3, FIX-3171's
    `treeHash`). FIX-3166 also owns everything in a trusted root that neither hash covers,
    including the root's own conventions and `kit/` (worker and skill text, hooks, bundles placed
    directly in the repo's `.flow-state/`).
  - **(ii) [FIX-3174](https://linear.app/fixpoint-labs/issue/FIX-3174)** owns only the opt-in
    `.agents/` and `.claude/` kits, if they ship.

<a name="keys-per-install"></a><a name="keys-per-app"></a>
## Decided: keys per install (owner, 2026-12-13)

The product owner's decision of 2026-12-13, not an engineering call; an input here, not a card. It
replaces the per-app wording of 2026-12-12 (below). Verbatim: "yes, do one key file per install
and file BYOK. Org level BYOK would be the target, not user level. ... for right now we are
focused on single user setups with only keeping things open for multi-org later."

- **`~/.flow-state/` is the personal layer (settings, plugins, workers, trust), never keys; keys
  live in the install folder's `.flow-state/.env`, launch env overrides.** Every app run from one
  install shares its keys. Highest first: the launch environment, `--dotenv`, the trusted
  install's `.flow-state/.env`, then fsdev's `.env.local` walk-up. Outside a project an app opens
  its own default folder (`~/Teammates` for Teammates), and that folder is the install.
- **Old records are not read.** A key left in `~/.flow-state/.env` is not migrated and not read
  as a fallback; start-up and `doctor` name the file and where keys go now.
- **The Settings screen saves to the install's `.flow-state/.env`** on every host. A user-scope
  key write is refused by name; an untrusted install's refusal names `<app> init --trust`.
- **Filed, not built:** org-level BYOK, [FIX-3231](https://linear.app/fixpoint-labs/issue/FIX-3231).
  Nothing here closes it off: a key source above the install slots in after `--dotenv`. The
  shared-server key-source hardening is shelved into
  [FIX-3229](https://linear.app/fixpoint-labs/issue/FIX-3229).

### Before: model keys are per app (owner, 2026-12-12; replaced 2026-12-13)

Verbatim: "Not sure where per person/user came from. At most I'd imagine per org, but for now it
can be per app".

- **Model API keys are per app.** No key is read from or written to a principal's directory. On
  a multi-principal host the user scope is not read for keys, and every principal's model calls,
  generators and evaluators alike, use the app's key. It replaces the keys half of [D8](#d8),
  which round 2 had folded as an engineering call.
- **Removal:** [FIX-3212](https://linear.app/fixpoint-labs/issue/FIX-3212) removes the
  per-principal key path FIX-3181 shipped. [FIX-3204](https://linear.app/fixpoint-labs/issue/FIX-3204)
  (evaluators refused on a multi-principal host) folds into it: the gap exists only in that path.
- **Open with the owner:** whether per-principal *settings* stay (D8, ER-11). They stay until he
  decides otherwise.
- **Later, not built now:** per-org keys. Nothing in this set builds them.
