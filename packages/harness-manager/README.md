# @flow-state-dev/harness-manager

A task-board worker that turns a task on the board into a supervised coding run, with the coding agent as a slot you fill.

```bash
pnpm add @flow-state-dev/harness-manager @flow-state-dev/workspace @flow-state-dev/claude-code
```

```ts
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { harnessManager } from "@flow-state-dev/harness-manager";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";

const manager = harnessManager({
  boardCollectionId,
  boardCollection: tasks,
  tenant,
  mode: {
    name: "implement",
    instructions: (run) => run.task.goal,
    doneWhen: { check: (run) => run.stopReport === "finished" },
  },
  workspace: localRepoWorkspaceHost({ root: "/srv/runs", repo: "/srv/app", baseRef: "main" }),
  runTimeoutMs: 30 * 60_000,
  harness: claudeCodeHarness().agent,
});
```

An app that reads the manager's settings from its own environment can refuse bad ones at its own door with the guards the package exports: `assertCheckoutRootUsable(root)`, `assertBaseRefExists(repo, baseRef)`, `assertDistinctRepository(name, repo, hostPaths)` and `assertPositiveInt(label, value)`, for a timeout in milliseconds.

For Workforce apps, `harnesses()` from `@flow-state-dev/harness-manager/kit` runs each coding task on the harness its coder's `harness:` line names. See [Harnesses](https://flow-state.dev/docs/catalog/harnesses).

Reference: [the `harness-manager` section of the Flow State API reference](https://flow-state.dev/docs/reference/api/harness-manager).
