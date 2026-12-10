# FIX-3177 · Decisions

[Spec](SPEC.md) · **Decisions**

Epic D3, D6, ER-4 and ER-9 decide where the run files live, what guards them, that `.fsdev/` is
refused, and that per-principal segments stay. One call is this issue's.

## The tree

```mermaid
flowchart TD
  I["FIX-3177"] --> D1["D1 · the host hands every writer its data root"]
  D1 -.->|"rejected · one app's data in several folders"| X1["each package under data/PACKAGE/"]
  I --> E["epic D6 · info/exclude is the guard"]
  E -.->|"rejected in the epic · the run can delete it"| X2["data/.gitignore as the guard"]
```

<a name="d1"></a>
## D1 · The host names an app's data root, `dataDir(workingRoot, app)`, and hands it to every writer

| | |
|---|---|
| **Instead of** | Each package naming its own folder, `data/engine/`, `data/tools/`, `data/orchestration/` |
| **Because** | The epic's leg a looks for "its store in `.flow-state/data/<app>/`": one app, one folder, so deleting it removes all of that app's data. The engine, tools and orchestration don't know the app; the host does. The root reaches them as `RuntimeConfig.dataRoot` (BP-026), and `scopeFolder` and the bash ledger root under it |
| **Locks in** | No package spells `.flow-state` (ER-1). An engine used without the app kit falls back to `dataDir(cwd, "app")`. harness-manager's in-checkout files are the exception by design: the checkout is not the app's folder, so they sit at `data/harness-manager/` (epic D3) |

![D1, who names the folder an app's data goes in: the host through dataDir, chosen, beside each package under its own name. Decides it: removing one app's data is one folder. Price: every writer is handed the root](figures/d1-data-root.svg)

It comes down to removing one app's data: one folder, not one per package.

**What would change my mind:** a package whose data must outlive the app that wrote it; then it owns a folder of its own.

## Decided, not asked

- **`.fsdev/` is refused by name** (ER-4, BP-034): a working root or checkout holding it fails
  at start, naming the folder and saying to delete it. Nothing reads it, nothing migrates it.
- **The guard's convergence point is the provisioner** (`provisionWorktree`'s `ignored`, and
  `checkRepository`): before provisioning, the host writes `/.flow-state/data/harness-manager/`
  into the common git dir's `info/exclude` (once; an existing line is left alone), then
  `ignoredProblem` runs on `ask/` and on `replies/`. Every checkout kind passes through it: a
  worktree's rule goes in the common dir, a clone's in its own `.git/info/exclude`.
- **The tracked-file refusal** keeps `isAskMarkerPath` for `ask/` (direct `\d+-\d+.md` children)
  and refuses any tracked file under `replies/`.
- **`data/.gitignore` stays a convenience** written by `dataDir` (ER-2), never counted as a guard.
- **The ER-1 repository check** lives here: a test that fails on `.fsdev` or a hand-built
  `.flow-state` path outside `core/flow-state-dir`, `resolveScopes` and `dataDir`, with a planted
  violation run once to see it fail.
- **The goals and labs**: this issue changes their `.fsdev` spellings only; FIX-3170 moves them.
  The second to merge rebases (the epic's seam).

## Considered and dropped

| Alternative | Why not |
|---|---|
| Read `.fsdev/` once and move it | A dual-read, BP-034 |
| Each package's own subfolder | D1 |
| Run files in the checkout's git dir | Epic D3: a worktree's git dir is outside the run's reach |

## Analysis

2026-12-10 · watermark 2026-12-10 · run over the spec set. **Right approach.** Reuse: every row
reuses or moves an existing writer; the only new code is the `info/exclude` writer and the
refusal, both epic decisions. Concern recorded: the file count moved from 22 to 25 since the
epic's watermark, so the implementer re-derives it with the repository check, not this table.

## How it got here

- **Draft** — framed as one root for every writer and the epic's D6 guard; the host hands down
  `dataRoot`; harness-manager stays at `data/harness-manager/` in the checkout.
