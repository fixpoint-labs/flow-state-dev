# FIX-3172 · Workforce's file conventions fill slots from files, and the loader shrinks

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **maintains the foundation** | Keeps 4,032 lines of folder code: three walks of their own, three joins, and readers that list folders | Keeps one walk and one reader per convention. The PR prints the count against the baseline |
| **keeps a worker in `~/.flow-state/workforce/` and a team in the repo's** | Only one folder is read, the one `workforce({ directory })` names | Both are read, into one roster. On the same worker name, the repo's folder wins |
| **calls `workforce({ directory: "fixture/team" })`** | It reads that folder | A type error. The app names its folders once, as scopes, and every kit reads them |
| **leaves `notes.txt` in `workforce/teams/eng/`** | The app refuses to start and names it | The app starts. The install report lists it under `workforce/teams/eng/` |
| **writes `blocks/summarize.ts` beside a worker** | `fsdev gen` registers it | The same. Code in an app's own folder stays `fsdev gen`'s |
| **reads the loader code** | "Slot" means a kit extension point and also a document folder (`RESOURCES_SLOT`) | "Slot" means only a kit extension point |

This is the epic's measure. It is also what lets Teammates drop its copy-and-merge: one kit,
many folders.

## The goal, and how we'll know it's met

**Workforce reads its workers, teams, skills, packages, documents and references from every
folder in scope, with less folder code than today.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's goal and its lead measure: one mechanism, measured down ([FIX-3166](../../epics/FIX-3166/SPEC.md#the-goal-and-how-well-know-its-met)) |
| **Smaller, and rejected** | "Workforce reads two folders." Met by looping `readWorkforceFolder` over each root, which keeps every walk and adds a join |
| **Bigger, and not this issue's** | Plugins and their sharing (FIX-3173). The separate `agents` and `claude` kits (FIX-3174, [outside the epic](../../epics/FIX-3166/DECISIONS.md#decided-3174)) |
| **Not done if** | The count has not gone down · a `readdir` or walk is left in `workforce/src/loader` or the skills reader · `directory` survives as an alias · a published shape stops loading · any `goals/` check that used `directory` is skipped instead of moved |

```mermaid
flowchart LR
  F["a fixture app · two scopes"] --> R["fsdev run · no terminal"]
  R --> W["a worker from each scope answers"]
  R --> S["a stray file is a report line, the app starts"]
  W --> P["PASS · and the count is printed lower"]
  S --> P
  C["control · today's main"] -.-> X["must FAIL · one scope read"]
```

The check reads which workers answer and what `fsdev run` prints, not what a reader returns.

| How we verify | |
|---|---|
| **Goal check** | `goals/kits/one-kit-reads-many-folders/` · model n/a · run by the implementer at completion · verdict in the implementation PR. Then the epic's lead measure command, printed in the PR against **4,032** |
| **Signal** | `a:roster` the roster lists the user-scope worker and the folder-scope team's worker, and the folder's on a shared name. `a:skills` each worker has its own skills, from its own scope. `b:stray` the app starts and stderr lists the stray file under its folder. `c:published` every row of `published-tree-surface.test.ts` loads |
| **Input** | A user scope with one worker and a skill; a folder scope with a team, a package, a document and a reference. A worker that moves from one scope to the other must pass too |
| **Anti-game** | Read the roster from the running app, not from the readers. The measure runs on the epic's frozen list, which only grows ([ER-4](../../epics/FIX-3166/DECISIONS.md#who-owns-what)) |
| **Control that must fail** | Today's `main` must fail `a:roster`, with only one scope read, and `b:stray`, with a refused start |

## What changes

![Today the workforce kit owns one folder through directory, readWorkforceFolder walks it with three walks of its own and joins the results, and a stray file stops the app. After, the workforce kit declares one slot per convention with a files pattern and its existing reader, the shared walk feeds them from every scope, the joins shrink to assembling the roster from fills, and a stray file is a report line](figures/what-changes.svg)

The readers on the right are today's, unchanged in what they parse. What leaves is the listing
around them.

**The workforce kit:**

```diff
  export const workforce = defineKit({
    name: "workforce",
    slots: {
      workerFlows: slot.keyed(workerFlowEntrySchema),
      …
+     workers: slot.keyed(workerSchema, { files: "workforce/{org,teams/*}/workers/*/WORKER.md", read: readWorker }),
+     teams:   slot.keyed(teamSchema,   { files: "workforce/teams/*/TEAM.md", read: readTeam }),
+     skills:  slot.list(skillSchema,   { files: "workforce/**/skills/*/SKILL.md", read: readSkillFile }),
+     // packages, resources, references: the same, one slot each
    },
-   directory: { path: "workforce", read: (folder) => readWorkforceFolder(folder) },
  })
```

**And a caller that pointed it at a folder:**

```diff
- createFlowState({ kits: [workforce({ directory: "fixture/team" })], stores })
+ createFlowState({
+   kits: [workforce()], stores,
+   folders: {
+     scopes: [{ path: "fixture", scope: "folder" }],
+     trusted: (root) => root === fixtureRoot,   // the host's own answer, in code; omitted, the folder loads nothing
+   },
+ })
```

**Docs:** update `docs/architecture/kits.md` (no `directory`; one slot per convention) and the
docs-revamp fact sheets that quote `workforce({ directory })`, in this PR. Fix the glossary's
*Kit* entry, which says a kit has "an optional folder it owns" ([ER-8](../../epics/FIX-3166/DECISIONS.md#who-owns-what)).
User pages change at release from the changeset: the Workforce folder guide loses `directory`.

## What stays as it is

- What every convention means: `WORKER.md`, `TEAM.md`, `SKILL.md`, `PACKAGE.md`, documents and
  references parse as today, with today's frontmatter refusals.
- `fsdev gen` and the generated `workforce.gen.ts`, for an app's own folder.
- Routines declared in config. No schedule file convention is added.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `structural-directory.ts` (98), `resource-walk.ts` (282), the skills reader's listing (~80) | **Removed.** The shared walk replaces them |
| `read-workforce-folder.ts`, `read-workforce.ts`, `read-declared-roster.ts` (512) | **Replaced** by assembling the roster from slot fills |
| The readers: resources, workforce, packages, teams, `segments.ts`, the skills parse | **Kept**, each moved to take one file ([FIX-3171 D1](../FIX-3171/DECISIONS.md#d1)) |
| `read-worker-skills.ts` (391), which today picks the org's, the team's and the worker's own skills folders and reads each outside any shared walk | **Moved onto the walk.** Its folder reads go; which skills a worker sees becomes a path match in the roster assembly, and its two refusals (a duplicate name across levels, a refused scope key) stay there. What remains of the file stays in the lead measure, where it already is |
| `RESOURCES_SLOT`, `REFERENCES_SLOT`, `DOCUMENT_SLOTS` in `resource-convention.ts` | **Renamed** to folder words ([ER-1](../../epics/FIX-3166/DECISIONS.md#who-owns-what)) |
| `directory` on `defineKit`, and its 64 callers | **Removed with no alias** (BP-034), every caller moved ([the list](../../epics/FIX-3166/SPEC.md#directorys-consumers-and-who-moves-them)) |
| `published-tree-surface.test.ts` | **Kept** as the check that no published shape went quiet |
| A stray file stops the app ([FIX-2626 D2](../FIX-2626/DECISIONS.md#d2)) | **Superseded** for Workforce's folders by [FIX-3166 D3](../../epics/FIX-3166/DECISIONS.md#d3) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Six Workforce slots with `files` | `readWorkforceFolder`; one `folder` slot reading the whole tree | Composed from FIX-3171's `files` and the existing readers. One whole-tree slot keeps every walk ([D1](DECISIONS.md#d1)) |
| A `code` slot for the files `fsdev gen` registers | The claim set in `readWorkforceFolder` | Keeps those files out of the report without reading them twice |

| The debt | |
|---|---|
| **Removes** | Three walks, the folder join, `directory` and its 64 call sites, the second meaning of "slot" |
| **Adds** | Nothing kept for old callers. The roster assembly is new code in place of the joins |
| **Leaves** | `fsdev gen`'s own walk (`workforce/src/codegen`, 1,666 lines), outside the measure |

**Net: down.** About 970 lines can leave ([the epic's ceiling](../../epics/FIX-3166/SPEC.md#what-the-count-can-lose)).
The PR prints the count; if it has not gone down, [the epic's D1](../../epics/FIX-3166/DECISIONS.md#d1)
goes back to the owner at this merge.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** every folder in scope fills
Workforce, and the count goes down. If wrong: a loop over folders that keeps every walk.

**[The debt](#whats-already-here-and-the-debt), net down:** three walks and `directory` go; the
roster is assembled from fills. If wrong: the joins grow back inside the assembly.

1. **[D1](DECISIONS.md#d1) · One slot per convention, not one slot for the whole tree.** If
   wrong: six slots where one would have read the same files.
2. **[D2](DECISIONS.md#d2) · `directory` goes with no per-kit replacement: an app names its
   folders once.** If wrong: a test that wants one kit on another folder has to build a scope.

**Open: none.** D2 is the one to weigh. The reasoning and what lost: [DECISIONS.md](DECISIONS.md).

Improvement · `workforce` + `core` + `engine` + `orchestration`, 64 call sites · large · [FIX-3166](../../epics/FIX-3166/SPEC.md)
