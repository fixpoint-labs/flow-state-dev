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
| **Because** | The epic's leg a looks for "its store in `.flow-state/data/<app>/`": one app, one folder, so deleting it removes all of that app's data. The engine, tools and orchestration don't know the app; the host does, and hands the root down |
| **Locks in** | No package spells `.flow-state` (ER-1). An engine used without a root falls back to `flowStateDataPath(cwd, "app")` from `core/flow-state-dir` (the engine can't import `@flow-state-dev/app`). harness-manager's in-checkout files are the exception by design: the checkout is not the app's folder, so they sit at `data/harness-manager/` (epic D3) |

![D1, who names the folder an app's data goes in: the host through dataDir, chosen, beside each package under its own name. Decides it: removing one app's data is one folder. Price: every writer is handed the root](figures/d1-data-root.svg)

It comes down to removing one app's data: one folder, not one per package.

**What would change my mind:** a package whose data must outlive the app that wrote it; then it owns a folder of its own.

## Decided, not asked

- **Each writer's channel for the root:** the engine's blob store and stores take
  `createFlowState({ dataRoot })`; fsdev's `local-store.ts` takes it from fsdev's host; the
  workspace host takes it as the `root` it already passes to `workspacesRoot` and `scopeFolder`;
  orchestration's skill mounts take their in-sandbox path from the names module;
  harness-manager keeps its checkout path (D3). `RuntimeConfig` is not a channel for the
  writers built before any request runs (the stores, the attachments, fsdev's store): it
  rides only the `runAction` chain, so it never reaches them.
- **The bash tools read the root from the block context** (amended, see
  [the amendment](#amendment-bash-root)): the engine resolves its data root once
  (`dataRoot`, else `flowStateDataPath(cwd, "app")`) and puts it on every block's context as
  an optional, read-only `dataRoot`, through the same pass-through that carries
  `ctx.settings`. The bash tools pass it as the `root` they give `workspacesRoot` and
  `scopeFolder`; a context with none (a test harness, a host that builds its own context)
  falls back to `flowStateDataPath(process.cwd(), "app")`, from the names module. The
  start-up sweep of stale `run` folders, which ran when the tool was built and had no context,
  moves to the tool's first use, once per root.
- **Who hits the fallback:** only an embedder that calls `createFlowState` with no `dataRoot` (its
  own Next.js or Node host). `createAppCli` always passes `dataDir(workingRoot, app)`; fsdev passes
  `"fsdev"` for `run` and `serve`, and the app's name for `dev --app`. Two kit apps in one working
  root therefore never share `data/app/`.

- **`.fsdev/` is refused by name** (ER-4, BP-034): a working root or checkout holding it fails
  at start, naming the folder and saying to delete it. Nothing reads it, nothing migrates it.
- **The guard has two convergence points.** The provisioner (`provisionWorktree`'s `ignored`, and
  `checkRepository`): the host writes `/.flow-state/data/harness-manager/` into the common git dir's
  `info/exclude`, and rewrites it before each git command the host runs, then `ignoredProblem`
  runs on `ask/` and on `replies/`. And settlement: a branch whose `git diff --name-only
  <base>..HEAD` touches `.flow-state/`, data included, is refused whatever the ignore state, since
  Cursor, and Claude Code where `.git` sits inside the checkout, can write `info/exclude`. A coding
  run therefore can't change a repository's own `.flow-state/` either. Every checkout kind passes through it: a
  worktree's rule goes in the common dir, a clone's in its own `.git/info/exclude`.
- **The tracked-file refusal** keeps `isAskMarkerPath` for `ask/` (direct `\d+-\d+.md` children)
  and refuses any tracked file under `replies/`.
- **`data/.gitignore` stays a convenience** written by `dataDir` (ER-2), never counted as a guard.
- **The ER-1 repository check** lives here: a test that fails on `.fsdev` or a hand-built
  `.flow-state` path outside `core/flow-state-dir`, `resolveScopes` and `dataDir`, with a planted
  violation run once to see it fail.
- **The goals and labs**: this issue changes their `.fsdev` spellings only; FIX-3170 moves them.
  The second to merge rebases (the epic's seam).

## Implementer notes

- **Build the `info/exclude` line from the names module** (review N3), so ER-1's check covers it.
- **Out of scope: denying the git dir at the harness level**, as Codex's sandbox does. It is defence
  in depth; the settlement refusal holds without it.
- **Three of the 25 files are FIX-3169's too** (review N7): `teammates/.gitignore`,
  `teammates/server/open.ts` and `teammates/screenshots.mts`. This issue changes only their
  `.fsdev` spellings; FIX-3169 deletes or moves them. The second to merge rebases.

<a name="amendment-bash-root"></a>
## Amendment · the bash tools' channel (2026-12-11)

The approved line said `RuntimeConfig` reaches none of the writers. That holds for the
stores, the attachments and fsdev's store, which are built before any request runs. It does
not hold for the bash tools: they run inside a request, and `ctx.settings` already reaches
them through it (`engine/src/execution/runAction.ts`, `runView.ts`). Their root today is
`process.cwd()` (`tools/src/bash/blocks.ts`). The other way, a `root` option on each bash
tool, would leave every tool not given one (all of `fsdev run`, any kit app that doesn't wire
it) writing to the shared `data/app/`. That would break "Who hits the fallback" below and D1's
one-folder promise.

| | |
|---|---|
| **Changes** | The "not a channel" line is narrowed to the writers built before any request runs. The block context gains one optional, read-only field, `dataRoot` (a public `@flow-state-dev/core` type). The bash run-folder sweep moves from construction to first use |
| **Keeps** | D1, every other writer's channel, "Who hits the fallback", the epic's ER-1 and ER-9 |
| **If wrong** | One public context field a later spec may want back out |

**What would change my mind:** the block context being meant to stay exactly as it is (the
boundary type-test on `BlockContext`), or bash scratch folders being fine outside the app's
folder. Either one makes a per-tool option, with its shared fallback, the call.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Read `.fsdev/` once and move it | A dual-read, BP-034 |
| Each package's own subfolder | D1 |
| A `root` option on each bash tool | Every tool not given one, all of `fsdev run` included, falls back to `data/app/`: one app's data in two folders ([amendment](#amendment-bash-root)) |
| Run files in the checkout's git dir | Epic D3: a worktree's git dir is outside the run's reach |

## Analysis

2026-12-10 · watermark 2026-12-10 · run over the spec set. **Right approach.** Reuse: every row
reuses or moves an existing writer; the only new code is the `info/exclude` writer and the
refusal, both epic decisions. Concern recorded: the file count moved from 22 to 25 since the
epic's watermark, so the implementer re-derives it with the repository check, not this table.

## How it got here

- **Draft** — framed as one root for every writer and the epic's D6 guard; the host hands down
  `dataRoot`; harness-manager stays at `data/harness-manager/` in the checkout.
- **Round 1** — settlement refuses a branch touching `.flow-state/`, and `info/exclude` is
  rewritten before each host git command (Cursor's security review; amends epic D6); each writer's channel named (not `RuntimeConfig`); the engine's fallback moved onto
  `core/flow-state-dir`'s pure path function; the fallback's callers named.
- **Amendment, 2026-12-11** — found while implementing: the bash tools run inside a request,
  so the root reaches them on the block context; the "not a channel" line narrowed to the
  writers built before any request runs; the run-folder sweep moved to first use.
