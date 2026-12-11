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

**Open: none.**
