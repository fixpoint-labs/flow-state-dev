# FIX-3166 · Plugins, and slots filled from files

**Spec** · [Decisions](DECISIONS.md)

## Five teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **writes a kit** | Reads its files with a hand-written loader, one folder per kit, through `directory: { read }` | Puts a `files` pattern and a reader on a slot. The foundation finds the files |
| **extends an app from a folder** | Edits the app's code, or (in Teammates' draft) waits for a copy-and-merge of every folder at each start | Adds a plugin to `plugins/` with `add`, which shows the tree and enables that exact tree. A cloned repo's own folder waits to be trusted once. The install report says what it filled, what it skipped, and what is not enabled or not trusted |
| **shares what they built** | Has no way to do it | Packs a plugin, and a friend adds it from a folder, a git URL or an archive |
| **already keeps skills in `.agents/` or `.claude/`** | Copies them into `workforce/` | Not this epic's. Installs the separate `agents` or `claude` kit (FIX-3174, [decided](DECISIONS.md#decided-3174)), which reads those folders through FIX-3171's `files` |
| **maintains the foundation** | Keeps about 3,100 lines of loaders: three walks of their own, three joins that stitch the readers together, and readers that list folders inside a team | Keeps one walk, and one reader per convention. The count is measured |

**Why now.** Teammates 1.0 (FIX-3151) and Plugin Builder (FIX-3167) both wait on this epic.
Teammates' draft kits (PR #6284) showed the cost of not having it: a copy-and-merge of every
folder at each start, written so that one kit could read many folders. The owner settled the
model on 2026-12-10, so the work can start now.

## The goal, and how we'll know it's met

**A folder extends an app with no code in the app. The app lists what the folder filled and
what it skipped. The foundation reads files with fewer lines than it does today.**

| Is it the right goal? | |
|---|---|
| **The real need** | Teams want to extend an app and share what they made without editing the app. The framework needs this to be one mechanism, not a loader per convention |
| **Smaller, and rejected** | "Workforce reads several folders." FIX-3171 and FIX-3172 meet it alone. Nothing can be shared, and Teammates keeps its own folder logic |
| **Bigger, and not this epic's** | A plugin registry with discovery and versions. That is a non-goal in [`docs/objectives.md`](../../../docs/objectives.md). Plugin Builder is FIX-3167 |
| **Not done if** | The line count has not gone down · a fill with no slot disappears without a line in the report · the report is missing from output with no terminal · a `readdir` or walk is left outside the shared walk · any copy-and-merge reaches `main` · a plugin that is not enabled, or a repo folder not yet trusted, fills anything · a hostile remote string passed to `add` starts a child process · a closure finding is open |

```mermaid
flowchart LR
  A["a fixture host on main"] --> L1["leg a · add a plugin from a git URL"]
  A --> L2["leg b · add a plugin with a required fill the app has no slot for"]
  L1 --> R1["its worker answers a task · its unmatched fill is in the report"]
  L2 --> R2["the install fails and names the fill"]
  R1 --> P["PASS · and the line count is lower"]
  R2 --> P
  C["control · today's main"] -.-> F["must FAIL · no plugin is read"]
```

Leg b is the strict half. Without it, "skipped and reported" can quietly become "skipped".

| How we verify | |
|---|---|
| **Goal check** | The closure issue's goal check (FIX-3175), on one `main` commit after every other child merges, on a fixture host. It is not run on Teammates, so the closure never waits on FIX-3169. Both legs go through the CLI a user types. The assertions use what the user sees: the task's answer and the install report, read from `fsdev run` output with no terminal attached, as CI sees it. One more test runs the walk on FIX-3165's real `resolveScopes`, not a hand-built array, so the seam is proven and not only agreed |
| **Lead measure** | `git ls-files 'packages/workforce/src/loader/*.ts' 'packages/orchestration/src/skills/read-directory.ts' 'packages/engine/src/folder/*.ts' 'packages/core/src/kit/*.ts' \| grep -v '\.test\.ts$' \| xargs wc -l \| tail -1`. On `d3c23f73e`: **4,032**. The list is frozen at that baseline, and every file the set adds for the walk, a reader, `required` and the report, or the `plugin.json` reader joins it, wherever it lands ([ER-4](DECISIONS.md#who-owns-what)). Pack / add / share print on a second line beside it. They are debt the set adds, listed, not part of the bar |
| **Anti-game** | The list only grows. Do not measure only the loader folder. A walk, reader or manifest file is counted in a plugin folder or a new package as much as in these four. Do not run in an app with a custom loader |
| **Control that must fail** | Today's `main`: leg a must fail. A plugin whose required fill is not marked required must install, so leg b's failure comes from `required` |

### What the count can lose

The 4,032 lines, by what the set does with them. Counted file by file on `d3c23f73e`. The skills
reader is split by hand: its two folder listings against its parse.

| Of the 4,032 | Lines | What the set does |
|---|---|---|
| **Walks of their own.** `structural-directory.ts` 98, `resource-walk.ts` 282, the listing half of the skills reader about 80 | ~460 | Removed. The shared walk replaces them |
| **Joins.** `read-workforce-folder.ts` 101, `read-workforce.ts` 184, `read-declared-roster.ts` 227 | 512 | Expected to shrink, because the walk hands each slot its files. Not counted on |
| **Re-exports.** `readers.ts` 50, `index.ts` 20 | 70 | Follow the files they export |
| **Readers.** Worker skills 391, resources 388, workforce 376, packages 320, teams 237, `resource-convention.ts` 153, `segments.ts` 89, the skills reader's parse about 106 | ~2,060 | Kept ([D2](DECISIONS.md#d2)). Each still lists folders inside a team. What leaves for the walk counts only when a PR moves it |
| **Kit and folder code.** `engine/folder` 500, `core/kit` 430 | 930 | Extended by the walk |

**The ceiling is about 970 lines (the walks and the joins), plus whatever listing leaves the
readers.** [D1](DECISIONS.md#d1) states it in the same words. The new walk roots, `required`, the
report and the `plugin.json` reader must come in under it. Net down is likely, not banked, so it
is checked early: FIX-3171's PR prints the count against this ceiling, and so does FIX-3173's
`plugin.json` reader. The early check holds no child. D1's flip condition is checked when
FIX-3172 merges.

## What's in the box

![What's in the box: the files option on slots, one shared walk, required fills and the install report, the plugin layout and plugin.json, kit bundling, and the pack, add and share commands. Composed in from the App kit epic: the scope resolver, the host's shared libraries, the UI slot kind, settings pages and the CLI host that mounts those commands. Outside this epic, as separate kits: agents and claude. Not built: a registry, discovery or versions, Plugin Builder, npm installs for plugins, and a separate defineSlot](figures/end-state.svg)

The box is one mechanism: a slot names its files, and one walk per scope feeds every slot from
every plugin folder. The App kit epic (FIX-3165) finds the folders and runs the CLI. The `agents`
and `claude` kits sit outside this epic: each declares its folder's conventions as slots filled
from files ([decided](DECISIONS.md#decided-3174)).

```mermaid
flowchart LR
  S["FIX-3165 · resolveScopes"] --> W["one walk per scope · each .flow-state/ and its plugins/*"]
  W --> M["match each slot's files pattern"]
  M --> R["that slot's own reader"]
  M --> X["no slot · install report"]
```

**Docs:** the shared story is "a kit declares slots, and a plugin is a folder that fills them".
FIX-3173 publishes it with the plugin layout. Each child documents its own surface.

## The set · as of 2026-12-10

This table is the reviewed snapshot. Linear holds live state.

| Issue | What it delivers | Why the set needs it | Status |
|---|---|---|---|
| FIX-3171 | A `files` option on `slot.keyed` / `slot.list`, the shared walk and its enable and trust checks, `required`, the install report. Then, in a follow-up PR after #6342 merges, `files` and a reader on `slot.hooks`, so a plugin's `hooks/` files fill hook points ([decided](DECISIONS.md#decided-hooks-reader)) | The one mechanism everything else uses | Backlog |
| FIX-3172 | Workforce's conventions as slots filled from files. `directory` removed, with every consumer moved. The loader's own "slot" wording renamed. The count measured | The lead measure, and what lets one kit read many folders | Backlog |
| FIX-3173 | Plugin layout and `plugin.json` with its host range, `kit/` bundling, the pack / add / share commands (`add` records the enable), the *plugin* glossary entry | Without it, nothing can be shared and the scopes have no common shape | Backlog · blocks FIX-3169 |
| FIX-3185 | A hook fill for a hook no flow runs is refused by name. Code only, in `engine`: a fill from code that no installed flow resolves stops startup. It cites [D3](DECISIONS.md#d3) and does not wait on FIX-3173 | Without it, a correctly spelled hook fill that no flow declares never runs, and nobody is told | Spec PR #6341 open · blocks the closure |
| FIX-3175 · closure · **required** | The QA run on one `main` commit, on a fixture host: the goal check, each team's journey, each child's goal check, the seams, the count, and a sweep for any `readdir` or walk outside the shared walk | The only child that proves the whole | Backlog · blocked by FIX-3171, FIX-3172, FIX-3173, FIX-3185 and FIX-3153 |
| FIX-3153 | Teammates kits (PR #6284, draft) | Not needed. It is a source of code for FIX-3173 ([D4](DECISIONS.md#d4)). [Decided](DECISIONS.md#decided-fix-3153): closed as superseded, with #6284, when FIX-3173's spec merges | Backlog · PR #6284 open as a draft · blocks the closure until it is closed |

4 children with work, 1 closure, 1 to close as superseded. FIX-3185 joined on 2026-12-10
([amendment 3](DECISIONS.md#decided-hooks-reader)). FIX-3174 left the set on 2026-12-10:
`agents` and `claude` are separate kits, not plugins this epic ships
([decided](DECISIONS.md#decided-3174)). It uses FIX-3171's `files`, and the closure does not wait
for it.

## How the issues flow into each other

```mermaid
flowchart LR
  S["FIX-3165 · resolveScopes · consumed"] -.-> A
  L["FIX-3165 · host library list · consumed"] -.-> C
  A["FIX-3171 · files on slots and the walk"] -->|"the files option"| B["FIX-3172 · workforce on slots"]
  A -->|"the walk over plugins/* and the hooks reader"| C["FIX-3173 · plugins"]
  A -->|"the files option"| K["FIX-3174 · agents and claude kits · outside this epic"]
  C -->|"the plugin layout"| T["FIX-3169 · Teammates on the layout · FIX-3151's"]
  A --> P["FIX-3175 · closure · required"]
  B --> P
  C --> P
  H["FIX-3185 · a dead hook fill refused · code only"] --> P
  Q["FIX-3153 · quarry for FIX-3173"] -.-> C
```

An edge is what one issue gives the next. A dashed input is consumed, not owned.

**One critical path.** FIX-3171 goes first. Then two paths run in parallel: the Teammates path,
FIX-3171 to FIX-3173, which unblocks FIX-3169 and so Teammates 1.0, and the measure path,
FIX-3171 to FIX-3172. FIX-3173 does not wait for FIX-3172's count, because that gate would delay
Teammates 1.0. D1's flip condition is checked when FIX-3172 merges, and if it fires it goes back
to the owner then ([D1](DECISIONS.md#d1)). The closure is on a fixture host and does not wait on
FIX-3169. FIX-3185 is on neither path: it waits on nothing in the set and blocks only the
closure. This epic blocks FIX-3167.

## What stays as it is

- Finding `.flow-state/`, scope order, `settings.json`, `data/<app>/`, the UI slot kind and
  its build, and the CLI host, `createAppCli`. These belong to the FIX-3165 epic; its child
  FIX-3181 builds `createAppCli`. FIX-3173 owns its one mount, `createAppCli({ commands })`,
  through which `add`, `pack` and `share` are mounted, `createAppCli({ gitRepository })`, and
  what those commands do ([the seam](DECISIONS.md#coordination-seams)).
- The readers and schemas of each convention. They move onto the walk without change.
- `fsdev gen` code discovery, for an app's own folder. Code in a plugin is bundled instead
  ([ER-7](DECISIONS.md#who-owns-what)).
- Routines declared in config. No schedule file convention exists today, and this epic does
  not add one ([Decided in review](DECISIONS.md#decided-in-review-recorded-so-no-child-reopens-them)).

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| `defineKit` slots, and `directory: { path, read }`, one folder per kit ([FIX-2618 O1](../FIX-2618/DECISIONS.md#o1) § Folders) | **Amended.** `files` on a slot replaces `directory`, which FIX-3172 removes with no alias (BP-034), [consumers and all](#directorys-consumers-and-who-moves-them). Many plugin folders fill one kit |
| The claim pass and walk primitives in `@flow-state-dev/engine/folder` (FIX-2626, [FIX-2618 ER-5](../FIX-2618/DECISIONS.md)) | **Builds on.** The shared walk extends them |
| A stray file stops the app ([FIX-2626 D2](../../issues/FIX-2626/DECISIONS.md#d2)) | **Superseded** by [D3](DECISIONS.md#d3) for fills on the shared walk everywhere, kit conventions and Workforce's own folders included: a file with no slot is reported. A reader rejection, a required fill with no slot, or a required slot with no fill still stops the install |
| The workforce loader (2,916 lines) and the skills reader (186) | **Replaced** by readers on the walk |
| `resource-convention.ts`: no mega-loader | **Kept**, as [ER-2](DECISIONS.md#who-owns-what) |
| PR #6284 (FIX-3153): manifest, pack, add, share, starter team, `assemble.ts` | **Quarried** by FIX-3173. `assemble.ts` (the copy-and-merge) is not used ([D4](DECISIONS.md#d4)) |
| FIX-2837 (rename kits to plugins), canceled | **Kept canceled.** *Kit* and *plugin* are two nouns |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `files` on `slot.keyed` / `slot.list`, and on `slot.hooks` in FIX-3171's follow-up PR | `directory.read`; a separate `defineSlot` | Extends `slot.*`. It replaces `directory`, and is not a second way to declare a slot |
| The shared walk | `engine/folder` walk and claim pass | Extends them to many roots and per-slot patterns. It runs once per scope, not once per slot, reads in place, reuses the kit-folder claim dispatch and copies nothing at start. It opens every plugin root through `openKitFolder`. It stays in `engine/folder`. `files` on `slot.*` is only a declaration in `core/kit`, so `core` gets no `fs` ([ER-2](DECISIONS.md#who-owns-what)) |
| `required` and the install report | The claim pass's `unclaimed()` report | A new policy layer that reuses the claim-coverage machinery. Not a softened `unclaimed()`, which today stops the app ([ER-5](DECISIONS.md#who-owns-what)) |
| `plugin.json` | #6284's `kit.json`; `package.json` | Reuses #6284's manifest code. Not `package.json`, because a plugin needs no package. It carries a host range, checked at install ([ER-6](DECISIONS.md#who-owns-what)) |
| `kit/` bundling | None on `main`; FIX-3165's UI build | Calls FIX-3165's `bundleEntry` with platform `node`, not a second bundler |
| Pack, add, share | #6284's `share.ts`; its `walkKit()`; `workspace`'s remote guard | `share.ts` reused, as the `add`, `pack` and `share` commands FIX-3173 owns and mounts through `createAppCli({ commands })`, and its `installKitFile` pattern (stage, hash, allow, rename) becomes the enable. A git remote reuses `checkRemoteShape` and `remoteCallConfig` ([ER-7](DECISIONS.md#who-owns-what)). Pack and add enumerate with the shared walk primitive. `walkKit()` is not ported |

| The debt | |
|---|---|
| **Removes** | The hand-written walks, `directory: { read }`, the second meaning of "slot", and the copy-and-merge before it lands |
| **Adds** | `plugin.json` as a public format, the install report, pack / add / share. The first two are in the measure. Pack / add / share print beside it |
| **Leaves** | `fsdev gen` keeps its own walk of an app's folder (1,666 lines in `workforce/src/codegen`), outside the measure |

### `directory`'s consumers, and who moves them

`directory` goes in one PR, FIX-3172's, the one that moves its last definer, and with no alias.
Removing it from `defineKit` makes every caller left a type error, so typecheck is the check that
the list is complete. Found on `main` as of 2026-12-10 with `git grep -n -A6 'workforce({'` filtered
to `directory`, and `git grep -n 'directory'` in the kit and folder code.

| Consumer | Where | Moved by |
|---|---|---|
| The declaration | `core/src/kit/define-kit.ts` (`directory` on the definition and the factory argument) and its test | FIX-3172 |
| Opening the folder | `engine/src/flowstate/kits.ts` (`installKits`), the doc on `engine/src/flowstate/types.ts`, and `engine/test/flowstate/kits.test.ts`. The walk already opens plugin roots with `openKitFolder` (ER-3) | FIX-3172 |
| The definers | `workforce/src/kit/workforce-kit.ts` (`directory: { path: "workforce", read }`) and `goals/kits/install-in-any-order/fixture/kits.mts` | FIX-3172 |
| Callers of `workforce({ directory })` | 64 files: 40 under `goals/`, 9 `harness-manager` tests, 6 in `shift-manager` (its devteam host and fixtures among them), 3 in `workforce` (its index doc and two tests), 2 in `apps/kitchen-sink`, 1 `integration-tests` scenario, `core`'s define-kit doc, `labs/claude-code-style`'s host, and `packages/teammates/host.mts` | FIX-3172 |
| Contributor docs | `docs/architecture/kits.md`, and the docs-revamp fact sheets that quote the call | FIX-3172 |

**Net: down,** on the frozen list with everything the set adds to the foundation in it. The lead
measure proves it or the epic does not wrap.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a folder extends an app,
the report is complete, and the count goes down. If wrong: an epic that adds plugins and keeps
every loader.

**[The set's debt](#whats-already-here-and-the-debt), net down:** loaders go, one public
format comes. If wrong: `plugin.json` becomes a second config surface.

1. **[D1](DECISIONS.md#d1) · Three children and a closure, now.** If wrong: Teammates 1.0 waits
   on work it could have done without.
2. **[D2](DECISIONS.md#d2) · One shared walk, one reader per convention.** If wrong: the walk
   grows convention cases, which is the mega-loader in another place.
3. **[D3](DECISIONS.md#d3) · A file with no slot is reported, not refused.** If wrong: a typo in
   a file name is a line in a report, where today it stops the app.
4. **[D4](DECISIONS.md#d4) · PR #6284 is a quarry, not a merge.** If wrong: code that already
   works is rewritten.

**Open: none.** FIX-3174 [left the epic](DECISIONS.md#decided-3174): `agents` and `claude` are separate kits. Decided: installed plugins are [enabled by the hash of their tree](DECISIONS.md#decided-enable), and a cloned repo's own `.flow-state/` is [trusted once, on first open](DECISIONS.md#decided-trust).

Epic · 5 issues · Teammates and plugins · Goal 4, keep the foundation honest (and Goal 1 through FIX-3151)
