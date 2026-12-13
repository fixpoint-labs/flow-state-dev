# FIX-3172 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls are this issue's. Removing `directory` in this PR, with no alias and every consumer
moved, is the epic's ([ER-8](../../epics/FIX-3166/DECISIONS.md#who-owns-what)); so is the rename
(ER-1) and the measure (ER-4).

## The tree

```mermaid
flowchart TD
  I["FIX-3172"] --> D1["D1 · one slot per convention"]
  D1 -.->|"rejected · its reader lists the tree"| X1["one folder slot for the whole tree"]
  I --> D2["D2 · an app names its folders once"]
  D2 -.->|"rejected · a second way to name a folder"| X2["a per-kit root on files"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Each Workforce convention is its own slot, with its own pattern and reader

| | |
|---|---|
| **Instead of** | One `folder` slot whose reader takes the whole `workforce/` tree, which keeps `readWorkforceFolder` nearly as it is |
| **Because** | A whole-tree reader lists the tree: it keeps the three walks and the measure does not move. With a slot per convention, the walk hands each reader its files, and a plugin can fill one convention without the rest |
| **Locks in** | Six public convention slots on the workforce kit (workers, teams, skills, packages, resources, references), each a name another kit or plugin can fill, plus the `code` slot below. Their names are public from this PR. The roster is assembled from the fills, so a worker's skills, packages and documents are matched to it by path |

![D1: how Workforce's conventions meet the walk. One slot per convention, chosen, beside one slot for the whole tree. Decides it: whether the walks leave. Price: six slots to name and document. Locks in six public slot names. Flips if a convention cannot be read one file at a time](figures/d1-slot-per-convention.svg)

It comes down to the walks: a whole-tree reader keeps all three, and the count stays.

**What would change my mind:** a convention whose files must be read together, such as a
worker whose skills cannot be matched to it by path. That is also the epic's D2 flip condition.

<a name="d2"></a>
## D2 · `directory` goes with no per-kit replacement: an app names its folders once, as scopes

| | |
|---|---|
| **Instead of** | A per-kit root on `files`, so `workforce({ root: "fixture/team" })` keeps working |
| **Because** | A per-kit root is `directory` under another name: a second way to say where files are, which a plugin can never use. With one list of scopes, every kit and every plugin reads the same folders in the same order |
| **Locks in** | Every one of the 64 callers moves to `folders.scopes` on `createFlowState` (FIX-3171's input) in this PR. A test that wants a kit on a fixture folder passes that folder as a scope, and a `trusted` answer for it in its own host code, because FIX-3171's gate fails closed. An app host whose folder is its own source answers the same way; a host that opens other people's folders uses FIX-3165's trust reader. An app with code-only kits passes no scopes and reads no files |

![D2: where an app says which folders its kits read. Once, as scopes, chosen, beside a per-kit root. Decides it: whether there are two ways to name a folder. Price: 64 call sites move and a fixture builds a scope. Locks in one folder list per app. Flips if two kits in one app must read different folders](figures/d2-folders-once.svg)

It comes down to one way to name a folder: a per-kit root is `directory` again.

## Decided, not asked

- **The convergence point for "no walk outside the shared walk" is FIX-3171's walk.** Every
  reader in `workforce/src/loader` and `orchestration/src/skills/read-directory.ts` takes one
  file. The closure's sweep greps for `readdir` and `opendir` in the measured list.
- **Files `fsdev gen` registers fill a `code` slot** (`blocks/*.ts`, `flows/workers/*`, resource
  modules, `workforce.gen.ts`). Its reader checks each against the generated module and names
  any missing with "run `fsdev gen`". It accepts a file only from the app's own folder-scope
  root. In a plugin, the same files are bundled with `kit/` and never reach this slot
  ([ER-7](../../epics/FIX-3166/DECISIONS.md#who-owns-what), FIX-3173's D1); in any other root,
  a code file there fails the install, named.
- **The rename:** `RESOURCES_SLOT` and its siblings become folder names (`RESOURCES_FOLDER`,
  `REFERENCES_FOLDER`, `DOCUMENT_FOLDERS`), and their prose says "folder". The implementer may
  pick better words; "slot" is the one word they may not use.
- **Teammates:** one line moves, the `workforce({ directory })` call in `packages/teammates/host.mts`.
  Its layout is FIX-3169's.
- **The early check:** if, before the removal, the count shows the ceiling cannot be met, the PR
  says so first, and [the epic's D1](../../epics/FIX-3166/DECISIONS.md#d1) goes to the owner.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Loop `readWorkforceFolder` over each scope | Meets "two folders" and keeps every walk; the measure goes up |
| Keep `directory` as a deprecated alias for one release | BP-034: a moved surface goes with no alias. Typecheck finds every caller |
| A schedules slot | No schedule file convention exists; the epic recorded it as out of scope |

## Analysis

Run over the set, not per member: see the spec-set PR body.

## How it got here

- **Drafted (2026-12-10)** — in the epic's spec set (#6326). The callers' new home is FIX-3171's
  `folders.scopes`, so no per-kit root is added.
- **Set review (2026-12-10)** — the `code` slot reads only the app's own folder, since FIX-3173
  bundles a plugin's code. Checked that every app with a Workforce tree already passes
  `directory`, so none relies on a default folder that typecheck would miss. With FIX-3171's
  gate failing closed, each moved caller names its `trusted` answer in code.

- **Amendment 1 (2026-12-12), EM call** — an app's own `workforce/` folder stays where it is
  today; it does not move into `.flow-state/`. A host names the app's own folder (the one that holds
  `workforce/`) as a folder scope. The shared walk reads such a scope only at the top-level folders a
  slot's pattern reaches, so the rest of an app folder (`src/`, `node_modules/`) is never walked or
  reported. A `.flow-state/` scope and every plugin root keep the whole-root walk, so a plugin file no
  slot reads (a `ui/` fill in an app with no UI) is still a report line, as FIX-3166 D3 requires. The
  two are told apart by the scope's folder name: a scope that is a `.flow-state/` is the host's
  layout; any other is an app's own folder, which has no `plugins/`. Why: no stored or user layout
  changes, and the call is a two-way door. Tested both ways in
  `engine/test/flowstate/slots-from-files.test.ts` ("an app's own folder", and "plugins … are walked
  whole"); the plugin test fails when plugin roots are limited too.
- **Decided while building (2026-12-12)**, each recorded so the review can weigh it:
  - **A reference is served from the text the walk read**, not re-read from its path:
    `ResourceDoc.filePath` becomes `text`, and `referencesFromDocs` installs it as `content`. A slot
    reader is handed one file and no folder path (FIX-3171 D1), and a path read again later would sit
    outside the walk's link and confinement checks. The cost: an edit to a reference file reaches the
    app on its next start, as an edit to `WORKER.md` or a skill already does, not on the next request
    (`references-convention.test.ts` BR-2 now pins this).
  - **`readSkillsDirectory` and `importSkillsDirectory` leave `@flow-state-dev/orchestration`**
    (ER-2 names the first). The package boundary denies orchestration the engine, so the listing
    cannot be rebuilt there. What stays public is the parse, `skillsFromFiles`; the single-skill `skillFromFiles` moved to `/internal`, since no app uses it. Their two
    callers outside Workforce (kitchen-sink's chat agent and the evaluator-routing guide) now list
    their skills folder with `@flow-state-dev/engine/folder`'s `listFiles`.
  - **`readWorkforceFolder` is replaced by `readWorkforceRoster(folders)`** on `./loader`: the kit's
    own file slots and roster assembly, with nothing hired. Teammates, Shift Manager's Labs and the
    goals read their workers' declarations through it before they start.
  - **Matching rules in the roster assembly.** A worker's skills and packages come from the root
    its `WORKER.md` was found in (D1, matched by path). Teams, documents and references are keyed
    namespaces, where the later scope wins. A file inside a worker's own folder with no `WORKER.md`
    beside it is still refused, naming the folder. Two cross-file refusals stay too: one skill name
    from two levels, and one ref in both `resources/` and `references/`.
  - **The `code` slot's check** compares each code file with the generated module the app hands the
    kit (`generated`) and names any missing with "run `fsdev gen`". A team's `blocks/` file is
    checked against that team's workers in the module, and a worker flow filled into `workerFlows`
    counts as registered. An app that hands no `generated` registers its code by hand (DevTeam
    does), so there is nothing to check against and nothing is checked.
- **Amendment 2 (2026-12-12), EM call** — two scopes of one kind (two `folder` scopes, say) are
  refused at start, naming both paths. A reader is handed a file's scope kind and plugin, not its
  folder, so files from two same-kind scopes would be one root to Workforce's matching. One would
  shadow the other, or leak its skills and packages into the other's workers. The refusal is in
  the shared walk (`engine/folder/fill.ts`) and changes no FIX-3171 type. Teammates passes one
  folder scope, so the refusal does not fire there. A host with a second set of files ships them
  as a plugin, or fills the slots from code.
- **`createFlowState({ root })`: refused by name; EM call (FIX-3165 EM), no reader returns.** It
  existed so a kit's default folder resolved against the app, and no kit owns a folder now. It leaves
  the options type, and a config that still passes it fails at construction, naming `folders`
  (BP-034). The App kit fixtures' `root: import.meta.url` lines are deleted; `buildUiFills` keeps
  its own `root` for a fill's entry.

- **Amendment 3 (2026-12-13), EM call** — Workforce may import the engine only through its
  subpaths, so `readWorkforceRoster` no longer starts a throwaway runtime. The slot fill is exposed on
  `@flow-state-dev/engine/folder` as `fillSlotsFromFiles(slots, folders)`: the shared walk, then each
  keyed slot by scope and each list in walk order, returning the values and the install report. Its
  keyed merge (`keyedByScope`) is the one `createFlowState`'s install uses, so there is one path. The
  boundary rule is not widened.

- **Amendment 4 (2026-12-13), EM call** — team instructions come only from the worker's own root.
  The `teams` slot is keyed by root and team id (each `TEAM.md` record carries its `root`), and a
  worker gets `teamInstructions` and `teamName` only from its own root's record. Keyed by id alone, a
  `TEAM.md` in the user's folder or an enabled plugin reached an app worker whose root had none,
  and the app's reached a worker from another root (Cursor's security finding on #6411). The roster's
  `teams` holds one record per `TEAM.md`, so a team declared in two roots appears twice. The
  duplicate-in-one-scope refusal is unchanged. In the same change, `fillSlotsFromFiles` checks each
  entry against its slot's schema with the same `checkEntry` the install uses. Refusals go into
  `problems`, so a host reading files ahead of a start refuses what the start would.

**Open: none.**
