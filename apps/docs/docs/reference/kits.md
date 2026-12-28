---
title: Kits and slots
type: reference
description: "The fields of defineKit, keyed, list and hooks slots, slots filled from files, install order, fill and without, the harness kit's options, modes and run settings, and every refusal that stops an app from starting."
---

# Kits and slots

A kit is a feature an app installs: it brings flows, and often reads files the app owns. A slot is an opening a kit leaves so other kits can add to it, such as the harness kit's list of coding agents. [Kits and slots](../concepts/kits-and-slots.md) explains the idea. This page is the exact surface.

:::caution Experimental
Kits are experimental. `defineKit`, slots and the kit options can change between releases.
:::

The tables use the `support` app, which installs `workforce` and `harnesses`. The framework also ships a [`workstreams` kit](../build/workstreams.md).

```ts title="fsdev.config.ts"
import path from "node:path";
import { fileURLToPath } from "node:url";
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { codexHarness } from "@flow-state-dev/codex";
import { cursorHarness } from "@flow-state-dev/cursor";
import { createFlowState } from "@flow-state-dev/engine";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";

const appRoot = path.dirname(fileURLToPath(import.meta.url));
const workspace = localWorkspaceHost({
  root: ".flow-state/data/support/runs",
  remotes: { allow: [] },
  localRepositories: [appRoot],
  source: () => ({ kind: "repo", repo: appRoot }),
});

export const app = createFlowState({
  kits: [
    harnesses({ workspace }),
    workforce({ agent: { model: "openai/gpt-6-luna" } }),
  ],
  fill: {
    [harnesses.slots.harnesses]: [
      claudeCodeHarness(),
      claudeCodeHarness({ plan: true }),
      codexHarness(),
      cursorHarness(),
    ],
  },
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
});
```

`harnesses` is listed first and installs after `workforce`, which it requires. `fill` is the app's own contribution to a slot, and `folders` names the [folders kits read](#slots-filled-from-files).

| Kit | Import | Requires | Declares |
| --- | --- | --- | --- |
| `workforce` | `@flow-state-dev/workforce/kit` | none | `workerFlows` (keyed), `uses` (list), `flows` (keyed), `sessionFields` (keyed), `hooks` ([points](#workforce-hook-points)), and one [file slot per convention](#workforce-file-slots) |
| `harnesses` | `@flow-state-dev/harness-manager/kit` | `workforce` | `harnesses` (keyed by each entry's `id`) |

The harness kit's options are under [The harness kit](#the-harness-kit). What it fills in Workforce's slots is on [Harness runs](./harness-runs.md#what-the-kit-adds).

## `defineKit` fields

`defineKit(definition)` from `@flow-state-dev/core` returns the kit's factory. An app calls the factory with the kit's config.

| Field | Required | What it is |
| --- | --- | --- |
| `name` | yes | Lowercase letters, digits and single hyphens, at most 64 characters, not `_meta`, not a Windows device name such as `con`. Unique in an app. It is half of every slot key. |
| `config` | no | A Zod schema the factory checks its argument against. Omitted: the kit takes no config. |
| `requires` | no | Factories of the kits this one depends on. It installs after them and may fill their slots, and the slots of any kit they require in turn. |
| `slots` | no | The slots this kit declares, by name. Only a kit that requires this one can fill them. |

| Field | Required | What it is |
| --- | --- | --- |
| `contributes` | no | `({ config, slots, hasSlot }) => record`. Returns what this kit puts in the slots of the kits it requires, keyed by slot key. |
| `install` | yes | `({ config, slots }) => { flows, onStarted? }`, sync or async. Builds the flows the kit serves. |

- `config` is the parsed config. `slots` is the kit's own slots, each merged and checked.
- `contributes` runs after every kit that requires this one has contributed, and after the app's `fill`. It can run more than once in a start (again once files are read), so have it only return a value.
- `hasSlot(slotKey)` says whether an installed kit declares that slot, such as `"workforce.hooks"`. Filling a slot nothing declares is refused, so a kit that also runs beside a version of another kit without a slot can check first and fill another.
- `install` returns `{ flows }`, the flows the kit serves. They are served beside the app's `flows` and registered at `ready()`.
- `install` can also return `onStarted(host)`, sync or async. It runs once per process when the app begins serving: its HTTP router is built, or a job-queue worker starts processing. A process that serves nothing, such as a one-off `fsdev run`, does not run it. Start-up does not wait for it. If it throws, the error is logged with the kit's name and the next start runs it again. [Work once the app is serving](../concepts/kits-and-slots.md#work-once-the-app-is-serving) shows a use.
- `host` is a `KitStartedHost` from `@flow-state-dev/core`. `host.userCells()` resolves to every user cell the app's store holds, as `{ userId, orgId, cell }`, one per user per organization. `host.readUserResources(cell, keyPrefix)` resolves to that cell's stored resources whose key starts with `keyPrefix`, as a record from storage key to `{ state }`. Pass `cell` back as given.
- `host.signal` is an `AbortSignal` that aborts as `dispose()` begins. If your start-up work starts a process or waits on one, end it then. `dispose()` gives start-up work up to five seconds before the stores close. The engine always passes `signal`; code that builds a `KitStartedHost` itself, such as a test double, may leave it out.
- The factory takes the kit's config. When the schema accepts `{}`, the argument is optional.
- The factory carries `kitName`, `configSchema`, `requires` and `slots`, an object from slot name to slot key. For a kit named `board` with slots `columns` and `cards`, `board.slots` is `{ columns: "board.columns", cards: "board.cards" }`. A hooks slot has [one key per point](#hooks-slots).
- Calling the factory returns a `KitInstance` with `kitName`, `definition`, `config` (as parsed), `withheld` (the contributions `without` has dropped) and `without`.
- A kit's definition must not import Node modules.

A kit that fills `harnesses` writes the key through the factory, so it never spells the string:

```ts title="src/kits/review-harness.ts"
import { codexHarness } from "@flow-state-dev/codex";
import { defineKit } from "@flow-state-dev/core";
import { harnesses } from "@flow-state-dev/harness-manager/kit";

export const reviewKit = defineKit({
  name: "review-harness",
  requires: [harnesses],
  contributes: () => ({
    [harnesses.slots.harnesses]: [{ ...codexHarness(), id: "codex-review", label: "Codex review" }],
  }),
  install: () => ({ flows: [] }),
});
```

The entry is a plain harness value with its own `id`, which becomes its key.

### The harness value

A harness value is one coding agent, as a plain object: the `Harness` type from `@flow-state-dev/core/harness`. `claudeCodeHarness()`, `codexHarness()` and `cursorHarness()` each return one, and `harnessSchema` from the same subpath is what the slot checks an entry against.

| Field | Required | What it is |
| --- | --- | --- |
| `id` | yes | The slot key: what a worker's `harness:` names, and what readiness rows are keyed by |
| `label` | no | The name a user sees, such as `Codex`. Defaults to `id` |
| `agent(feeds)` | yes | Builds the block one run runs, from the `HarnessFeeds` its runner hands it |
| `readiness(options?)` | yes | Checks, with no run, whether this machine can run it. Answers a `HarnessReadiness` |
| `pass` | yes | The environment variable names a run is given, beside `HARNESS_BASE_PASS` from `@flow-state-dev/core/harness`: the shell's own, such as `PATH` and `HOME`, and the proxy settings |
| `defaultModel` | no | The model a run uses when its task names none |

| Field | Required | What it is |
| --- | --- | --- |
| `models(options?)` | no | Lists the models it offers |
| `usage(options?)` | no | Reads how much of its subscription the machine has used |
| `access` | no | The value's own access level: `"read-only"`, `"contained"` or `"full"`. Every run of it is narrowed to at most this |

- `claudeCodeHarness()` has the id `claude-code` and names no `defaultModel`. `claudeCodeHarness({ plan: true })` has the id `claude-code-plan` and `access: "read-only"`. Fill both for an app with workers that change code and workers that only plan.
- `codexHarness({ model })` and `cursorHarness({ model })` set `defaultModel`. `cursorHarness()` with no model names `"default"`, Cursor's own pick.
- Each factory takes `access`, and `extraEnv`: variables set on every run, as values.
- A model is a `HarnessModel`: an id, or `{ id, params }`. Two values with one id and different `params` are different models. `harnessModelId(model)` and `harnessModelLabel(model)` read one, and `harnessModelSchema` checks one.
- A value whose `access` is `read-only` is a plan harness. [Run settings](#run-settings) says what that changes.

The access levels, and which of them each agent can hold, are on [Harness runs](./harness-runs.md#access). The `feeds` are on [Harness runs](./harness-runs.md#the-result-handle).

## Keyed and list slots

Declare a slot with `slot.keyed(schema, options?)` or `slot.list(schema, options?)`, both from `@flow-state-dev/core`. Every entry is checked against the schema, and `install` receives the parsed value, with defaults applied.

| Slot | An entry is | `install` receives | Two entries with one key |
| --- | --- | --- | --- |
| `keyed` | A record, or an array of entries that each carry a string `id`, which becomes the key | A read-only record with no prototype | Refused, naming both. The app's `fill` counts as a contributor. |
| `list` | One entry or an array, appended | A read-only array | Not applicable |

A list holds entries in install order, whatever order `contributes` ran in, then any from files, then the app's `fill`. Install order follows the app's list except where a kit waits on a kit it requires. A slot nobody contributes to is an empty record or an empty array, so `install` always receives every slot its kit declares.

| Option | What it does |
| --- | --- |
| `files`, `read` | [Fill the slot from files](#slots-filled-from-files). The two go together. |
| `required: true` | The app does not start unless a file or code fills the slot. |
| `authored: true` | List slots only. `install` receives each entry as `{ author, value }`. Refused on a keyed slot. |

`author` comes from where the entry came from, never from the entry itself: `kit "<name>"` for a kit's `contributes`, `the app` for the app's `fill`, `plugin "<name>"` for a plugin's file, and `the user folder` or `the working folder` for a scope folder's own file. `AuthoredEntry` and `AuthoredListSlot` are the types, from `@flow-state-dev/core`.

## Hooks slots

A hooks slot takes blocks to run at named points in a flow. Declare it with `slot.hooks({ point: hook }, options?)`, where each `hook` is a hook point (`defineHook`).

| Part | Rule |
| --- | --- |
| Keys | One per point: `owner.slots.<slot>.<point>`, such as `workforce.slots.hooks.taskSettled`. The slot can't be filled whole. |
| `.at("<block>")` | Comes before the point: `workforce.slots.hooks.at("task-settled").taskSettled`. The fill runs only at the one hook block of that name. Block names can repeat, so a flow with none or more than one is refused as it is built. |
| `.at()` on `requestStarted` or `requestFinished` | Refused. The request raises them, not a block. |
| Filling it | From `fill`, or from a kit's `contributes`. A block or an array of blocks. |
| Order | The hook block's own fills, then each point's fills in install order, the app's last. |
| What `install` receives | A list of `HookSlotFill`: `hook`, `at?`, `block`, `origin?` (`path`, `scope`, `plugin`, for a fill from a file). |
| A fill in code that no flow of the slot's kit runs | The app does not start. A fill that runs in one of the kit's flows and not another is fine. |
| A fill from a file that no such flow runs, or for a point the slot doesn't take | A `never runs:` line in the [install report](#the-install-report). The app stops only when the file's plugin requires it. |

`HooksSlot`, `HookSlotFill` and `HookSlotKeys` are exported from `@flow-state-dev/core`.

### Workforce hook points

`workforce.slots.hooks` takes three points, on every worker flow: the built-in ones and any of yours that spreads `installation.session()`.

| Point | Runs |
| --- | --- |
| `requestStarted` | As a request starts. |
| `requestFinished` | As a request ends. |
| `taskSettled` | As a conversation that filed a task hears how it ended. The fill takes `{ notice, task, board }`. |

- Workforce's own fills run first on each point. They mark a user's message on a worker's `respond` action as a user's turn, seed the app's declared routines when a worker request ends, and, when a task has failed for good, report it to the Error Reporter and end its subscriptions. Your own worker flow gets the mark on its `respond` action without adding a step.
- `taskSettled` runs before the flow's own handling of the notice, in a step named `task-settled`. The step waits for its fills. One that throws fails the step, so the notice stays owed and is sent again: write a fill that is safe to run twice.
- `notice` carries `boardId`, `taskId`, `attempt` and `ending` (`completed`, `errored`, `retried` or `cancelled`), with `output` or `error` when there is one.
- An ending no conversation hears runs no `taskSettled` fill. It goes to the board's `onUndeliverable`.
- These are not answer points. To run something before or after an agent answers, add a mixin to `workforce.slots.uses`.

## Slots filled from files

`slot.keyed` and `slot.list` take `{ files, read }`: a glob such as `"notes/*.md"`, and a reader handed one file at a time. `slot.hooks(points, { files, read })` does too, and its reader returns blocks by point name. A `files` glob is relative, with no `..`.

| The reader gets | What it is |
| --- | --- |
| `path` | The file's path under the folder or plugin it was found in. |
| `scope` | `"user"` or `"folder"`. |
| `plugin` | The plugin's name, or `undefined`. |
| `text` | The file's text, as UTF-8. |
| `neighbour(path)` | The text of a file beside or below this one. An absolute path, `..`, a symlink or a missing file fails the start. |

A keyed slot's reader returns a record of entries. A list slot's returns one entry or an array.

The app names the folders once, in `createFlowState({ folders })`. With no `folders`, no slot is filled from files.

```ts title="fsdev.config.ts"
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFlowState } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";

const appRoot = path.dirname(fileURLToPath(import.meta.url));

export default createFlowState({
  kits: [workforce()],
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
});
```

| `folders` key | What it is |
| --- | --- |
| `scopes` | `{ path, scope }` entries, lowest first: at most one `"user"` and one `"folder"`. The folder scope is your app's own folder or a `.flow-state/`. |
| `trusted(path)` | Whether to read a `"folder"` scope. Omitted: none is read. The user scope needs no answer. |
| `enables(path)` | The plugins a scope enabled, each with the tree hash recorded when it was added. Omitted: none. |
| `plugin(root)` | The host's check of a plugin's manifest. Omitted: no plugin fills anything. |

| Rule | Detail |
| --- | --- |
| What is walked | A `.flow-state/` and its plugins are read whole. Any other folder is read only where a slot's glob reaches, so the rest of your app is never walked. |
| Plugins | `plugins/<name>/` inside a `.flow-state/`, read only when its tree hash (`treeHash` from `@flow-state-dev/engine/folder`) matches the one `enables` recorded and `plugin` accepts it. See [Plugins](../build/plugins.md). |
| One key, two files | In one scope, the app does not start. Across scopes, the later scope wins. |
| Symlinks | The app does not start. |
| A file no slot reads | A line in the install report. The app starts. |
| When | At `ready()`, before any `install`. |

`PLUGINS_DIR`, `PLUGIN_MANIFEST` and `PLUGIN_KIT_DIR` from `@flow-state-dev/core/flow-state-dir` name the plugin layout.

### The install report

When there is something to say, every start prints it to stderr, and `(await app.getRuntime()).installReport` holds it:

| Field | Lists |
| --- | --- |
| `skipped` | Files no slot reads, grouped by folder. |
| `notTrusted` | Folder scopes not read. |
| `notEnabled` | Plugins not read, each with why. |
| `deadHookFills` | Hook fills from files that never run. |

### Workforce file slots

| Slot | Filled by |
| --- | --- |
| `workers`, `teams` | `WORKER.md` and `TEAM.md` files. |
| `skills`, `packages`, `resources`, `references` | The files of each, at [any level](./workforce-folder.md#paths-the-kit-reads). |
| `instructionFills` | [Instruction slot](./workforce-folder.md#instruction-slots) files, or `{ worker, slot, text }` from code. Authored. |
| `code` | The code files `fsdev gen` registers, checked against `generated`. |

## Who may fill a slot

A kit fills a slot by naming the owner's factory: `{ [owner.slots.name]: entries }`. The key is `<kit>.<slot>`.

- A kit may fill the slots of a kit it requires, directly or through another. If `d` requires `c` and `c` requires `b`, `d` may fill `b`'s slots.
- The app's `fill` may fill any declared slot, with no requirement check.
- A fill of a slot no installed kit declares is refused, from a kit or from the app.

## Install order

| Rule | Detail |
| --- | --- |
| Dependency order | Each kit installs after every kit it requires, whatever order the app listed them in. `[d(), b(), c()]` installs `b`, `c`, `d`. |
| Listed order | Each step installs the first kit in the app's list whose required kits are already installed. A kit waiting on a requirement is skipped, so two kits that do not require each other can install in the opposite order to the list. |
| A required kit must be listed | Requiring a kit that is not in `kits` is refused. |
| Contributions | `contributes` runs dependents first, so a kit's slots are finished before it reads them. Every contribution is merged before any `install` runs. |
| Two moments | `createFlowState(...)` is synchronous and plans the kits: order and the slots filled in code. `ready()` reads the folders, then runs every `install` in order. |

`requires` takes a factory, so a kit can only require a kit defined before it.

## `fill` and `without`

`fill` is an option of `createFlowState`: a record from slot key to entries. A keyed slot takes a record, or a list of entries that each carry a string `id`. A list slot appends the app's entries after every kit's. A hooks slot takes a block or an array of blocks under a point's key.

Harnesses show both ways to fill a slot. `claudeCodeHarness()`, `codexHarness()` and `cursorHarness()` return a plain harness value and install nothing, so the app puts them in `fill`. A kit that requires `harnesses` can fill the slot from its `contributes`, as `reviewKit` does above.

`without(slotKey, key?)` is a method on a kit instance. It returns a copy of the kit with its contribution to `slotKey` dropped. List the copy in `kits`.

```ts title="fsdev.config.ts"
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { codexHarness } from "@flow-state-dev/codex";
import { createFlowState } from "@flow-state-dev/engine";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";

const appRoot = dirname(fileURLToPath(import.meta.url));

const workspace = localWorkspaceHost({
  root: ".flow-state/data/support/runs",
  remotes: { allow: [] },
  localRepositories: [process.cwd()],
  source: () => ({ kind: "repo", repo: process.cwd() }),
});

export const app = createFlowState({
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
  kits: [
    workforce({ agent: { model: "openai/gpt-6-luna" } }),
    harnesses({ workspace }).without(workforce.slots.workerFlows, "coder"),
  ],
  fill: { [harnesses.slots.harnesses]: [codexHarness()] },
});
```

The app above keeps the harness kit's views and drops its `coder` flow, for an app with a coding flow of its own.

| Call | What it drops |
| --- | --- |
| `kit().without(slotKey)` | The whole of that kit's contribution to the slot. Other kits' entries stay. |
| `kit().without(slotKey, key)` | One key of a keyed slot. The kit's other entries stay. |
| Chained `without` calls | They add up. Each returns a new instance and leaves the original as it was. |

A dropped entry is not checked against the slot's schema and cannot collide with another. A `key` on a list slot has no effect, and a `without` naming a slot the kit does not contribute to does nothing and raises no error.

A drop can break a worker that depended on it. A worker file that says `flow: coder` in the app above is refused at `ready()`; the message is on [Workforce](./workforce.md).

## The harness kit

`harnesses(config)` from `@flow-state-dev/harness-manager/kit` runs coding tasks on the harness values in its slot. Its flows are served through Workforce's slots. It fills three of them: `workerFlows` with the `coder` flow, which every coding worker's file names in `flow:`; `flows` with the `harnesses` flow, which holds the kit's views; and `uses` with harness readiness. [Harnesses](../catalog/harnesses/index.md) is the guide, and [Harness runs](./harness-runs.md) covers one run.

**With no `workspace`, coding is off.** `harnesses({})` serves the `harnesses` flow's `codingBoard` view, which task cards read, and nothing else: no `coder` flow, no readiness context on workers, no `readiness` view and no readiness check, even with `logReadiness`. An empty `harnesses` slot is fine then, and whatever fills it is not checked or offered.

### Options

`HarnessesConfig` is the type. An unknown key is refused when `harnesses(config)` is called, as under [Calling a factory](#calling-a-factory).

| Option | Type | Default | What it does |
| --- | --- | --- | --- |
| `workspace` | `WorkspaceHost` | none | Where each run works and where its files come from, such as `localRepoWorkspaceHost({ root, repo, baseRef })` from `@flow-state-dev/workspace`. Absent: coding is off. See [workspace options](./harness-runs.md#workspace-options) |
| `modes` | record of name to mode | the kit's `default` mode | The kinds of work a task can name. See [Modes](#modes) |
| `defaultMode` | mode name | `default` | The mode written on a task that names none |
| `project` | boolean | `false` | A task works in its session's project: it needs one, runs in its checkout and passes the project's checks in place of `checks` |
| `branchPrefix` | string | `fsd/` | What each run's branch starts with |

| Option | Type | Default | What it does |
| --- | --- | --- | --- |
| `checks` | `{ commands, timeoutMs? }` | none | Commands a run that changed files must pass in its checkout. `timeoutMs` bounds them together, 10 minutes by default |
| `screenshots` | `{ commands?, timeoutMs?, env? }` | none | Photographs the screens a run changed, before and after, once its checks pass, for the review. Never decides done. `timeoutMs` is 10 minutes by default. With `project`, the kit runs the project's screenshot commands in place of `commands`, and only when `screenshots` is set, so pass `screenshots: {}` to use them |
| `review` | boolean | `false` | A run that committed waits for a user's review before its task completes. A worker's `review: true` turns review on when this is off. A worker's `review: false` does not turn it off when this is on |
| `pullRequests` | boolean | `true` | A task whose run opened a pull request waits for it to merge or close |
| `approveTools` | boolean | `false` | A run asks the user before its tool calls. Needs a harness that asks per call, which Claude Code does, and a host with durable execution |
| `replies` | a review-reply poster | none | The poster a run's replies to review comments go through, such as Workforce's [`operatorGitHub(…).reviewReplies`](./workforce.md#operatorgithuboptions) |

| Option | Type | Default | What it does |
| --- | --- | --- | --- |
| `idleTimeoutMs` | positive integer | 20 minutes | How long a run's harness may send nothing before the run is stopped and the attempt fails |
| `runTimeoutMs` | integer, 0 or more | 4 hours | A cap on one run's total time. `0` turns it off |
| `onPullRequestRecorded` | function | none | A function that returns what watches each pull request a run opens, such as Workforce's `(installation) => followPullRequest({ providers, installation })`, so the run's session receives its reviews, comments and CI. See [Harness runs](./harness-runs.md#following-a-runs-pull-requests) |
| `worker` | `{ settings?, resources?, actions? }` | none | What the app adds to the `coder` flow: `settings` a worker's file may set (a Zod schema by key), `resources` the flow declares, and `actions` it serves beside its own, as `(installation) => actions`. They do not change how a run behaves |
| `logReadiness` | boolean | `false` | Checks every harness once the app serves and logs a table. A missing sign-in never stops the app. A process that serves nothing, such as `fsdev run`, prints no table, and neither does an app that stopped first |
| `exposeAccount` | boolean | `false` | Gives the `readiness` view's callers who each harness is signed in as. See [Readiness](#readiness) |

A run settles on its mode's done check, then its pull requests and its review. [Harness runs](./harness-runs.md#what-marks-a-runs-task-complete) has the order.

`codingDrainBudgetMs(options)` answers how long a shutdown should wait for a run in progress. It takes the same `checks`, `project`, `screenshots`, `modes`, `defaultMode`, `idleTimeoutMs` and `runTimeoutMs` you give the kit. Pass its answer to `createFlowState` as `dispatchDrainTimeoutMs`.

### Modes

A mode is one kind of coding work: how a run is told what to do and when it counts as done. A task names its mode, and each mode's runs are kept apart from the others'.

```ts title="src/lib/coding-modes.ts"
import type { CoderMode } from "@flow-state-dev/harness-manager/kit";

export const codingModes: Record<string, CoderMode> = {
  implement: {
    instructions: (run) => `Implement issue ${run.trackerIssue}. ${run.task.goal} Commit what you change.`,
    doneWhen: (run) => run.stopReport === "finished",
    requires: ["issue"],
  },
  answer: {
    instructions: (run) => `Answer in full and change nothing. ${run.task.goal}`,
    doneWhen: { check: (run) => run.answer !== null, timeoutMs: 5_000 },
  },
};
```

Pass it as `harnesses({ workspace, modes: codingModes, defaultMode: "answer" })`.

| Field | Required | What it is |
| --- | --- | --- |
| `instructions` | yes | `(run) => string`, sync or async. The run's prompt, rebuilt each time the run starts or wakes. `run.task` holds the task's `goal`, `title`, `context` and `input` |
| `doneWhen` | yes | `{ check, timeoutMs?, validate? }`, or the check function alone. `check(run)` answers a boolean or a `ModeDoneVerdict`. `timeoutMs` is a minute when unset. `validate(workspace)` runs at start and throws to refuse the workspace |
| `workspace` | no | A workspace host for this mode's runs. Absent: the kit's |
| `requires` | no | The task-input fields a task in this mode needs: `"issue"`, `"project"` |
| `project` | no | This mode's runs work in their task's project and run its checks, whatever the kit's `project` says. Whether a task must have a project to be filed is decided by the kit's `project` option alone |

- With no `modes`, the kit has one mode, `default` (`KIT_MODE`): the kit's coding brief with the worker's own instructions, done when the harness reports it finished.
- A `default` entry is completed from the kit's, so `modes: { default: { instructions } }` keeps the kit's done check and workspace. Any other entry needs `instructions` and `doneWhen`.
- The kit's `checks` and `screenshots` wrap every mode: a run that changed files must pass `checks` as well as its mode's check.
- A run's branch and checkout carry its mode's name. Two tasks in different modes never share a run.
- A `ModeDoneVerdict` is `{ done, reason?, checks?, screenshots? }`. `reason` reaches the next attempt as feedback.
- The package root exports the types `ModeSpec` (`{ name, instructions, doneWhen }`), `ModeDoneVerdict` and `ModeRunContext`, and `commandCheck(mode, options)`, which takes a `ModeSpec` and returns one that is done only when its own check and then the commands pass.

Bad mode config stops the app at start, naming the mode. The messages are under [What stops an app from starting](#at-createflowstate-the-entries).

### A coding task's input

A task for a coding worker names its work in `input`. Which coding agent runs it is settled by the coder it is assigned to.

```json title="A createTask call"
{ "title": "Ship the cart fix", "goal": "Make cart.test.ts pass.", "assignee": "engineering.coder", "input": { "mode": "implement", "issue": "SHOP-142" } }
```

| Field | Who writes it | What it is |
| --- | --- | --- |
| `mode` | the filer | One of the app's modes. Absent: the app's `defaultMode` is written on the task at filing |
| `issue` | the filer | A tracker key: letters and digits joined by single `-` or `_`, at most 64 characters |
| `model` | the filer | A model of the coder's harness, as an id or `{ id, params }`, such as an effort. Absent: see [Run settings](#run-settings) |
| `harness`, `plan`, `harnessFeature` | nobody | Refused by name |
| `doneWhen`, `workspace` | nobody | They belong to a mode. A filer's values are dropped |
| any other field | the filer | Kept as sent |

Every write that files a task for a coding worker, or moves one onto it, is checked. A refused write stores nothing, and its message says what to do:

| Code | When |
| --- | --- |
| `mode_unknown` | `mode` is not one the app registered. The message lists the modes there are |
| `mode_needs_input` | The mode's `requires` names a field the task lacks. The message names the field |
| `issue_malformed` | `issue` is not a tracker key |
| `model_unlisted` | The coder's harness doesn't list `model`. The message lists what it does. A list that can't be read refuses nothing |
| `harness_refused`, `plan_refused`, `harnessFeature_refused` | The task carries that field |

The mode and its `requires` are checked again when the task is claimed. A task refused there fails with an error that starts with the code. A stored task this check never passed fails at its claim with `task_outdated`: file it again.

`isCheckedCodingTask(task)` from the kit subpath answers whether this check wrote a stored task's input. Ask it before reading a stored task's `mode` or `issue` outside the flow: on any other task they are fields a model wrote. `codingTaskInputSchema` and `CodingTaskInput` are the input's schema and type.

### Run settings

Every coding worker names its `harness:`. A worker that names none stops the app at start, unless the app filled exactly one harness.

```md title="workforce/teams/engineering/workers/coder/WORKER.md"
---
description: Writes the shop's code.
flow: coder
harness: codex
---

Keep changes small and commit them.
```

| Setting | Taken from |
| --- | --- |
| Harness | The worker's `harness:`, else the only one filled |
| Model | The task's `model`, else the harness's `defaultModel`, else the default its `models()` list marks |
| Plan run | Whether the harness is a plan harness (`access: "read-only"`) |
| Review | The kit's `review` or the worker's `review:` |
| Mode | The task's `mode` |

The first claim freezes these for the task's whole life. Later attempts read the frozen values, and so do steers (messages sent to a running task), messages from other workers, and lines typed in the run's session. A change to a worker file or a kit default reaches only tasks not yet claimed.

| Case | What happens |
| --- | --- |
| The harness doesn't list the task's model at the claim, `params` included | The run uses the harness default. The refusal is on the task's [coding board](./harness-runs.md#the-coding-board) row as `modelRefused` |
| A plan run changes its checkout | The attempt fails, naming what it wrote |
| This machine can't run the harness | The task fails with the [readiness](#readiness) reason and remedy. It never moves to another harness |
| The frozen harness is missing from the app's slot | The task fails with `harness_removed` |

### Follow-ups

A task filed with `followUpOf` continues its root task's run: the same checkout, branch and coding session, with the run settings that run froze. A `model` on the follow-up replaces the run's from then on; a follow-up that names none keeps the model its session last ran on. A follow-up in another mode than its root's has a run of its own.

One task of a run runs at a time. A task claimed while another task of its run is in progress fails that attempt. To keep it waiting unclaimed on a board of your own, pass a claim order from the package root as `taskBoard({ claimOrder })`:

| Claim order | What it does |
| --- | --- |
| `followUpChainClaimOrder()` | Leaves a follow-up pending, with no attempt spent, while another task of its run is in progress |
| `runOwnerClaimOrder()` | The same, and on a board kept per organization never claims a task whose run another user started |

### Readiness

The `readiness` view on the `harnesses` flow has one row per harness filled, read with no session. Its row fields and each agent's check are on [Harness runs](./harness-runs.md#readiness).

- A ready `HarnessReadiness` can carry `credential`, `"login"` or `"api-key"`, and for a login `account`, an email or a plan name. Neither is ever a key or token value, and absent means unknown.
- The view gives every caller `credential`. It gives `account` only with `exposeAccount: true` on the kit, and `null` otherwise. Every user of the app reads the view, so turn it on only where the one user owns the machine. `harnessReadinessView(readiness, { exposeAccount: true })` from the package root is the same switch for a view you install yourself.
- The kit adds the readiness rows to the context of the agent and coordinator flows. `harnessReadinessMixin(readiness)` builds that context entry for a flow of your own.
- In an app that is serving, stopping it ends every check in progress, whether the start log, the view or a task started it. In a one-off process such as `fsdev run`, a check a task started is not stopped.

## What stops an app from starting

Each message names what is at fault: the kit, slot and key, or the file, worker or flow. A refusal comes from:

1. **Calling a factory**, which throws from that call.
2. **`createFlowState(...)`**, which throws a `FlowStateConfigError` synchronously. One problem reads `createFlowState: <problem>`. Several read `createFlowState: the kits can't be installed:` with a `  - <problem>` line each, so every problem shows at once.
3. **`ready()`**, which rejects when a file, a hook fill, a worker or a worker flow is refused. Calling `ready()` again, or `getRuntime()`, rejects with the same error.

In the messages below, `<who>` is `kit "<name>"` or `the app`.

### Calling a factory

| Problem | The message starts |
| --- | --- |
| Config fails the schema | `kit "<name>": its config is invalid: <path>: <message>`, with `(config)` when the path is empty |
| Config given to a kit that takes none | `kit "<name>" takes no config, but was given "<key>"` |
| A bad `harnesses(config)` option: an unknown key, an empty `defaultMode`, `idleTimeoutMs: 0`, a negative `runTimeoutMs`, `checks.timeoutMs: 0`, an unknown key under `screenshots` or `worker`, or a bad `branchPrefix` | The config message above, naming the key |
| Kit name breaks the naming rule | `defineKit: kit name "<name>" must be lowercase letters, digits and single hyphens ...`, thrown by `defineKit`, not by the factory |

### At `createFlowState`: the kit list

| Problem | The message |
| --- | --- |
| A kit listed twice | `kit "<name>" is listed twice; a kit installs once per app.` |
| A required kit not listed | `kit "<name>" requires kit "<needed>", which is not installed.` |
| Kits that require each other | `kits require each other: "<a>", "<b>".` It names every kit that can't be ordered: the kits in the cycle and every kit that requires one of them. |
| A fill of a slot nobody declares | `<who> fills slot "<key>", which no installed kit declares.` |
| A fill from a kit that does not require the owner | `kit "<filler>" fills slot "<key>", but does not require kit "<owner>", which declares it.` |
| A hooks slot filled whole | `<who> fills hooks slot "<key>" whole; fill one of its points` |
| A point a hooks slot doesn't take | `<who> fills "<point>" on hooks slot "<key>", which takes <points>.` |
| `createFlowState({ root })` | ``createFlowState: the `root` option is gone``, naming `folders` |

### At `createFlowState`: the entries

| Problem | The message |
| --- | --- |
| A key given twice | `slot "<key>": the key "<k>" is filled by <first> and by <second>.` The earlier in install order is first. |
| An entry with no `id` for a keyed slot | ``slot "<key>" is keyed, but <who> gave it an entry with no string `id` to key it by.`` |
| A keyed slot given neither a record nor a list | `slot "<key>" is keyed, but <who> gave it something other than a record or a list of entries.` |
| An entry the schema refuses | `slot "<key>": <who> gave an entry its schema refuses: <issues>.` On a keyed slot it reads `gave the entry "<k>" its schema refuses`. |

A kit's `contributes` can refuse too, and that throws from `createFlowState` as well. The harness kit throws for these:

| Problem | The message |
| --- | --- |
| An empty `harnesses` slot, with a `workspace` | ``coder: no harness is filled; fill the harness kit's `harnesses` slot.`` |
| `modes: {}` | ``coder: `modes` registers no mode; omit it for the kit's "default" mode.`` |
| A mode other than `default` with no `instructions` or `doneWhen` | ``coder: mode "<name>" needs `instructions` and `doneWhen`.``, naming the one that is missing |

| Problem | The message |
| --- | --- |
| A mode name that can't be part of a run's key | `coder: mode "<name>" can't name a run`, with the reason or the spelling to use |
| A mode's `workspace` that isn't a workspace host | `coder: mode "<name>" names a workspace that isn't a workspace host` |
| A mode's `requires` naming an unknown field | `coder: mode "<name>" requires "<field>", which a task doesn't carry; a mode can require "issue", "project".` |
| A `defaultMode` that isn't registered | `coder: the default mode is "<name>", which is not registered; its modes are <names>.` |
| A `worker.settings` or `worker.actions` name the flow already has | ``coder: the app's `worker.settings` declares "<name>", which the flow already declares.`` For `worker.actions` naming `respond` or `harness`: ``coder: the app's `worker.actions` declares "<name>", which the flow already serves.`` |

### At `ready()`: folders and slots

`ready()` rejects with `createFlowState: the app can't start; the kits' slots can't be filled:` and one `  - <problem>` line each, across every kit, all at once and before any `install`. A missing scope folder is not a problem: it fills nothing.

| What is wrong | The message |
| --- | --- |
| A symlink, or an entry that can't be read | `Symlinked entry "<path>" — refused for safety`, or `... could not be read` |
| A reader throws | `slot "<key>": the reader of "<path>" in the <scope> scope (<folder>) failed: <message>` |
| Two files in one scope give one key | `slot "<key>": the key "<k>" is filled by <file> and by <file>; withhold one of them.` |
| Two scopes of one kind | `two <kind> scopes, <path> and <path>: ...` |
| A `required` slot nothing fills | `slot "<key>" is required, and nothing fills it` |
| A file a plugin requires that no slot reads | `plugin "<name>" (<path>) requires "<file>" to fill a slot, and no slot in this app reads it.` |

A workforce tree whose files read but don't add up is refused as the kit installs, with `the workforce folder did not load:`. See [Workforce folder](./workforce-folder.md#starting-the-folder).

### At `ready()`: hook fills

After every kit installs, `ready()` rejects with `createFlowState: the app can't start; hook fills no flow runs:`. Each line names who filled it (`the app`, or the kit), the point, the slot, the fill's block, and the points the kit's flows do declare. It covers every fill from `fill` or `contributes`, and a plugin's file the plugin requires. A `.at()` that names no hook block, or more than one, stops the app too, naming the flow.

### At `ready()`: workers and worker flows

`ready()` also refuses a worker whose `harness:` names a harness nobody filled, a worker file that names a flow no kit serves, and a worker flow whose `respond` action is missing or doesn't take a user's message. A coding worker with no `harness:`, where several are filled, is refused with `"harness": name the coding agent this worker runs in`. The other rows are on [Workforce](./workforce.md). Switching the `coder` flow off with `.without(workforce.slots.workerFlows, "coder")` makes a worker that names it fail the same way: ``names flow "coder", which is not in the worker flows passed to hireWorkforce``.
