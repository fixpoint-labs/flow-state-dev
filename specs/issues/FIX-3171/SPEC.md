# FIX-3171 · Slots filled from files: a `files` option on `slot.*`, one shared walk, required fills and the install report

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes a kit that reads files** | Owns one folder through `directory: { path, read }` and lists it by hand | Puts `files` and a reader on a slot. The reader gets one file at a time and never lists a folder |
| **keeps a worker in `~/.flow-state/` and one in the repo** | Only the repo's `workforce/` folder is read | Both fill the same slot. On the same key, the repo's folder wins |
| **drops a file no slot reads into a folder** | The app refuses to start and names it ([FIX-2626 D2](../FIX-2626/DECISIONS.md#d2)) | The app starts. The install report lists it, grouped by folder with a count, in a terminal and in CI |
| **ships a plugin that needs a slot this app lacks** | n/a | Marks that fill required. The install fails and names the fill and the missing slot |
| **opens a cloned repo they have not trusted** | n/a | Only its `settings.json` is read. The report lists the folder as not trusted. No worker, skill, hook or bundle loads |
| **finds a hand-copied folder in `plugins/`** | n/a | It fills nothing. The report says "not enabled" and gives the `add` command |

This is the one mechanism the rest of the epic moves onto. Without it, each convention keeps its
own walk and a plugin folder has nothing to fill.

## The goal, and how we'll know it's met

**A kit names its files on a slot, and every folder in scope fills it, with each file that no
slot reads listed in a report rather than lost or fatal.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's goal: a folder extends an app with no code in the app, and the app lists what it filled and skipped ([FIX-3166](../../epics/FIX-3166/SPEC.md#the-goal-and-how-well-know-its-met)) |
| **Smaller, and rejected** | "`files` on a slot reads one folder." It meets the kit author and leaves one kit per folder, which is what Teammates' copy-and-merge worked around |
| **Bigger, and not this issue's** | Moving Workforce onto slots (FIX-3172). The plugin layout, `plugin.json`, the enable record and `add` (FIX-3173). A hook fill from code that no flow runs (FIX-3185) |
| **In this issue, a second PR** | `files` and a reader on `slot.hooks`, after #6342 merges ([decided](DECISIONS.md#decided-hooks)). #6342 itself ships no `hooks/` reader and does not grow one |
| **Not done if** | The report prints only in a terminal · a required fill with no slot installs quietly · an untrusted folder or an unenabled plugin fills anything · a reader is handed a folder · the walk runs once per slot · the count exceeds the epic's ceiling with nobody told |

```mermaid
flowchart LR
  F["a fixture kit · two scopes · two plugin roots"] --> R["fsdev run · no terminal"]
  R --> A["the slot holds both scopes' fills · the folder wins its key"]
  R --> B["the stray file is a report line · required fills refuse"]
  R --> T["untrusted and unenabled roots fill nothing · listed"]
  A --> P["PASS"]
  B --> P
  T --> P
  C["control · required ignored"] -.-> X["must FAIL · b legs"]
```

The check reads what the running app serves and what `fsdev run` prints with no terminal, never
what the walk returns.

| How we verify | |
|---|---|
| **Goal check** | `goals/kits/slots-fill-from-files/` · model n/a · run by the implementer at completion · verdict in the implementation PR. The epic's closure re-runs it on FIX-3165's real `resolveScopes` |
| **Signal** | `a:fills` the keyed slot holds the user-scope and folder-scope fills, and the folder's on a shared key. `a:report` stderr names the stray file under its folder with a count. `b:required-slot`, `b:required-fill`, `b:reject` the app does not start and names the slot, the fill, and the reader's error. `c:untrusted`, `c:not-enabled` those roots fill nothing and are listed. `c:no-trust` with `trusted` omitted, nothing loads from the folder scope: only its `settings.json` is read, no field marked with the TypeScript helper `trustedOnly` (the JSON Schema key `"x-fsd-trustedOnly": true`) applies ([FIX-3176 D:101](https://github.com/fixpoint-labs/flow-state-dev/blob/296060a/specs/issues/FIX-3176/DECISIONS.md#L101), merged in #6328 at `296060a`), and the user scope still fills. `c:escape` a reader that asks for a neighbour at `../outside.md`, or through a symlink that leaves the root, is refused: the app does not start and names the path, and the outside file's text is in no fill |
| **Input** | A fixture kit with one keyed slot (`notes/*.md`), a hand-built `{ path, scope }[]` of two scopes, one enabled and one hand-copied plugin root, and a reader that asks for a neighbour by path. A third scope or a list slot must pass too |
| **Anti-game** | Assert on the served answer, the exit code and stderr. Never on the walk's return value or a mocked file system. Every list is floored, so an empty answer is CAN'T TELL |
| **Control that must fail** | `GOAL_CONTROL=no-required` must fail `b:required-slot` and `b:required-fill`. `GOAL_CONTROL=ignore-gate` must fail `c:untrusted`, `c:not-enabled` and `c:no-trust`. `GOAL_CONTROL=unconfined-neighbour` must fail `c:escape`. Today's `main` must fail `a:fills` |

## What changes

![Today a kit owns one folder through directory and its reader lists that folder, and a stray file stops the app. After, a slot names a files pattern, one walk per scope matches every slot across the scope root and its enabled plugins, readers get one file each, and a stray file is a report line](figures/what-changes.svg)

Left is one kit, one folder, one hand-written listing. Right is one walk per scope feeding every
slot, with the report catching what no slot took.

**A slot, as a kit author writes it:**

```diff
  slots: {
-   // the kit owned one folder: directory: { path: "notes", read: (folder) => readNotes(folder) }
+   notes: slot.keyed(noteSchema, {
+     files: "notes/*.md",                         // matched under every scope root and enabled plugin
+     read: (file) => parseNote(file),              // one file: its path, scope and text, never a folder
+     required: true,                               // the install fails when nothing fills it
+   }),
  },
```

**And as a host hands the folders over** (FIX-3165's `@flow-state-dev/app/host` readers; a
hand-built array in tests until they land; `engine` never imports `app`):

```diff
  createFlowState({
    kits,
+   folders: {
+     scopes: resolveScopes({ workingRoot, principal }),        // FIX-3165's D8 signature
+     trusted,                                                  // FIX-3165's trust record (./host); omitted, no folder scope is trusted
+     enables: readEnables,                                     // ./host, FIX-3176 (merged in #6328): the hashes add recorded
+     plugin,                                                   // FIX-3173's plugin.json check: host range, required fills
+   },
  })
```

**Docs:** update `docs/architecture/kits.md` (slots filled from files, the walk, the report) in
this PR. User pages are written at release from the changeset: the kits guide gains *Slots
filled from files*.

## How a file reaches its reader

```mermaid
flowchart LR
  S["scopes · user first, folder last"] --> G{"trusted? · enabled?"}
  G -->|"no"| N["report · not trusted / not enabled"]
  G -->|"yes"| W["one walk of the root and plugins/*"]
  W --> M["match each slot's files pattern"]
  M --> R["that slot's reader · one file"]
  M --> U["no slot · report, grouped"]
  R --> I["installKits merges fills with code contributions"]
```

The gate is asked once per root, before anything is read. The walk opens each root through
`openKitFolder` and classifies each path with `classify`, so symlinks and unreadable entries
still fail as they do today ([ER-5](../../epics/FIX-3166/DECISIONS.md#who-owns-what)).

## What stays as it is

- Every convention's reader and schema. Workforce moves onto `files` in FIX-3172.
- `directory` itself. This PR adds `files` and removes nothing; FIX-3172 removes `directory`.
- Finding `.flow-state/`, ordering scopes, and the trust record. Those are FIX-3165's.
- Slots filled in code. A file fill and a code contribution land in the same slot.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `slot.keyed` / `slot.list` in `core/src/kit/define-kit.ts` | **Extends.** They take a `files` declaration. `core` matches no paths and imports no `fs` ([ER-2](../../epics/FIX-3166/DECISIONS.md#who-owns-what)) |
| `slot.hooks` in the same file | **Extends**, in this issue's follow-up PR: it takes `files` and a reader too, and each fill it merges from a file carries a file-sourced origin ([decided](DECISIONS.md#decided-hooks)) |
| `openKitFolder`, `classify`, `openRoot` in `engine/src/folder/` | **Extends.** The walk opens every root through them and reuses the claim dispatch |
| `unclaimed()`, which stops the app ([FIX-2626 D2](../FIX-2626/DECISIONS.md#d2)) | **Superseded** for file fills by [FIX-3166 D3](../../epics/FIX-3166/DECISIONS.md#d3). The report is a new policy layer on the same coverage data |
| `installKits` in `engine/src/flowstate/kits.ts` | **Extends.** It runs the walk once per scope and merges fills into each slot |
| `directory: { read }` ([FIX-2618 O1](../../epics/FIX-2618/DECISIONS.md#o1)) | **Left** for FIX-3172 to remove with its last definer |
| Anything else that walks for a kit | `structural-directory.ts`, `resource-walk.ts`, the skills reader's listing. FIX-3172 moves them onto this walk |
| FIX-3165's `resolveScopes` and trust record | **Consumed**, as specced in #6320 (merged at `3f16e9d`). Not on `main` yet; tests use hand-built arrays |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `files`, `read`, `required` on `slot.*` | `directory.read`; a separate `defineSlot` | An option on the existing slot builders, not a second way to declare a slot. `slot.hooks` takes them in the follow-up PR |
| The shared walk | `engine/folder` primitives; `resource-walk.ts` | Composed from `openKitFolder` and `classify`, extended to many roots. One per scope, not per slot |
| The install report | `unclaimed()`'s `PathReport` | Reuses its path-and-kind records. Adds the grouping and the not-trusted, not-enabled and required lines |
| `folders: { scopes, trusted, enables, plugin }` on `createFlowState` | The `root` and per-kit directory in `KitPlan` | The host supplies roots and its readers. The walk compares hashes itself; it imports no host file |

| The debt | |
|---|---|
| **Removes** | Nothing in this PR. The walks it replaces go in FIX-3172 |
| **Adds** | For one PR's span, two ways to read a kit's files: `files` and `directory`. FIX-3172 removes `directory` |
| **Leaves** | `fsdev gen`'s own walk of an app's folder, outside the measure, as the epic records |

**Net: up in this PR, down across the set.** The walk and report land here; the walks they
replace leave in FIX-3172. This PR prints the count against the epic's ceiling of about 970
lines ([ER-4](../../epics/FIX-3166/DECISIONS.md#who-owns-what)).

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** every scope fills every
slot, and nothing is lost without a line. If wrong: a walk that reads one folder, and the
copy-and-merge comes back.

**[The debt](#whats-already-here-and-the-debt), up here and down across the set:** a walk and
a report land before the walks they replace go. If wrong: FIX-3172 stalls, and two ways to read
files stay.

1. **[D1](DECISIONS.md#d1) · A reader gets one file, never a folder.** If wrong: a convention
   whose files must be read together asks for its neighbour by path, confined to the plugin
   root as a pattern match is.
2. **[D2](DECISIONS.md#d2) · Two plugins in one scope that fill the same key stop the install;
   across scopes, the folder wins.** If wrong: installing two plugins that both ship `reviewer`
   needs one of them withheld.

**Open: none.** D2 is the one to weigh. The reasoning and what lost: [DECISIONS.md](DECISIONS.md).

Feature · `core` + `engine` · medium · [FIX-3166](../../epics/FIX-3166/SPEC.md)
