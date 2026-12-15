# FIX-3165 · App kit: the base every FSD app starts from

**Spec** · [Decisions](DECISIONS.md)

*Wrapped 2026-12-15 ([the wrap](#wrapped)): the closure passed; one owner-deferred gap, ER-9's ([FIX-3247](https://linear.app/fixpoint-labs/issue/FIX-3247)). Amended 2026-12-13: keys per install, the owner's decision ([keys per install](DECISIONS.md#keys-per-install)), replacing 2026-12-12's per-app wording; `~/.flow-state/` is the personal layer, never keys (FIX-3230). Amended 2026-12-12: D8 and ER-11 narrow to settings; FIX-3212 removes the per-principal key path; the closure's controls are FIX-3182's, per leg.*

## Five teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **builds the next app on FSD** | Copies Teammates' `server/` (#6282) | Starts from `@flow-state-dev/app`; its settings are its kit's `config` |
| **writes a plugin with a screen or settings** | Can add a screen only to Teammates (`defineScreens`, #6285, draft); can't add a setting without editing its Settings screen | Fills a UI slot, and gets a settings page from `plugin.json` → `config` |
| **runs an app in a repository** | Three folders: `teammates.json`, `.teammates/`, `.fsdev/` | One, `.flow-state/`: config committed, data and keys not |
| **lets a coding run work in their repository** | Must add `**/.fsdev/` to `.gitignore`, or the run is refused | Adds nothing |
| **maintains fsdev** | Apps import the host from the dev terminal; two restart parents, two `.env` loaders | One of each, in the kit; fsdev calls it |

**Why now.** Teammates' host layer ships in #6282, and FIX-3166 and FIX-3151 both need a folder,
scopes and UI slots. Extracted now, the next app starts from it; later, it is a second copy.

## The goal, and how we'll know it's met

**An app built on FSD boots from a `.flow-state/` folder through the app kit alone: its settings,
keys, data, UI fills and plugin settings pages all come from that folder, nothing writes
`.fsdev/`, and Teammates keeps no host code of its own.**

| Is it the right goal? | |
|---|---|
| **The real need** | The next app doesn't rebuild the host; plugins get one way to add a screen or setting |
| **Smaller, and rejected** | "Teammates moves to `.flow-state/`": FIX-3169 alone meets it, and the next app still copies |
| **Bigger, and not this epic's** | Slots filled from files, plugin folders, sharing (FIX-3166); config shared across apps, which waits for a second app |
| **Not done if** | Leg a's app imports `@flow-state-dev/teammates` · anything writes `.fsdev/` · Teammates keeps its own init, doctor, supervise, open, settings or `.env` code · two principals' data or settings share a directory · a folder `.env` or a `.env.local` outranks the user's key or sets any name in `FOLDER_ENV_REFUSED` (`packages/app/src/keys.ts`) · a command-valued setting applies from an untrusted folder, or from a trusted one whose `trustedOnly` values changed since the grant · settings are declared any way but a kit's `config` · a closure finding is open |

```mermaid
flowchart LR
  A["one main commit"] --> L1["leg a · a new app on the kit alone"]
  A --> L2["leg b · Teammates · after FIX-3169"]
  A --> L3["leg c · a coding run asks in a bare repo"]
  A --> L4["leg d · two users, orgs, tenants"]
  L1 -->|"settings, data, a UI fill, a plugin page"| P["PASS · the goal is met"]
  L2 -->|"boots from .flow-state · its own copy deleted"| P
  L3 -->|"question read · git status clean, the gitignore deleted too"| P
  L4 -->|"second reads nothing of the first · every model call uses the app's key"| P
  C["controls · one per leg, FIX-3182's"] -.->|"each must FAIL"| A
```

| How we verify | |
|---|---|
| **Goal check** | The closure, FIX-3182, on one `main` commit after every other child merges. Leg a is a new goal under `goals/app-kit/` |
| **Signal** | a: the app's settings come from `.flow-state/settings.json` → its kit's name, its store sits in `.flow-state/data/<app>/`, a UI fill draws, a plugin's page saves a value. b: Teammates' goal set passes on `.flow-state/`, and `git ls-files packages/teammates/{cli,server,src} \| grep -E '/(init\|doctor\|supervise\|open\|settings\|env-file)\.ts$'` and `git grep -nE 'parseEnv\|superviseServer\|"@flow-state-dev/fsdev"' -- packages/teammates/{cli,server,src}` are both empty. c: the question is read; `git status --porcelain` is empty, and stays empty after the run deletes `data/.gitignore` and runs `git add -A` ([D6](DECISIONS.md#d6)). d: two users, two orgs and two tenants on one server land in different directories, and the second reads none of the first's data or settings ([D8](DECISIONS.md#d8)); a generator and an evaluator run for each principal, and every model call uses the app's key ([keys per app](DECISIONS.md#keys-per-app)). Keys: an `https_proxy` in a checkout's `.env.local` is refused, as in its folder `.env` ([D7](DECISIONS.md#d7)). A repository check finds no writer of `.fsdev` |
| **Anti-game** | Assert on the page, disk and git, never a child's return value |
| **Control that must fail** | A folder holding `teammates.json` or `.fsdev/` is refused by name. Each leg has its own control: FIX-3182's (`specs/issues/FIX-3182/` once [#6409](https://github.com/fixpoint-labs/flow-state-dev/pull/6409) merges). "Today's `main`: every leg fails" no longer holds: leg b's checks already pass on `main` |

## What's in the box

![In the box: @flow-state-dev/app with resolveScopes, dataDir, kitSettings, the keys API on the one .env loader, the UI slot value with its build, HOST_LIBRARIES and UiSlot, the plugin settings page, one app host, one restart parent and the CLI. Fence: the folder's names are spelled in one module, and only data and .env are ignored. Composed in by the app: its kit's config, its default folder, its own slots and its Settings screen. Replaced in one line: .fsdev, the second restart parent and .env loader, Teammates' server copy, defineScreens. Not built: slots filled from files and plugin folders, config shared across apps, a generic settings frame, left nav and command palette](figures/end-state.svg)

**Docs:** one story, "start an app from a folder: `init`, `start`, and what `.flow-state/` holds",
in FIX-3176's changeset; FIX-3178 adds UI slots and FIX-3180 plugin settings pages.

## The set · as of 2026-12-10

A dated snapshot; live state is Linear.

| Issue | What it delivers | Status |
|---|---|---|
| [FIX-3176](https://linear.app/fixpoint-labs/issue/FIX-3176) · folder | `@flow-state-dev/app`: scopes, `dataDir`, `kitSettings`, keys ([D7](DECISIONS.md#d7)), per-principal user-scope settings ([D8](DECISIONS.md#d8)), the trust record and `trustedOnly` ([A1](DECISIONS.md#decided-trust)), the names module | Backlog |
| [FIX-3177](https://linear.app/fixpoint-labs/issue/FIX-3177) · `.fsdev/` replaced | Every writer under `data/`, segments kept ([ER-9](DECISIONS.md#who-owns-what)); run files and their guard ([D3](DECISIONS.md#d3), [D6](DECISIONS.md#d6)); `.fsdev/` refused | Backlog · blocked by 3176 |
| [FIX-3178](https://linear.app/fixpoint-labs/issue/FIX-3178) · UI slots | The UI slot value, `bundleEntry`, `HOST_LIBRARIES`, renderers as a slot | Backlog · blocked by 3176 |
| [FIX-3179](https://linear.app/fixpoint-labs/issue/FIX-3179) · Teammates' first slots | Sidebar tabs, their items and sheets, on Teammates' kit ([D5](DECISIONS.md#d5)) | Backlog · blocked by 3178; after #6282 |
| [FIX-3180](https://linear.app/fixpoint-labs/issue/FIX-3180) · plugin settings | A page per plugin from `plugin.json` → `config` | Backlog · blocked by 3176 |
| [FIX-3181](https://linear.app/fixpoint-labs/issue/FIX-3181) · host and CLI | The host and one restart parent; `init`, `start`, `doctor`, `open`; fsdev, Teammates and Shift Manager call it | Backlog · blocked by 3176; after #6282 |
| [FIX-3212](https://linear.app/fixpoint-labs/issue/FIX-3212) · keys per app *(added 2026-12-12)* | Removes the per-principal key path FIX-3181 shipped; FIX-3204 folds in ([keys per install](DECISIONS.md#keys-per-install)) | Backlog |
| [FIX-3230](https://linear.app/fixpoint-labs/issue/FIX-3230) · keys per install *(added 2026-12-13)* | One key file per install, shared by every app run from it; `~/.flow-state/.env` is not read for keys ([keys per install](DECISIONS.md#keys-per-install)) | In Development |
| [FIX-3182](https://linear.app/fixpoint-labs/issue/FIX-3182) · closure · **required** | Four legs, every child's check, the seams | Backlog · blocked by 3176–3181, 3169, 3212 |

Teammates' move, and deleting its copy, is FIX-3169's ([D1](DECISIONS.md#d1)). FIX-3179 folds
into FIX-3178, and FIX-3180 into FIX-3176, if either finds no decision of its own. FIX-3204
(evaluators on a multi-principal host) folds into FIX-3212. Per-org keys may come later; this set
does not build them.

## How the issues flow into each other

```mermaid
flowchart LR
  P6282["#6282 · Teammates package · merging"] -.-> T
  P6282 -.-> H
  F3166["FIX-3166 · plugins · plugin.json and files"] -.-> S
  A["FIX-3176 · folder"] -->|"dataDir"| X["FIX-3177 · .fsdev replaced"]
  A -->|"the package"| U["FIX-3178 · UI slots"]
  U -->|"the slot value and UiSlot"| T["FIX-3179 · Teammates' slots"]
  A -->|"kitSettings"| S["FIX-3180 · plugin settings"]
  A -->|"scopes, settings, keys"| H["FIX-3181 · host and CLI"]
  A --> R["FIX-3169 · Teammates on .flow-state · FIX-3151"]
  H --> R
  H -->|"the per-principal key path, removed"| K["FIX-3212 · keys per app"]
  K --> Z
  X --> Z["FIX-3182 · closure · required"]
  T --> Z
  S --> Z
  H --> Z
  R --> Z
```

FIX-3176 goes first; then FIX-3177, 3178, 3180 and 3181 run in parallel; FIX-3179 follows 3178.
FIX-3169 is FIX-3151's child, and the closure waits for it.

## What stays as it is

- **Teammates' own Settings screen** (FIX-3154). It mounts the plugin pages; no settings frame.
- **Restart on change** stays exit code 75 (FIX-3151 D7). No live reload.
- **`defineKit`, `slot.*` and kit fills.** A UI slot is an ordinary slot ([D4](DECISIONS.md#d4)).
- **The DevTool** beside an app, on its own port.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| Teammates' `server/` (#6282): `start.ts` already calls fsdev's `executeDevCommand`; `init`, `settings`, `env-file`, `doctor`, `supervise`, `open` are copies | **Extracted** (FIX-3176, FIX-3181); Teammates' copy **deleted** (FIX-3169), checked by leg b |
| fsdev's host (`commands/dev.ts`, `dev-app.ts`, `dev-watch.ts`) | **Moved** into the kit (FIX-3181) |
| `.fsdev/`: 22 non-test files under `packages/` on `main` at d3c23f73 | **Replaced**, refused by name (FIX-3177) |
| `scopeFolder` (`workspace/src/segments.ts`), `checkoutPathFor` (`harness-manager/src/workspace.ts`) | **Kept** under the new root ([ER-9](DECISIONS.md#who-owns-what)); `scopeFolder`'s encoder also names the per-principal user-scope settings folder ([D8](DECISIONS.md#d8)) |
| [FIX-2626 D1](../../issues/FIX-2626/DECISIONS.md), [FIX-2618](../FIX-2618/DECISIONS.md) ER-5: a kit has no client runtime | **Kept** ([D4](DECISIONS.md#d4)) |
| FIX-3151 D2, ER-2 (`teammates.json`), D5 · ER-1, ER-5, D7 | **Superseded** by FIX-3151's Dec 10 amendment · **Kept** |

| Adds | Existing piece | Verdict |
|---|---|---|
| `@flow-state-dev/app` | `fsdev`, `workforce`, `ui` | **New** ([D2](DECISIONS.md#d2)) |
| `resolveScopes`, `dataDir`, names module | Kit `directory`; scattered `.fsdev` joins | **New** |
| `kitSettings` | Kit `config` (`core/src/kit/define-kit.ts:234`); Teammates' `settings.ts` | **Extend** ([D5](DECISIONS.md#d5)) |
| `readKeys`, `writeKey` | fsdev `load-env.ts` (`applyEnvFile`); Teammates' `env-file.ts` | **Extend** `load-env.ts`, moved in; discovered files (folder `.env`, `.env.local` walk-up) trust-gated, fill-only, deny-list ([D7](DECISIONS.md#d7)) |
| Per-principal user-scope settings (keys are per install) | `scopeFolder`'s segment encoder | **Extend** ([D8](DECISIONS.md#d8)) |
| UI slot value; fill loading | `slot.keyed`; `defineView` | **Reuse** |
| `bundleEntry`, `HOST_LIBRARIES` | #6285 `buildKitScreens`, `KIT_RUNTIME_MODULES` | **Extend**; `defineScreens` goes |
| Item renderers as a slot | `RendererRegistry` | **Extend** |
| Plugin settings page | `analyzeResumeSchema`, `SchemaFormRenderer` | **Extend**: the page is new, its fields are not |
| Restart parent; `doctor` | `dev-watch.ts` (exit 75 added; `supervise.ts` goes); `harnessReadiness` | **Extend** |
| Run-file ignore check | `ignoredProblem`, `isAskMarkerPath`; `checkoutGitDirs` keeps `info/exclude` out of the run's reach | **Reuse**, unchanged on the new dirs ([D6](DECISIONS.md#d6)) |

| The debt | |
|---|---|
| **Removes** | Teammates' host copy, a second restart parent and `.env` loader, `.fsdev/`, the `.gitignore` line coding runs need, `defineScreens` |
| **Adds** | One package, a names module in core, a `configSchema` on the kit factory, glossary entries |
| **Leaves** | Teammates' `TEAMMATES_*` overrides; config shared across apps; the devtool's own `SchemaForm` |

**Net: down.** Three folders, two restart parents and two loaders each become one.

<a name="wrapped"></a>
## Wrapped · 2026-12-15

**The goal is met, with one gap the owner deferred.** The closure, FIX-3182 ([#6478](https://github.com/fixpoint-labs/flow-state-dev/pull/6478)),
ran `goals/app-kit/an-app-boots-from-its-folder/` on `main` at `aa7dad526d` (FIX-3230's merge,
[#6451](https://github.com/fixpoint-labs/flow-state-dev/pull/6451)). Legs a, b, c, d and r pass, and all seven controls fail as designed. Every
child's goal check was re-run on that commit and passes; `a-plugin-settings-page` was stale and
was updated in #6478.

| Not done if | At the wrap |
|---|---|
| Leg a's app imports `@flow-state-dev/teammates` | It doesn't: leg a's app is built on `createAppCli` alone |
| Anything writes `.fsdev/` | Nothing does: leg r runs the spelling test uncached, and `.fsdev/`, `teammates.json` and `.teammates/` are refused by name |
| Teammates keeps host code | It keeps none: leg b finds 0 host files and 0 matches |
| Two principals' data or settings share a directory | **Holds for the kit's own paths, not for `scopeFolder`.** Leg d: four callers, four folders (`principalFolder`). A bash tool's user workspace (`scopeFolder`) is shared by same-named users across tenants and orgs: [FIX-3247](https://linear.app/fixpoint-labs/issue/FIX-3247), owner-deferred ([ER-9](DECISIONS.md#who-owns-what)) |
| A folder `.env` or `.env.local` outranks the user's key or sets a refused name | It doesn't: leg a plants 41 refused names and none is held, from the folder `.env` or from fsdev's `.env.local` |
| A command-valued setting applies untrusted, or after its `trustedOnly` values changed | It doesn't: `folder-keys-and-settings` passes, and its `no-trust-gate` and `no-trusted-only-hash` controls fail |
| Settings are declared any way but a kit's `config` | They aren't: leg a's settings and plugin page come from the kit's `config`. Teammates and the closure app still read plugin settings by hand ([FIX-3211](https://linear.app/fixpoint-labs/issue/FIX-3211)) |
| A closure finding is open | **Only by the owner's deferral.** The closure's one finding, FIX-3247, left the epic on 2026-12-15 |

**The set at the wrap** (a dated snapshot as of 2026-12-15; [Linear FIX-3165](https://linear.app/fixpoint-labs/issue/FIX-3165) is the
source of truth). It had 6 children and the closure at merge. At the wrap it has 16 children and
the closure FIX-3182, 17 issues in all:
- 15 Done, the closure among them.
- [FIX-3204](https://linear.app/fixpoint-labs/issue/FIX-3204) Canceled, folded into FIX-3212.
- [FIX-3206](https://linear.app/fixpoint-labs/issue/FIX-3206) a Duplicate of FIX-3205.

Ten joined during the build: FIX-3189, 3191, 3198, 3200, 3203, 3204, 3205, 3206, 3212 and 3230.
FIX-3169 is not in the set: it is FIX-3151's child, and the closure waited on it. The last merges
were [#6451](https://github.com/fixpoint-labs/flow-state-dev/pull/6451) (FIX-3230), [#6462](https://github.com/fixpoint-labs/flow-state-dev/pull/6462) (FIX-3239), [#6454](https://github.com/fixpoint-labs/flow-state-dev/pull/6454) (FIX-3235) and
#6478. FIX-3235 and FIX-3239 are outside the set.

**The owner decided during the build:**
- [A1 (b)](DECISIONS.md#decided-trust) on 2026-12-10.
- Keys per app on 2026-12-12, then [keys per install](DECISIONS.md#keys-per-install) on 2026-12-13.
- FIX-3198's sign-in rules D1 and D2 ([#6403](https://github.com/fixpoint-labs/flow-state-dev/pull/6403)).
- [FIX-3247](https://linear.app/fixpoint-labs/issue/FIX-3247) deferred on 2026-12-15.

**Carried, outside the epic** (status as of 2026-12-15; Linear is the source of truth):
- [FIX-3247](https://linear.app/fixpoint-labs/issue/FIX-3247) (High): `scopeFolder`'s user and org scopes key on the id alone. It must
  be fixed before any host serves one user in more than one org or tenant.
- [FIX-3043](https://linear.app/fixpoint-labs/issue/FIX-3043) (High): `fsdev serve` and `fsdev dev` with a constant resolver bind a
  network with no sign-in. FIX-3198 D1 closes this only for apps on the kit.
- [FIX-3226](https://linear.app/fixpoint-labs/issue/FIX-3226): a token for scripts and agents that call a kit app.
- [FIX-3209](https://linear.app/fixpoint-labs/issue/FIX-3209): the folder-spelling check replays a cached pass. The closure ran it uncached.
- [FIX-3229](https://linear.app/fixpoint-labs/issue/FIX-3229): the shelved key-source hardening.
- [FIX-3231](https://linear.app/fixpoint-labs/issue/FIX-3231): org-level BYOK.
- [FIX-3233](https://linear.app/fixpoint-labs/issue/FIX-3233): Restart under plain `fsdev dev` kills the server.
- [FIX-3240](https://linear.app/fixpoint-labs/issue/FIX-3240): rollback restores only the files that still hold the failed start's settings (low priority).
- [FIX-3211](https://linear.app/fixpoint-labs/issue/FIX-3211): the kit hands an app its folders and plugin kits. Its trigger has fired.

**Open with the owner:** whether per-principal settings stay ([D8](DECISIONS.md#d8), ER-11). Tracked
since the wrap in [FIX-3254](https://linear.app/fixpoint-labs/issue/FIX-3254).

**Wrap analysis:** right approach. [The comment on FIX-3165](https://linear.app/fixpoint-labs/issue/FIX-3165/epic-app-kit-ui-slots-the-flow-state-folder-settings-and-cli-for-every#comment-da6aed48) has the findings, with FIX-3254 filed.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** an app that is not Teammates
boots from the folder, and Teammates keeps no copy. If wrong: a kit only one app has used.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: the kit sits beside a copy.

**Not put to you:** [D1](DECISIONS.md#d1) to [D8](DECISIONS.md#d8), engineering calls inside your
decisions of Dec 10; D6 to D8 fold round 2's security review. D8's keys half is replaced by
[your decision of Dec 13](DECISIONS.md#keys-per-install): keys per install, replacing Dec 12's per app. Open with you: whether
per-principal settings stay ([FIX-3254](https://linear.app/fixpoint-labs/issue/FIX-3254), filed at the wrap).

**Analysis:** right approach, with changes ([analysis](https://github.com/fixpoint-labs/flow-state-dev/pull/6320#issuecomment-7596279032), [reuse-review](https://github.com/fixpoint-labs/flow-state-dev/pull/6320#issuecomment-7596266789)); round 1 folded it ([Decided in review](DECISIONS.md#decided-in-review)).

**Decided:** [folder trust](DECISIONS.md#decided-trust) is your A1 with (b): trusted once, by path,
and only by your confirmation; a changed `trustedOnly` value (a command, identity, edited path or
harness) is held until you confirm again. Accepted risk: other pulled content still loads unasked,
owned by FIX-3166 and FIX-3174.

Epic · 6 children and the closure at merge, 16 and the closure at the wrap · Teammates and plugins · Goal 1, validate through real usage
