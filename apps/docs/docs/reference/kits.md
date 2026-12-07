---
title: Kits and slots
type: reference
description: "The fields of defineKit, keyed and list slots, install order, a kit's folder, fill and without, the harness kit's options, modes and run settings, and every refusal that stops an app from starting."
---

# Kits and slots

A kit is a feature an app installs: it brings flows, and often a folder of files the app owns. A slot is an opening a kit leaves so other kits can add to it, such as the harness kit's list of coding agents. [Kits and slots](../concepts/kits-and-slots.md) explains the idea. This page is the exact surface.

:::caution Experimental
Kits are experimental. `defineKit`, slots and the kit options can change between releases.
:::

The tables use the `support` app, which installs the two kits that ship with the framework:

```ts title="fsdev.config.ts"
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { codexHarness } from "@flow-state-dev/codex";
import { cursorHarness } from "@flow-state-dev/cursor";
import { createFlowState } from "@flow-state-dev/engine";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";

const workspace = localWorkspaceHost({
  root: ".fsdev/runs",
  remotes: { allow: [] },
  localRepositories: [process.cwd()],
  source: () => ({ kind: "repo", repo: process.cwd() }),
});

export const app = createFlowState({
  kits: [
    harnesses({ workspace, defaultHarness: "cursor" }),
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
});
```

`harnesses` is listed first and installs after `workforce`, which it requires. `fill` is the app's own contribution to a slot.

| Kit | Import | Requires | Declares | Folder |
| --- | --- | --- | --- | --- |
| `workforce` | `@flow-state-dev/workforce/kit` | none | `workerFlows` (keyed), `uses` (list), `flows` (keyed), `sessionFields` (keyed) | `workforce/` |
| `harnesses` | `@flow-state-dev/harness-manager/kit` | `workforce` | `harnesses` (keyed by each entry's `id`) | none |

The harness kit's options are under [The harness kit](#the-harness-kit). What it fills in Workforce's slots, and the `workspace` it requires, are on [Harness runs](./harness-runs.md#what-the-kit-adds).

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
| `contributes` | no | `({ config, slots }) => record`. Returns what this kit puts in the slots of the kits it requires, keyed by slot key. |
| `directory` | no | `{ path, read }`. The folder the kit owns in the app. |
| `install` | yes | `({ config, folder, slots }) => { flows, onStarted? }`, sync or async. Builds the flows the kit serves. |

- `config` is the parsed config. `slots` is the kit's own slots, each merged and checked.
- `contributes` runs after every kit that requires this one has contributed, and after the app's `fill`. Its `slots` are complete.
- `install` receives `folder`, whatever `directory.read` returned, or `undefined` when the kit owns no folder.
- `install` returns `{ flows }`, the flows the kit serves. They are served beside the app's `flows` and registered at `ready()`.
- `install` can also return `onStarted(host)`, sync or async. It runs once per process when the app begins serving: its HTTP router is built, or a job-queue worker starts processing. A process that serves nothing, such as a one-off `fsdev run`, does not run it. Start-up does not wait for it. If it throws, the error is logged with the kit's name and the next start runs it again. [Work once the app is serving](../concepts/kits-and-slots.md#work-once-the-app-is-serving) shows a use.
- `host` is a `KitStartedHost` from `@flow-state-dev/core`. `host.userCells()` resolves to every user cell the app's store holds, as `{ userId, orgId, cell }`, one per user per organization. `host.readUserResources(cell, keyPrefix)` resolves to that cell's stored resources whose key starts with `keyPrefix`, as a record from storage key to `{ state }`. Pass `cell` back as given.
- The factory takes the config plus an optional `directory: string`. When the schema accepts `{}`, the argument is optional.
- The factory carries `kitName` and `slots`, an object from slot name to slot key. For a kit named `board` with slots `columns` and `cards`, `board.slots` is `{ columns: "board.columns", cards: "board.cards" }`.
- Calling the factory returns a `KitInstance` with `kitName`, `definition`, `config` (as parsed), `directory`, `withheld` (the contributions `without` has dropped) and `without`.
- A kit's definition must not import Node modules. Read files only in `directory.read`.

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
| `id` | yes | The slot key: what a worker's `harness:` and a *Code with* pick name, and what readiness rows are keyed by |
| `label` | no | The name a user sees, such as `Codex`. Defaults to `id` |
| `agent(feeds)` | yes | Builds the block one run runs, from the `HarnessFeeds` its runner hands it |
| `readiness(options?)` | yes | Checks, with no run, whether this machine can run it. Answers a `HarnessReadiness` |
| `pass` | yes | The environment variable names a run is given, beside `HARNESS_BASE_PASS` from `@flow-state-dev/core/harness`: the shell's own, such as `PATH` and `HOME`, and the proxy settings |
| `defaultModel` | no | The model a run uses when it is fed none |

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

Declare a slot with `slot.keyed(schema)` or `slot.list(schema)`, both from `@flow-state-dev/core`. Every entry is checked against the schema, and `install` receives the parsed value, with defaults applied.

| Slot | An entry is | `install` receives | Two entries with one key |
| --- | --- | --- | --- |
| `keyed` | A record, or an array of entries that each carry a string `id`, which becomes the key | A read-only record with no prototype | Refused, naming both. The app's `fill` counts as a contributor. |
| `list` | One entry or an array, appended | A read-only array | Not applicable |

A list holds entries in install order, whatever order `contributes` ran in, then the app's `fill`. Install order follows the app's list except where a kit waits on a kit it requires. A slot nobody contributes to is an empty record or an empty array, so `install` always receives every slot its kit declares.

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
| Two moments | `createFlowState(...)` is synchronous and plans the kits: order, slots, folders. `ready()` reads the folders, then runs every `install` in order. |

`requires` takes a factory, so a kit can only require a kit defined before it.

## A kit's folder

`directory: { path, read }` gives a kit a folder in the app. An app can pass another folder as `directory` in the kit's config. The kit reads the folder's files at start and never writes to them.

| Rule | Detail |
| --- | --- |
| Where the folder is read from | The kit's `path` is read against the app's `root`. `root` is a path, or a URL whose directory is used (such as `import.meta.url`), and defaults to the working directory. A `directory` the app passes in the kit's config is read against the working directory, whatever `root` is. |
| When it is read | At `ready()`, after every kit is planned and before any `install`. A refusal installs nothing. |
| What `read` receives | A `KitFolder`: `path` (absolute) and `claim(relativePath)`. Claiming a directory claims everything under it; `"."` claims the whole folder. A claim that is absolute or leaves the folder throws. |
| Unclaimed entries | Every entry no `read` call claimed stops the app, except `.DS_Store` and `Thumbs.db`. The error names the topmost unclaimed entry, so a stray directory is one line. |
| Symlinks | Refused anywhere in the folder, claimed or not. A symlinked folder root is refused too. |
| Bad paths | A path spelled with a `..` that steps back through an earlier segment is refused. A missing folder is reported as missing, in the table below. |
| Shared folders | Two kits reading one folder are refused by `createFlowState`. Each owns its own. |

What `workforce` claims from `workforce/` is on [Workforce folder](./workforce-folder.md).

## `fill` and `without`

`fill` is an option of `createFlowState`: a record from slot key to entries. A keyed slot takes a record, or a list of entries that each carry a string `id`. A list slot appends the app's entries after every kit's.

Harnesses show both ways to fill a slot. `claudeCodeHarness()`, `codexHarness()` and `cursorHarness()` return a plain harness value and install nothing, so the app puts them in `fill`. A kit that requires `harnesses` can fill the slot from its `contributes`, as `reviewKit` does above.

`without(slotKey, key?)` is a method on a kit instance. It returns a copy of the kit with its contribution to `slotKey` dropped. List the copy in `kits`.

```ts title="fsdev.config.ts"
import { codexHarness } from "@flow-state-dev/codex";
import { createFlowState } from "@flow-state-dev/engine";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";

const workspace = localWorkspaceHost({
  root: ".fsdev/runs",
  remotes: { allow: [] },
  localRepositories: [process.cwd()],
  source: () => ({ kind: "repo", repo: process.cwd() }),
});

export const app = createFlowState({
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

`harnesses(config)` from `@flow-state-dev/harness-manager/kit` runs coding tasks on the harness values in its slot. Its flows are served through Workforce's slots. It fills four of them: `workerFlows` with the `coder` flow, which every coding worker's file names in `flow:`; `flows` with the `harnesses` flow, which holds the kit's views; `sessionFields` with `codeWith` and `codingRun`, a field the server writes with a coding run's settings; and `uses` with harness readiness. [Harnesses](../catalog/harnesses/index.md) is the guide, and [Harness runs](./harness-runs.md) covers one run.

### Options

`HarnessesConfig` is the type. An unknown key is refused when `harnesses(config)` is called, as under [Calling a factory](#calling-a-factory).

| Option | Type | Default | What it does |
| --- | --- | --- | --- |
| `workspace` | `WorkspaceHost` | required | Where each run works and where its files come from, such as `localRepoWorkspaceHost({ root, repo, baseRef })` from `@flow-state-dev/workspace`. See [workspace options](./harness-runs.md#workspace-options) |
| `defaultHarness` | harness id | none | The harness written on a coding task filed outside any coding run and with no *Code with* pick. It wins over the worker's `harness:` line. See [Run settings](#run-settings) |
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
| `logReadiness` | boolean | `false` | Checks every harness at start and logs a table. A missing sign-in never stops the app |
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

A task for a coding worker names its work in `input`:

```json title="A createTask call"
{ "title": "Ship the cart fix", "goal": "Make cart.test.ts pass.", "assignee": "engineering.coder", "input": { "mode": "implement", "issue": "SHOP-142" } }
```

| Field | Who writes it | What it is |
| --- | --- | --- |
| `mode` | the filer | One of the app's modes. Absent: the app's `defaultMode` is written on the task at filing |
| `issue` | the filer | A tracker key: letters and digits joined by single `-` or `_`, at most 64 characters |
| `harness`, `model`, `plan` | the server | The [run settings](#run-settings). A filer's values are dropped |
| `doneWhen`, `workspace` | nobody | They belong to a mode. A filer's values are dropped |
| any other field | the filer | Kept as sent |

Every write that files a task for a coding worker, or moves one onto it, is checked. A refused write stores nothing, and its message says what to do:

| Code | When |
| --- | --- |
| `mode_unknown` | `mode` is not one the app registered. The message lists the modes there are |
| `mode_needs_input` | The mode's `requires` names a field the task lacks. The message names the field |
| `issue_malformed` | `issue` is not a tracker key |
| `harness_locked`, `mode_locked`, `model_locked`, `plan_locked` | The task differs from the worker's [lock](#a-workers-lock) |
| `no_root` | The task was not filed from one of the caller's conversations, or from work started by one |

The mode, its `requires` and the lock are checked again when the task is claimed. A task refused there fails with an error that starts with the code.

`isCheckedCodingTask(task)` from the kit subpath answers whether this check wrote a stored task's input. Ask it before reading a stored task's `mode` or `issue` outside the flow: on any other task they are fields a model wrote. `codingTaskInputSchema` and `CodingTaskInput` are the input's schema and type.

### Run settings

A coding task's run settings are `harness`, `model` and `plan`. The server writes them when the task is filed, from the first of these that applies:

| The task is filed | It carries |
| --- | --- |
| From inside a coding run, or from work that run started | That run's settings |
| From a conversation with a *Code with* pick, or from work that conversation started: a task's session, or a session with a worker it delegated to | The pick's harness and model |
| Anywhere else | The kit's `defaultHarness` and that harness's `defaultModel` |
| With none of those naming a harness | No settings. The task runs on its worker's `harness:` line |

Under a pick or the default, `plan` is `true` when the harness is a plan harness and `false` otherwise.

The first claim freezes the harness, model, plan setting, review setting and mode for the task's whole life. Later attempts read the frozen values. So do steers (messages sent to a running task), messages from other workers, and lines typed in the run's session. A change to a worker file or a kit default reaches only tasks not yet claimed.

| At the first claim | What happens |
| --- | --- |
| The task names no model | It freezes the harness's `defaultModel`, else the default its `models()` list marks |
| The harness doesn't list the task's model, `params` included | The run uses the harness default. The refusal is on the task's [coding board](./harness-runs.md#the-coding-board) row as `modelRefused` |
| The harness is a plan harness | The run is a plan run, whatever the task's `plan` says. A plan run that changed its checkout fails its attempt, naming what it wrote |
| The task carries `plan: true` and the harness is not a plan harness | The task fails with `plan_unsupported`. Nothing runs |
| The worker names no `harness:` and nothing else named one | The task fails, naming the worker |
| This machine can't run the harness | The task fails with the [readiness](#readiness) reason and remedy. It never moves to another harness |

A claimed task whose frozen harness is missing from the app's slot fails with `harness_removed`.

### A worker's lock

`lock:` in a coding worker's file fixes values its tasks must run with: `harness`, `mode`, `model` and `plan`.

```md title="workforce/teams/engineering/workers/reviewer/WORKER.md"
---
description: Answers questions about the shop's code. Changes nothing.
flow: coder
lock:
  harness: claude-code-plan
  mode: answer
---

Read what you need and answer in full.
```

- A filing or a move onto the worker that differs on a locked field is refused with `harness_locked`, `mode_locked`, `model_locked` or `plan_locked`. The message names the worker, its value and the one asked for. The task is never changed to fit.
- The lock compares the values the task would run with: the harness it carries, else the worker's `harness:` line, else the kit's `defaultHarness`, and its own mode, else `defaultMode`. [Run settings](#run-settings) says which harness a task carries.
- A model is compared whole. The same id with other `params` is refused.
- The lock is checked again at claim, so a lock added after a task was filed refuses it there.
- Write the lock as an indented block, as above. An inline `lock: { ... }` is read as a string and refused.
- A lock naming a harness or mode the app doesn't have stops the app at `ready()`.
- Hiring a coder with `settings: { harness: "cursor" }` stores `lock: { harness: "cursor" }` with it, and an edit to its harness moves the lock.

`WorkerLock` from the kit subpath is the type.

### Code with

*Code with* is a user's pick of harness and model for one conversation's coding work. The kit fills Workforce's `sessionFields` slot with the field `codeWith`, whose value is `{ harness, model?, plan? }`. `CODE_WITH_FIELD` is its name, and `codeWithSchema` and `CodeWith` are its schema and type, from the kit subpath. `CODE_WITH_FIELD` and `CodeWith` are also exported from `@flow-state-dev/harness-manager/browser`.

```ts title="src/lib/code-with.ts"
import type { Client } from "@flow-state-dev/client";
import { CODE_WITH_FIELD, harnessModelsViewRef, type CodeWith } from "@flow-state-dev/harness-manager/browser";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";

export const modelsFor = (client: Client, harness: string) => client.view(harnessModelsViewRef(), { harness });

export const pickCoder = (client: Client, sessionId: string, pick: CodeWith) =>
  createWorkforceClient(client).setSessionFields(sessionId, { [CODE_WITH_FIELD]: pick });

export const sendWithCoder = (client: Client, sessionId: string, text: string, pick: CodeWith) =>
  createWorkforceClient(client).send(sessionId, text, { fields: { [CODE_WITH_FIELD]: pick } });
```

- `setSessionFields` writes the pick with no message sent. `send` with `fields` writes it as the turn starts. Either can write it again later.
- The pick is checked where it is written. A harness the app didn't fill, a model the harness doesn't list, or a `plan` that isn't a boolean refuses the whole request: neither the pick nor the message is stored. A model equal to the harness's own `defaultModel` is taken without reading the list.
- Setting `plan` on a pick has no effect. Whether a task plans follows its harness: a task filed under a pick of a plan harness stores `plan: true`, and any other stores `plan: false`.
- The pick belongs to the conversation it was written on. A coding task filed from that conversation, or from work it started, carries the pick in force at filing.

The `models` view on the `harnesses` flow feeds a model picker. Its input is `{ harness, refresh? }`, and `refresh: true` reads the harness's list again. It answers a `HarnessModelsView`:

| Field | What it is |
| --- | --- |
| `harness` | The harness's id |
| `defaultModel` | The model the harness names as its default, or `null` when it names none |
| `list` | `{ status: "models", models }`, each model with `id`, `label`, `description?` and `isDefault`, or `{ status: "failed", reason }` |

A harness the app didn't fill is refused.

### Follow-ups

A task filed with `followUpOf` continues its root task's run: the same checkout, branch and coding session. It stores the run settings of its chain, whatever pick or default is in force when it is filed. A follow-up in another mode than its root's has a run of its own, and stores the settings its own filing resolves to.

One task of a run runs at a time. A task claimed while another task of its run is in progress fails that attempt. To keep it waiting unclaimed on a board of your own, pass a claim order from the package root as `taskBoard({ claimOrder })`:

| Claim order | What it does |
| --- | --- |
| `followUpChainClaimOrder()` | Leaves a follow-up pending, with no attempt spent, while another task of its run is in progress |
| `runOwnerClaimOrder()` | The same, and on a board kept per organization never claims a task whose run another user started |

### Readiness

The `readiness` view on the `harnesses` flow has one row per harness filled, read with no session. Its row fields and each agent's check are on [Harness runs](./harness-runs.md#readiness).

- A ready `HarnessReadiness` can carry `credential`, `"login"` or `"api-key"`, and for a login `account`, an email or a plan name. Neither is ever a key or token value, and absent means unknown.
- The view gives every caller `credential`. It gives `account` only with `exposeAccount: true` on the kit, and `null` otherwise. Every user of the app reads the view, so turn it on only where the one user owns the machine. `harnessReadinessView(readiness, { exposeAccount: true })` from the package root is the same switch for a view you install yourself.
- The kit adds the readiness rows to a coordinator's context. Under them it names the conversation's *Code with* pick by its label when there is one, and otherwise the `defaultHarness` as the app's default coder. `harnessReadinessCapability(readiness, defaultHarness?)` builds that context entry for a flow of your own.

## What stops an app from starting

Each message names what is at fault: the kit, slot and key, or the folder entry, worker or flow. A refusal comes from:

1. **Calling a factory**, which throws from that call.
2. **`createFlowState(...)`**, which throws a `FlowStateConfigError` synchronously. One problem reads `createFlowState: <problem>`. Several read `createFlowState: the kits can't be installed:` with a `  - <problem>` line each, so every problem shows at once.
3. **`ready()`**, which rejects when a folder, a worker or a worker flow is refused. Calling `ready()` again, or `getRuntime()`, rejects with the same error.

In the messages below, `<who>` is `kit "<name>"` or `the app`.

### Calling a factory

| Problem | The message starts |
| --- | --- |
| Config fails the schema | `kit "<name>": its config is invalid: <path>: <message>`, with `(config)` when the path is empty |
| Config given to a kit that takes none | `kit "<name>" takes no config, but was given "<key>"` |
| `directory` given to a kit that owns no folder | `kit "<name>": ` and a note that `directory` is set but the kit owns no folder |
| `directory` is not a string | `kit "<name>": ` and a note that `directory` must be a path |
| A bad `harnesses(config)` option: an unknown key, a missing `workspace`, an empty `defaultHarness` or `defaultMode`, `idleTimeoutMs: 0`, a negative `runTimeoutMs`, `checks.timeoutMs: 0`, an unknown key under `screenshots` or `worker`, or a bad `branchPrefix` | The config message above, naming the key |
| Kit name breaks the naming rule | `defineKit: kit name "<name>" must be lowercase letters, digits and single hyphens ...`, thrown by `defineKit`, not by the factory |

### At `createFlowState`: the kit list

| Problem | The message |
| --- | --- |
| A kit listed twice | `kit "<name>" is listed twice; a kit installs once per app.` |
| A required kit not listed | `kit "<name>" requires kit "<needed>", which is not installed.` |
| Kits that require each other | `kits require each other: "<a>", "<b>".` It names every kit that can't be ordered: the kits in the cycle and every kit that requires one of them. |
| A fill of a slot nobody declares | `<who> fills slot "<key>", which no installed kit declares.` |
| A fill from a kit that does not require the owner | `kit "<filler>" fills slot "<key>", but does not require kit "<owner>", which declares it.` |
| Two kits on one folder | `kits "<a>" and "<b>" both read the folder "<path>"; each kit owns its own.` |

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
| An empty `harnesses` slot | ``coder: no harness is filled; fill the harness kit's `harnesses` slot.`` |
| A `defaultHarness` nobody filled | `coder: the default harness "<id>" is not one of <ids>.` |
| `modes: {}` | ``coder: `modes` registers no mode; omit it for the kit's "default" mode.`` |
| A mode other than `default` with no `instructions` or `doneWhen` | ``coder: mode "<name>" needs `instructions` and `doneWhen`.``, naming the one that is missing |

| Problem | The message |
| --- | --- |
| A mode name that can't be part of a run's key | `coder: mode "<name>" can't name a run`, with the reason or the spelling to use |
| A mode's `workspace` that isn't a workspace host | `coder: mode "<name>" names a workspace that isn't a workspace host` |
| A mode's `requires` naming an unknown field | `coder: mode "<name>" requires "<field>", which a task doesn't carry; a mode can require "issue", "project".` |
| A `defaultMode` that isn't registered | `coder: the default mode is "<name>", which is not registered; its modes are <names>.` |
| A `worker.settings` or `worker.actions` name the flow already has | ``coder: the app's `worker.settings` declares "<name>", which the flow already declares.`` For `worker.actions` naming `respond` or `harness`: ``coder: the app's `worker.actions` declares "<name>", which the flow already serves.`` |

A worker whose `harness:` or `lock:` names a harness or mode the app doesn't have is refused at `ready()`, below. That includes `claude-code-plan` when the app did not fill `claudeCodeHarness({ plan: true })`.

### At `ready()`: folders

`ready()` rejects with `createFlowState: the app can't start; a kit's folder was refused:` and one `  - kit "<name>": <message>` line per refusal, across every kit, all at once and before any `install`. A line about an entry in the folder ends with `(<folder>)`. A line about a folder that cannot be opened, or a `read` that throws, does not.

| What is wrong | The message |
| --- | --- |
| An entry no `read` call claimed, file or directory (the topmost one is named) | `"<path>" is not used by anything that reads the folder of kit "<name>". Remove it.` |
| A symlink in the folder | `Symlinked entry "<path>"` |
| An entry that cannot be read | `Entry "<path>" could not be read: <cause>`, or `Folder "<path>"` for a directory |
| The folder is missing or unreadable | `Failed to read folder of kit "<name>" "<path>": <cause>` |
| The folder is a symlink, or is spelled with a `..` that steps back | `Symlinked folder of kit "<name>" "<path>"`, or `Folder of kit "<name>" "<path>" is spelled with a ".." that steps back through an earlier segment` |
| A `read` call that throws | The message it threw |
| A workforce file that did not load | `kit "workforce": the workforce folder did not load:`, described on [Workforce folder](./workforce-folder.md) |

### At `ready()`: workers and worker flows

`ready()` also refuses a worker whose `harness:` names a harness nobody filled, a worker file that names a flow no kit serves, and a worker flow whose `respond` action is missing or doesn't take a user's message. Each message names the worker or flow and starts with `hireWorkforce`. The rows are on [Workforce](./workforce.md). A worker with no `harness:` and no `defaultHarness` fails when its task starts, described on [Harness runs](./harness-runs.md). Switching the `coder` flow off with `.without(workforce.slots.workerFlows, "coder")` makes a worker that names it fail the same refusal: ``names flow "coder", which is not in the worker flows passed to hireWorkforce``.
