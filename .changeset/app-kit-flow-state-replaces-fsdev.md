---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/app": minor
"@flow-state-dev/fsdev": minor
"@flow-state-dev/tools": minor
"@flow-state-dev/workspace": minor
"@flow-state-dev/harness-manager": minor
---

`.fsdev/` is replaced by `.flow-state/data/<app>/`, and a coding run's files stay out of git with no `.gitignore` line (FIX-3177).

- **One data folder per app.** `createFlowState({ dataRoot })` names it; `createAppCli` passes `dataDir(workingRoot, app)`. A durable profile's default attachments go under `<dataRoot>/blobs/<profile>`, and every block reads the folder as `ctx.dataRoot`. An app that names none uses `<cwd>/.flow-state/data/app/` (`flowStateDataPath(cwd, "app")` from `@flow-state-dev/core/flow-state-dir`).
- **fsdev** keeps its local store in `.flow-state/data/fsdev/` (`fsdev.db`, or the JSON files with `--store filesystem`); `fsdev dev --app` names the folder for the app it serves.
- **Bash workspaces** sit under `<dataRoot>/workspaces/`, read from `ctx.dataRoot`. The sweep of dead `run` folders runs on a tool's first use, per data root, not when the tools are built. The keep marker is `.flow-state-keep`. `workspacesRoot(root)` is `<root>/workspaces`: pass the data root.
- **`.fsdev/` is refused by name** where a host starts (`fsdev run`, `dev`, `chat`, `serve`, an app's `init`, `start` and `doctor`, `createFlowState` with no `dataRoot`, and a coding run's checkout). Nothing reads, moves or migrates it: move what you keep and delete it. `OLD_LAYOUT` and `oldLayoutProblem` are exported from `@flow-state-dev/core/flow-state-dir`, and `createAppCli({ oldLayout })` adds an app's own old paths to the list.
- **Coding runs need no `.gitignore` line.** A run's question and reply files live in `<checkout>/.flow-state/data/harness-manager/`. The host writes `/.flow-state/data/harness-manager` into the repository's `info/exclude` before it provisions and before it commits a contained turn (`commitTurn({ exclude })`). A branch with any commit of the run's own that touches `.flow-state/` (each commit read, after the completion check's commands ran; changes the base made don't count) is refused when the run settles, and landing lands only the commit that check passed: `LandTarget.checkedCommit`, refused `moved-since-check` when the branch moved since. A repository is still refused when it tracks a run file, or when its own `.gitignore` un-ignores the folder. `checkRepository` counts the host's line. `ASK_MARKER_IGNORE_RULE` is removed from `@flow-state-dev/harness-manager`: no repository needs the line any more. A landing a check passed carries that commit through the merge or push, so a commit made since never lands.

Docs: the app kit's folder story (FIX-3176's) says `data/<app>/` holds the store, attachments and bash workspaces, and that `.fsdev/` is refused by name. The harness-manager and coding-run pages drop the `.gitignore` line target repositories needed, and say what settlement refuses. The fsdev reference names `.flow-state/data/fsdev/` as the local store.
