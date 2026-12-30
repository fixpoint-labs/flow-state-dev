---
title: Harness runs
type: reference
description: "A coding run's workspace host, access levels, states, what marks its task complete, the question channel, review and landing, the changes and coding board views, what a run records, and the options of Claude Code, Codex and Cursor."
---

import Figure from "@site/src/components/Figure";
import States from "./figures/harness-run-states.svg";

# Harness runs

A harness run is one coding agent (Claude Code, Codex or Cursor) working on one task in a checkout of its own. A task is a unit of work filed on a board, such as "fix the refund rounding bug". The `harnesses` kit turns each such task into a supervised run: its own checkout, the checks you configure and, when asked for, a review before the task completes.

[Coding harnesses](../concepts/coding-harnesses.md) explains the idea. This page is the exact surface.

The tables use the `support` app. Its config installs the kit with a local repository, checks, review and a custom branch prefix:

```ts title="fsdev.config.ts"
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { codexHarness } from "@flow-state-dev/codex";
import { createFlowState } from "@flow-state-dev/engine";
import { codingDrainBudgetMs, harnesses } from "@flow-state-dev/harness-manager/kit";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";

const appRoot = dirname(fileURLToPath(import.meta.url));

const workspace = localRepoWorkspaceHost({
  root: "./runs",
  repo: "/srv/support",
  baseRef: "main",
  setup: { command: ["pnpm", "install", "--frozen-lockfile"] },
});

const checks = { commands: ["pnpm typecheck", "pnpm test"], timeoutMs: 600_000 };

export const app = createFlowState({
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
  kits: [
    harnesses({ workspace, review: true, checks, branchPrefix: "support/" }),
    workforce({ agent: { model: "openai/gpt-6-luna" } }),
  ],
  fill: { [harnesses.slots.harnesses]: [claudeCodeHarness(), codexHarness()] },
  durable: true,
  dispatchDrainTimeoutMs: codingDrainBudgetMs({ checks }),
});
```

A coding worker is a `WORKER.md` that names the `coder` flow. Its `harness:` and `review:` lines are on [WORKER.md](./worker-md.md):

```md title="workforce/teams/engineering/workers/coder/WORKER.md"
---
description: Changes the code in the session's project.
flow: coder
harness: codex
review: true
---
```

## What the kit adds

`harnesses(config)` requires the `workforce` kit and has one slot, `harnesses`, a keyed slot of harness values. An app fills it with `fill: { [harnesses.slots.harnesses]: [claudeCodeHarness(), codexHarness(), cursorHarness()] }`. Each run is driven by a harness manager (`harnessManager`), which the kit builds for you. The kit's options, modes and a coding task's input are on [Kits and slots](./kits.md#the-harness-kit).

| Where | What the kit puts there |
| --- | --- |
| Workforce's `workerFlows` slot | `coder`, the one coding worker flow. It serves two session views in a run's own session: `recordedWork` ([What a run records](#what-a-run-records)) and `changes` ([A run's changes](#a-runs-changes)). |
| Workforce's `uses` slot | The harness-readiness mixin, which puts the [readiness](#readiness) rows in a coordinator's context. |
| Workforce's `flows` slot | `harnesses`, with two user views: `readiness` and `codingBoard` ([The coding board](#the-coding-board)). |

A coding task runs on the coding agent of the worker it is assigned to:

- A worker on the `coder` flow names its agent in `harness:`. With one harness filled, the line can be left out. With several, a worker that names none is refused at start.
- A task may name a model in its input, `input: { model }`: an id, or `{ id, params: { effort: "high" } }`. A model the coder's harness doesn't list is refused at filing, with the ones it does list. A follow-up that names none keeps the model its session last ran on.
- A task's input can't carry `harness`, `plan` or `harnessFeature`; each is refused by name. A coder on a `read-only` harness plans.
- The first claim freezes the agent, model and mode for the task. A retry, or a line typed to the run, reaches the same ones.

- Without a `workspace`, coding is off. The kit serves `codingBoard` alone, with no `coder` flow, no `readiness` view or context, and no readiness check, even with `logReadiness`. The `harnesses` slot may then be empty, and anything in it is not checked.
- `harnesses(...).without(workforce.slots.workerFlows, "coder")` switches the flow off. What the app then refuses at start is on [Kits and slots](./kits.md#at-createflowstate-the-entries).
- Each run is named by two values that appear in its task output and its branch name: `phase`, always `code`, and `issue`. `issue` is the task id when the id is letters and digits joined by single `-` or `_` and at most 64 characters, and `h-` followed by a hash of the id for any other id, such as one a coordinator routed.
- The shutdown wait is not a kit option. `codingDrainBudgetMs(...)` returns the number to pass to `createFlowState` as `dispatchDrainTimeoutMs`, which is on [Runtime configuration](./runtime.md). It covers the run, the checks and the screenshots.

## Workspace options

The kit's `workspace` option takes a `WorkspaceHost` from `@flow-state-dev/workspace`. A host makes the folder a run works in, its *place*.

| Builder | Use it when |
| --- | --- |
| `localRepoWorkspaceHost(options)` | Every run is a worktree of one repository on this machine. The run's branch stays in that repository and the host reaches no remote except the base's own upstream. |
| `localWorkspaceHost(options)` | The source changes per run or per session, runs are cut from several repositories, or a repository is cloned from a remote. Its `source` answers a repository, kept files or a refusal. |

`localRepoWorkspaceHost` takes:

| Option | Type | Default | What it does |
| --- | --- | --- | --- |
| `root` | string | required | The directory every place lives under. |
| `repo` | string | required | The repository every run is cut from. A relative path is resolved when the host is built. |
| `baseRef` | string | the repository's `HEAD` | The ref a new branch is cut from. |
| `setup` | `{ command: string[] }` | none | Runs once per fresh checkout, with no shell (see below). |
| `access` | [`HarnessAccess`](#access) | none | How far a run reaches in this host's places. |
| `processes` | `Record<string, WorkspaceProcess>` | none | The long-running commands the host may run in its worktrees ([Host processes](#host-processes)). |
| `pullRequestRepo` | `(url) => string \| undefined` | read from a GitHub-shaped URL | The GitHub repository (`host/owner/name`) the pinned remote names, for a landing's pull request. `undefined` offers no pull request. |
| `pullRequestsAs` | `{ token: string }` | the host's own credentials | The GitHub account a landing pushes and opens its pull request as ([Landing](#landing)). |
| `provisionTimeoutMs` | number, ms | ten minutes | The budget for one whole provision, `setup` included. |
| `onRemoved` | `WorktreeRemovalHook[]` | none | Called after a worktree is removed ([What happens to the checkout after a run](#what-happens-to-the-checkout-after-a-run)). |

`localWorkspaceHost` takes the same options except `repo` and `baseRef`, plus `remotes`, `source`, `localRepositories` and `heldWork`. They are on the [workspace API reference](/docs/reference/api/workspace). A *listed repository* is one named in the host's `localRepositories`; `remotes.allow` names the hosts a clone may reach. The behavior a run depends on follows.

- **A cloned repository.** One clone per remote under `<root>/.clones/<clone key>.git` (the key is a slug of the remote's host and path, such as `github.com-owner-name`, followed by a 12-character hash), shared by every run, and each run's own branch in `checkout/` under the run's place. `https://host/x`, `https://host/x.git` and `git@host:x` are one repository and share one clone. A repository left out of `localRepositories` is cloned only when it is a remote that `remotes.allow` admits. A bare local path left out is refused `invalid-remote`, before git runs.
- **A listed repository.** The run's branch is cut from the source's `baseRef` (or `HEAD`) and stays in that repository, with no clone. When the source names no kept files, the run's folder is the checkout itself. With kept files, the worktree is `checkout/` and the files are in `project/`.
- **What a run in a listed repository may do to it.** Its working tree, index and branches are not touched. Git shares branches, tags and remote-tracking refs between worktrees, so the run can create or move refs there. To keep a run apart from a repository's refs, leave it out of `localRepositories` so the host clones it.
- **The run's branch** cannot be one already checked out in another worktree, including your own checkout of a listed repository (`checkout-moved`).
- **A new branch** whose base tracks an upstream is cut after fetching that one upstream branch, from the newer of the two. Local and upstream both moved is refused `base-diverged`. A failed fetch starts from the local base with a warning.
- **`setup`** runs once per fresh checkout and again on the next provision until it exits 0. It draws on the provision budget. A failure does not fail the provision: the checkout is handed over with `place.setup` saying what went wrong. A new checkout has no installed dependencies unless `setup` ran.
- **Run files.** A run's question file and reply drafts live in `<checkout>/.flow-state/data/harness-manager/`. The host adds `/.flow-state/data/harness-manager` to the repository's `info/exclude`, so no `.gitignore` line is needed. A repository that tracks a run file there, or whose own `.gitignore` un-ignores the folder, is refused before the agent runs.
- **`.fsdev/` in a checkout** is refused (`old-layout`).
- **Git reads and hooks.** The host runs none of the repository's hooks while it makes or hands back a checkout. Its reads of a run's checkout run no command the checkout names (no external diff, textconv, hook or fsmonitor) and take no index lock.

### The branch and the folder

A run's name is a slug of the task's title (at most 32 characters), led by the tracker issue when the task names one, plus six hex digits derived from the user (or organization), board, issue and phase. The branch is `<branchPrefix><name>` and the folder is `<root>/<name>`. A new run takes the first spelling that no other run holds and no worktree or branch already has (`-2`, `-3`, and so on). A retry of a run that already has a branch reuses that branch and folder. Two users, or two organizations, never share a folder or branch for the same issue and phase.

### A refused run

A run is refused when the host's source answers `refused`, the host itself refuses the provision, or the place sets an [access level](#access) the harness does not hold.

- A refused run ends its task and is not retried. It is not an attempt.
- Under the kit the task ends `failed`. A `harnessManager` you build yourself on one board, named with `boardCollectionId`, cancels the task instead.
- **A refused project workspace.** A run whose source is `projectWorkspace(runProjectLookup)` (from `@flow-state-dev/projects` and `@flow-state-dev/workforce`) is refused before any file or clone exists, with one reason: `no-project`, `not-a-member` or `other-project`. A task depending on the refused row is cancelled.

### A live checkout

A `localWorkspaceHost` source can answer `{ kind: "repo", repo, live: true }` for a listed repository. The run then works in that checkout itself: no worktree is made and no branch is cut, so the run edits what an app running from the checkout serves. A `projectWorkspace` checkout entry takes `live: { userId }` and answers `live` for that user alone; its `checkouts` option is on the [Workforce reference](./workforce.md#projects-and-workstreams).

| Refusal | When |
| --- | --- |
| `live-unlisted` | The repository is not in `localRepositories`. |
| `live-detached` | The checkout is on no branch. |
| `preview-on` | The checkout is on a `preview/` branch, which a [preview build](./cli.md#fsdev-worktrees) rewrites. |
| `live-checkout` | `host.remove` was asked to remove it. It is no worktree of the host's. |

### Host processes

A host runs the long-running commands its `processes` option declares, such as a dev server a user tests a run's work against:

```ts title="src/lib/workspace-host.ts"
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";

export const workspace = localRepoWorkspaceHost({
  root: "./runs",
  repo: "/srv/support",
  processes: { dev: { command: ["pnpm", "dev"], port: true, pass: ["DATABASE_URL"] } },
});
```

| Call | What it does |
| --- | --- |
| `host.startProcess(target, name)` | Starts the declared command in a worktree the host lists, with no shell, or hands back the one already running there under that name. Answers a `HostProcess`: `{ name, cwd, place, pid, port, log, startedAt }`. An undeclared name is refused `undeclared-process`. |
| `host.stopProcess(target, name)` | SIGTERM, then SIGKILL, to the process's whole group. `false` when none runs there. |
| `host.processes(target?)` | The processes running for the host's worktrees, or one worktree's with `{ cwd }`. |

- A process runs in a process group of its own and outlives the call, and the server, that started it. `host.remove` stops a worktree's processes before git removes it.
- With `port: true` the host picks a free loopback port and passes it as `PORT`.
- The command gets the base environment (`PATH`, `HOME`, locale, proxy and CA settings) plus the names in `pass`, never the server's whole environment. Its output goes to a log file, named on the `HostProcess`.
- A name is lower-case letters, digits and dashes, at most 41 characters.
- `fsdev worktrees <root> --serve` starts one from a terminal ([CLI](./cli.md#fsdev-worktrees)).
- A harness session (`harnessSessionFlow`) whose workspace offers `processes` names the ones running where it works in each turn's brief, with their port.

## Access

A place can set how far a run in it reaches. `HarnessAccess` is one of three levels:

| Level | The run may |
| --- | --- |
| `read-only` | Read the working folder. No file write, no command that changes anything, no network. |
| `contained` | Read and write inside the place, through the file tool and the shell alike, and write nothing outside it. |
| `full` | Reach wherever the harness's process can. |

With no level set, the manager passes the harness no level and the harness keeps its own options.

**Where a level is set**

| Where | Effect |
| --- | --- |
| `localWorkspaceHost({ access })`, `localRepoWorkspaceHost({ access })` | The default for every place the host provisions. |
| `PlaceRequest.access` | One place's level, over the host's. Never taken from a run's input. |
| `WorkspacePlace.access` | The level the provision recorded, `null` for none. |
| A harness value's `access` (`codexHarness({ access })`) | Narrows every run of that value. It never widens a place. |

Each turn, the manager passes the harness the narrowest of three levels: the place's, the harness value's own, and the level this turn asks for. `narrowestAccess(place, ...levels)` from `@flow-state-dev/core/harness` is that rule: `read-only` is below `contained`, which is below `full`, a level after the place's only narrows, and with nothing set it answers `undefined`. A turn asks for `read-only` when it answers a [message on a task whose pull requests have settled](#a-message-while-the-task-waits-on-its-pull-requests), and for nothing otherwise.

**What each harness does at each level.** A harness block lists the levels it holds in `enforcesAccess`.

| | Claude Code | Codex | Cursor |
| --- | --- | --- | --- |
| `read-only` | Only `Read`, `Grep` and `Glob`, in a permission mode that never asks. No MCP servers, no settings from the checkout (so no checkout `CLAUDE.md`), every hook off. | Codex's read-only sandbox. It never asks, and has no network. | Reading tools only: `read`, `grep`, `glob`, `ls`, `semSearch`, `readLints`, `readTodos`. No MCP server, custom tool or subagent, no settings from the checkout. |
| `contained` | Its sandbox on the working directory, required: the run fails when the sandbox is unavailable. No settings from the checkout, no worktree tools (`EnterWorktree`, `ExitWorktree`), and a file tool's write outside the directory is refused. | A permission profile built for the run. It writes its checkout and the git directories the manager passes it, not `/tmp` or `$TMPDIR`. Network only to `github.com`, `*.github.com` and the `GH_HOST` host, or none when the host turned network off. It never asks. | Not held. The run does not start. |
| `full` | No sandbox. | `danger-full-access`. It never asks. | Its sandbox off. |

- **A level the harness does not hold.** The manager runs no harness. The run is refused with a note naming the level and the harness: `This task's place runs its coding harness contained, and Cursor can't hold a contained run with its own limits, so it didn't run.` The task ends as [a refused run](#a-refused-run) does. Cursor holds no `contained` level, so a task on a `contained` place gets no Cursor run.
- **The host commits a `contained` turn.** Git's directory is outside the place, so the run cannot commit. Its brief opens by saying so and that the host commits when the turn ends. A manager you build yourself gets the same commit from [`commitTurn`](#committing-a-contained-turn).
- **`contained` is not a secrets boundary.** The run reads whatever its OS user can read. Beyond Codex's GitHub-only rule, it keeps its vendor's network default.

## Readiness

A harness is ready when its agent can run on this machine: its SDK is installed at a supported version and a credential source exists.

- One row per filled harness, kept in the process's memory and never stored. The first read runs every check, later reads return the kept rows, `refresh: true` checks every harness again and `refresh: "<id>"` one. Nothing polls.
- A row has `harness`, `label`, `ready`, `reason` (`null` when ready), `remedy` (`null` when ready or when the check named nothing), `unanswered` (the check got no answer), `credential` (`login` or `api-key`, what a run signs in with; `null` when not ready or when the harness cannot tell) and `checkedAt` (epoch ms).
- A check never throws. One that throws, rejects or passes its 30 s timeout is a not-ready row with a plain reason and `unanswered: true`.
- **The `readiness` view** on the kit's `harnesses` flow is user-scoped and needs no session. Its input is `{ refresh?: boolean }`, and it makes no model call. Every user of the machine gets the same rows. With the kit's `exposeAccount: true`, a row's `account` also says who a login is signed in as.
- **Before each coding task** the `coder` flow asks about the worker's harness. A ready row answers with no check. A not-ready or missing row gets one fresh check, so a sign-in made since the last read counts. A harness that cannot run fails the task at once: `<Label> isn't set up on this machine: <reason>. <remedy>. Then start the task again.` A check that got no answer says `Couldn't tell whether <Label> is set up on this machine: <reason> Try starting the task again in a moment.` The task is never moved to another harness. The refused start is a failed attempt: a task with one attempt ends `failed`, and one with an attempt left is retried. [Attempts](#attempts) says which tasks get one.
- **With `logReadiness`,** the kit checks once the app serves and logs `Coding harnesses on this machine:` then one line per harness: `✓ <Label>`, `✗ <Label>: <reason>. <remedy>.`, or `? <Label>: <reason>.` for no answer. It is never awaited, so a missing sign-in never stops the app. A process that only resolves the runtime, such as `fsdev run`, prints no table, and nor does a stopped app.
- **Stopping an app that is serving** ends every readiness check the kit started, whichever read started it. In a one-off process such as `fsdev run`, a check a task started is not stopped. `harnessReadiness(slots, { signal })` does the same for reads you build: once `signal` aborts, running checks read as unanswered, and so does a check started after.
- The readiness mixin puts the same rows in a coordinator's context, with guidance to file coding work only on a ready harness, to say what to run for one that is not, and to start the task when the user says they have signed in.

## A run's states

<Figure svg={States} caption="A run's states" description={"Three boxes across the top: queued, running and done. Running is joined to queued by claim and retry arrows and to done by a done arrow. Below running, a waiting box is highlighted, with hold and answer arrows to and from running. A failed box sits under done and receives a fails arrow from running. A wide cancelled box along the bottom receives cancel arrows from queued, from running and from waiting. Four notes say that a failure with attempts left returns a run to queued, that an answer spends no attempt, that a run with a pull request waits until the pull request settles, and that a harness that is not set up fails the start with no move to another harness."} />

A task's status is stored as it is shown. The allowed moves are on [Task board](./task-board.md#task-statuses).

| Status | Meaning |
| --- | --- |
| `queued` | Waits to be claimed. |
| `running` | A harness is working. |
| `waiting` | An open hold says on what: a user, the run's pull requests, or a release for a task filed `held`. |
| `done` | Final. |
| `failed` | Final. |
| `cancelled` | Final. |

### Waits

A wait is an open hold on a `waiting` task. What an open hold does to the task's attempt and claim is on [Task board](./task-board.md#task-statuses). While one is open, nothing settles the task or starts another run.

| Wait | `ask.kind` | Shown as | Ends when |
| --- | --- | --- | --- |
| A question (saved work that does not match the record, or a question the run wrote) | `question` | `waiting`, in the Inbox and in the task's open `questions` | Answered, or the task is cancelled |
| A review of the run's commits (`review` on) | `review`, titled "Review the run's changes" ("The accepted changes didn't land" on a re-ask) | `waiting` | Accepted, changes asked for, the work lands meanwhile, host deadline, or cancel |
| A tool approval, titled `Allow <tool>?` (with `approveTools`) | `approval` | `waiting` | Allowed, denied, or cancel |
| Waiting on the run's pull requests | external, one per pull request | `waiting`, with nothing for a user to answer | None is left open and one has merged, all close unmerged, or a message wakes the task to check |

### Attempts

What `maxAttempts` changes, and what spends an attempt, is on [Task board](./task-board.md#what-does-maxattempts-change). A task that sets no `maxAttempts` gets one attempt when its result goes to the conversation, as a task a coordinator files does, and two otherwise. An answered question, a steer and a review's change request each take another turn on the same attempt.

- A harness that is not ready fails the start as a failed attempt (see [Readiness](#readiness)). A workspace that refuses is not an attempt: it ends the task for good, as under [A refused run](#a-refused-run).
- The run record, one row per run in `runs/**`, has its own `outcome`: `running`, `succeeded` or `failed`. It stays `running` while the task waits on a question. A refused attempt, or one that stopped because another attempt holds its task, writes nothing. A run's place has a state of its own, only on a host with a `heldWork` store: `provisioning`, `ready`, `refused`, `lost` or `restoring`.

## What marks a run's task complete

A task completes when its run passes these steps, in order. A step that fails fails the attempt, and the reason goes into the next attempt's brief.

| Step | The run passes when | Otherwise |
| --- | --- | --- |
| 1. The harness step | The harness ended with `status: "completed"` within its stops. | A run the harness stops by itself (limit or error) comes back `errored` and a thrown error is an exception. Either way the attempt fails with `the run stopped without finishing: <outcome>`, where a missing outcome reads `no result reported`, followed by ` — ` and the run's final message when it left one. A silence stop (`idleTimeoutMs`) or the cap (`runTimeoutMs`) aborts the step. |
| 2. A question | The run wrote no question. | If the step succeeded and the run's question file exists and is not blank, the task is held on that question and the steps below do not run. A failed step with a question file is a failed attempt, never a held task. |
| 3. The mode says done | The [handle's](#the-result-handle) `outcome` is `finished`. | Any other value fails the attempt. A `null` outcome is never read as finished. |
| 4. Checks | Every `checks` command passes, run in the checkout. | A command with a non-zero exit, a timeout, a skip (time ran out) or one that could not run makes the attempt not done. The next brief names each red command, why, and the end of its output. Results are kept on the run record whatever the verdict. |
| 5. Screenshots, when set | Always. | A failed capture gives the review a `problem` and never changes the verdict. See [Screenshots](#screenshots). |
| 6. Files and held work are saved | They were saved. | The attempt fails, and the next attempt saves them again. |
| 7. The branch leaves `.flow-state/` alone | No commit of the run's own touches it. | The attempt fails, naming the files. |
| 8. Review, when on | The user accepts, or the work lands while the review waits. | See [Review](#review). |
| 9. Pull requests, when on | None of the run's pull requests is open and at least one has merged. | See below. |

Where the table is not enough:

- **Steps 3 to 5 are one completion check.** It is bounded to a minute, plus the checks' time when `checks` is set, plus the screenshots' time when `screenshots` is set. A run that fails it reads `<ended> and the code phase is still not done`, then the reason. `<ended>` is `the run finished cleanly` when the outcome was `finished`, and `the run terminated normally reporting <outcome>` otherwise (`no terminal result` for `null`).
- **Checks** run only when the run changed files: uncommitted files, or a checkout tree that differs from the commit its branch was cut at. Trees are compared, so a run that committed and moved its branch back counts as unchanged only when the trees match. A missing recorded base, or a git error, counts as changed. The brief names the same commands before the run. Checks are commands the checkout's own scripts run, so a green check does not prove the agent left those scripts alone.
- **Step 7** reads each commit the run made, after the check commands ran. Changes the base made don't count. Reading a merge's own changes needs git 2.36 or later on the host.
- **Review** is asked of a run that passed steps 1 to 7 with commits over its base. A verified zero commits skips it. If git could not count the commits, review is asked anyway and says so.
- **Review and pull requests together.** With both on, a run isn't asked when all of these hold: the repository is listed in the host's `localRepositories`, the run opened a pull request and pushed every commit to it, and that pull request is on the task's record. The task then waits for the pull request. Otherwise you are asked, including for a cloned remote repository with everything pushed, and also when the branch has commits the pull request lacks or the reverse, or when GitHub couldn't be read.
- **Pull requests.** A run that opened a pull request settles on it: each is read from GitHub. With any open, the task holds on an external wait. With none open and at least one merged, it completes. With all closed unmerged, it is cancelled with `its pull request was closed without merging`. If a pull request cannot be read, the task holds with a status note. A message sent to the task wakes the wait to check. Only a pull request on `github.com` or the server's `GH_HOST` host is asked about; any other is unreadable.
- **A task with no pull request** completes after the last step, and the run record's `outcome` becomes `succeeded`.
- **A run that spends its turns or budget** fails at step 1. Claude Code returns its turn and budget limits as `status: "errored"`, so the attempt fails with `the run stopped without finishing: stopped-at-limit`. Codex and Cursor never produce `stopped-at-limit`. Only a harness of your own that returns `completed` with that outcome reaches step 3 with it, and reads `the run stopped at its limit`.

A completed task's output carries:

| Field | Value |
| --- | --- |
| `issue`, `phase`, `sessionId` | The run's names and its coding session. |
| `answer` | The run's last message, kept to 8,000 characters, `null` when none. See [The run report](#the-run-report). |
| `branch`, `path` | The run's branch and checkout. `null` for a run with only kept files. |
| `commits`, `commitsVerified`, `baseCommit` | The run's own commits over the commit its branch was cut at, and whether git could count them. |
| `review` | `accepted`, `deadline` or `null`. |
| `landed` | Where the work went, or `null`. One of `{ kind: "pull-request", url, number, branch, base, existing?, state? }`, `{ kind: "merge", branch, commit, checkout, from }` or `{ kind: "in-base", base, commit }`. `existing` is `true` when the pull request was already open from the branch and was pushed to. `state` is `merged` or `closed` once the task settled on that pull request. `landedOf(value)` from `@flow-state-dev/harness-manager/browser` reads it, `undefined` when it names none. |
| `pullRequests` | The pull requests the task waited on, each `{ url, number, title, state }` as last read, or `null`. |

### Screenshots

With the kit's `screenshots` option, or `commandCheck(mode, checks, { screenshots })` on a manager you build, commands you configure photograph the screens a run changed, before and after. The kit runs its own `screenshots.commands`, with `project: true` too.

| | Behavior |
| --- | --- |
| A command | `{ command, paths }`. It runs only when a file the run changed matches one of `paths`, globs from the repository's root. |
| When | Once the checks pass, at the run's head (in its checkout) and at its base (in a clean copy). |
| Output | The command writes one PNG per screen into the folder `FSD_SCREENSHOTS_DIR` names, under the same names on both sides. |
| Matching | By file name. Each screen is `changed`, `unchanged`, `added` or `removed`, changed ones first. At most 12 are kept and the rest are counted in `leftOut`. |
| Failure | A command that fails, runs out of time or writes nothing gives a `problem` and no screens. |
| `screenshots.timeoutMs` | One wall clock for the whole capture, default 10 minutes under the kit. `screenshots.env` sets variables for the commands. |

The images are kept in the files of the user the run belongs to, and the review's data carries references to them, so only that user can load them. They are deleted when the review stops waiting: an answer, a cancel or the deadline. A link from an ended review returns 404.

### What the brief tells the run

Every run's prompt carries:

- the task's title, goal and context;
- what the task's dependencies produced and what earlier tasks on the board found, each cut at 4,000 characters of JSON;
- the worker's instructions;
- conventions (by default, read the repository's `AGENTS.md` or `CLAUDE.md`);
- the task id, mode and attempt number;
- the directory and branch;
- answers to earlier questions;
- a request for a report;
- why the last attempt stopped.

Some runs get more:

- The kit adds: "Work in this directory only. If the task asks a question, read what you need, answer it in full, and change nothing. If it asks for a change, commit what you change with git."
- A `contained` run's brief opens by saying it can change files only inside its checkout, cannot commit, and that the host commits when the turn ends.
- With a reply poster set, the brief names the run's [reply folder](#replies-to-pull-request-comments) and tells the run never to post on GitHub itself.
- The report asks for three headings: `What changed`, `Checks` (each line led by `passed:`, `failed:`, `pre-existing:` or `not done:`) and `Worth knowing`.

### The run report

`runReport(answer)` reads the report at the end of a run's answer. `RunReport` is:

| Field | Value |
| --- | --- |
| `lead` | The prose before the answer's first section, or `null`. |
| `changed` | The `What changed` section, or `null`. |
| `checks` | Each `Checks` line as `{ status, text }`. `status` is `passed`, `failed`, `pre-existing`, `not done`, or `null` when the line named none. |
| `notes` | Each `Worth knowing` line. |
| `extra` | Every other section, in order, as `RunReportSection[]`: `{ heading, text }`. |

It answers `null` for an answer with none of the three headings. The report is the one at the end of the answer, so a heading named earlier in the message is not it. An answer is kept to 8,000 characters. A longer one keeps its report whole when it fits, with a line in `lead` saying the middle was left out.

## The question channel

| | Behavior |
| --- | --- |
| Who can raise a question | Held work that does not match the run's record: the place goes `lost`, the task holds on a question saying what could not be brought back, and answering starts the run again from its base. The run itself, by writing a non-blank file at `<checkout>/.flow-state/data/harness-manager/ask/<attempt>-<run>.md`. The kit's brief does not tell the agent that path, so under the kit an agent does not ask by default. To let it ask, name `run.askMarkerPath` in the prompt, from a mode's `instructions` or your own manager's. |
| File rules | A blank file is not a question. The attempt fails, with the reason, when the file is a link, is reached through a link out of the checkout, is not a regular file, is over 32 KB, or cannot be read. |
| State while it waits | `waiting` on the same attempt, with a hold of `ask.kind: "question"` and no deadline unless the host sets one. The checkout is let go and the run's work is saved first. |
| Where it shows | The user's Inbox, the task's open `questions` from `getTask`, and `codingBoard` rows as `waiting` with the questions. |
| How to answer | The Inbox. `updateTask` with `answers: <hold id>` and `message`. A line typed in the run's own session, which answers the oldest open question or external wait and never a confirm. Only the run's own user can send one. |
| What an answer does | The task takes one more turn on the same attempt. The turn resumes the same coding session in the same checkout, with the question and its answer in the brief under `Answers to your questions`. An answer spends no retry. A second question holds the task again the same way. |
| A session the agent cannot find | The run record keeps only a session the harness confirmed. If the agent cannot find the session a run asked to continue, the next run starts a fresh one with the brief, the question and the answer. |
| Cancel | Closes the question and starts no run. The commits and kept files stay. |
| A deadline | Exists only if the host sets `userDeadlineMs`. At it the question closes with a "no answer came" message and the next run goes on in the same session. An unanswered tool approval means the call is not run, and a review ends with `review: "deadline"`. |

### Tool approval

With `approveTools: true` (a kit option, and an option of `harnessManager` and `harnessSessionFlow`), a tool call the harness was not told it may make stops the run before the call runs. The Inbox shows an approval titled `Allow <tool>?` with `{ tool, touches, cwd, approveOptions }`.

| Answer | Effect |
| --- | --- |
| Allow once | That call runs. |
| Allow for this run (`{ label: "Allow for this run", data: { scope: "run" } }`) | Covers the same tool on the same command or file for the attempt. |
| Deny, with an optional note | The call does not run, and the run is told the note. |

- Tool approval needs durable execution.
- More than 25 approvals in one attempt fails the attempt.
- Only Claude Code asks per call, through its `onToolApproval` hook. The hook returns `{ decision: "allow", updatedInput? }`, `{ decision: "deny", message? }` or `{ decision: "held", message? }`. A call in `allowedTools` never reaches it, and a `read-only` run is offered no tool that would ask.
- Codex and Cursor take their sandbox and approval settings for the whole run and ignore the hook.

## Talking to a run

| Word | Meaning |
| --- | --- |
| Line | Text the run's own user types in the run's session. |
| Message | Text sent to the task from anywhere else: the Inbox, `updateTask` with `message`, or another worker. |
| Steer | A line or message that reaches a task that is open. It is kept on the task as the user's words and taken at the run's next step, in the same coding session, using no attempt. |
| Talk | A line sent once the task and its follow-ups have finished. One harness run resumes the task's coding session and the reply stays in the session. The task, its output and its attempts do not change. |

- **Who can send a line.** Only the run's own user. A line from anyone else, a colleague included, is refused before it is written, with a 404 `Unknown session`, as if the session did not exist. A colleague who files the same issue as a task of their own gets a separate run, with its own checkout and branch.
- **A task takes at most 20 steers.** A message it has no room for ends `refused` in the message log, with the reason.
- **While a coding task is open,** every review, comment and check that arrives for it steers it, in order. A flow of your own gets the same from `messageReceivedEntry({ steersOpenTask: true })` in `@flow-state-dev/workforce`.
- **Refusals** of a line: `not-started`, `cannot-continue` (finished, and its harness confirmed no session), `task-running` (a message, not a line, about an open task), `before-run-settings` (the task ran before its harness was recorded with it, so file a new task), `steer-limit`, `finished` and `not-supported`.
- **A message from another worker.** A coding worker is refused with `task_sessions_only` when messaged by name. See [Worker messaging](./worker-messaging.md#when-a-message-is-refused).
- **Stopping a running step for a steer** happens only when the harness's block declares `stopsOnAbort`. Claude Code's does. Codex's and Cursor's do not, so the step finishes first and the next step takes the steer.
- **A harness that takes a line mid-turn** offers `steer` through `onSteerable` once the prompt is sent and withdraws it (`null`) when the turn ends. Cursor does. Claude Code and Codex do not. `steer(text)` answers `"delivered"` or `"refused"`, and a refused line is sent as the next prompt.
- **`harnessSteering()`**, from `@flow-state-dev/core/harness`, gives a flow that runs a harness turn without a board the same live steering. It is on the [core API reference](/docs/reference/api/core).

### A message while the task waits on its pull requests

A message wakes the wait, and the manager reads the task's pull requests before anything runs.

| What the wake found | What happens |
| --- | --- |
| A pull request is open, or one could not be read | The message goes to a run with the place's usual access. An open pull request's brief tells the run to act and push to its branch. |
| All merged or closed, and a user sent words (a line or a message) | A `read-only` run on the same coding session answers. Its brief says what became of each pull request and that more changes need a new task. Then the task settles. |
| All merged or closed, and the wake carries no user's words, only the pull request's own news (its merge or close, a deadline) | The task settles with no run. |
| All merged or closed, a user sent words, and the harness does not hold `read-only` | No run. The task settles with a note saying the harness cannot answer once its work is done. |

A task's first turn always runs with the place's usual access.

### Progress notes

A running task's `statusNote` is one sentence, at most 280 characters. Notes from the harness's activity are written at once for the first, then at most one every 30 seconds. Claude Code and Codex report messages, reasoning and tool calls. Cursor reports reasoning and tool calls, and no messages.

| Note | When |
| --- | --- |
| `Preparing worktree…` | The place is being provisioned. |
| `Waiting for the worktree, held by <owner>` | Another run or process holds the checkout. |
| `Running pnpm test` | A tool call that names a command. `Running a command` when it names none. |
| `Editing src/a.ts`, `Reading README.md`, `Searching "refund"`, `Fetching https://…` | A file, search or fetch tool call, with what it touches. Several changed files read `src/a.ts and 2 more`. |
| `Updating the plan` | A to-do or plan tool call. |
| `Using <tool>` or `Using <tool>: <target>` | Any other tool call. An MCP tool's server prefix is dropped. |
| `Thinking…` | Reasoning. |
| A message's first non-empty line | An assistant message. |
| `Checking the work…` | The completion check is running. |

## Review

Review is on when the kit's `review` is `true` or the worker's `review:` line says so. It needs durable execution: on a host without it, a reviewed manager is refused before any harness step and the task ends `failed` with a message naming durable execution.

### The review's data

The hold is `ask.kind: "review"`. `reviewDetail(data)` from `@flow-state-dev/harness-manager/browser` reads its data as `ReviewDetail`, or `null` when the data is not a review's. It never throws, and a field it cannot read is `null`.

| Field | Value |
| --- | --- |
| `branch`, `commits`, `subjects` | The run's branch, its commit count (`null` when git could not count) and up to 20 subjects, newest first. |
| `log` | The commits as `ReviewCommit[]`, newest first: `{ sha, subject, author, at, merge }`. `null` on a review stored without one; fall back to `subjects`. |
| `round` | The latest round's commits, `{ commits, subjects, log }`, when the branch had commits before it. `null` when the round is the whole branch. |
| `files`, `fileCount`, `added`, `removed` | Up to 200 changed files as `{ path, added, removed }` (`null` counts for a binary file) and totals over every file. All `null` when git could not read the diff. Only committed changes count, and a rename is the old path removed and the new path added. |
| `checks` | Each check's `{ command, exitCode, timedOut, skipped, durationMs, tail }`, or `null` when none ran. |
| `screenshots` | `{ screens, leftOut, problem }` or `null` when none were taken. A screen is `{ name, change, before, after }`. |
| `goal`, `answer`, `report` | The task's goal, the run's last message, and that message read as [the run report](#the-run-report). |
| `lands` | The ways an accept can land the work here: `pull-request`, `merge`, both or none. |
| `landFailed`, `landAttempts` | The last landing that failed, `{ land, message }`, and every try of it, oldest first. |
| `pullRequests` | The task's pull requests, `{ number, url }`, oldest first. |
| `pullRequest` | The pull request the work is on, with `state`: `open`, `merged`, `closed`, or `null` when GitHub could not be asked. `null` when none is verified. |
| `openPullRequest` | `{ number, url }` of the pull request open from the run's branch, which a `pull-request` accept pushes onto. `null` when none is open or GitHub could not say. |
| `openPullRequestTip` | `ReviewPullRequestTip`: how the branch stands against that pull request's head. `pushed`, `ahead`, `diverged` or `null`. |
| `awaitsPullRequests` | Whether an accept that lands nothing waits on the task's pull requests. |

### What the review offers

`lands` starts from what the host can do: `merge` for a worktree of a listed repository, `pull-request` as well when the run's base has a pinned remote that names a GitHub repository, and none for a run cloned from a remote. The pull requests around the work narrow it.

| Situation | `lands` | What an accept does |
| --- | --- | --- |
| No pull request holds the work | Every way the host offers | Lands by `land`, or completes the task with none. |
| A pull request is open from the run's branch and the branch is `ahead` of it | `pull-request` only | Pushes onto that pull request. No second one is opened. |
| That pull request is `pushed` (it holds the work) or `diverged` (it has commits the branch lacks) | None | A plain accept. The pull request is where the work lands. A `pushed` one may not be reviewed at all: see **Review and pull requests together** under [What marks a run's task complete](#what-marks-a-runs-task-complete). |
| The pull request is open from a branch the run switched to itself (`unreachable: true` on the host's `existingPullRequest`) | None | A plain accept. A landing pushes the run's own branch, so no push reaches it. |
| The work's pull request has merged or closed | No `pull-request` | No new pull request is offered beside it. |

- No local `merge` is offered beside an open pull request.
- **A pull request this task's own accepted landing opened** takes later commits unasked: no review is asked and the commits are pushed to it, unless it is `diverged` or `unreachable`. A pull request on the branch that this task did not land is never pushed to unasked.
- The hold is titled "Review the run's changes", or "The accepted changes didn't land" when it is asked again after a failed landing.

### Answers

`harnessReviewAnswerSchema` accepts one of:

| Answer | What it does |
| --- | --- |
| `{ verdict: "accepted", land?: "pull-request" \| "merge", words?: string }` | With `land`, lands the work, then completes. With none, the task completes, or waits on its pull requests when `awaitsPullRequests` is true. The output says `review: "accepted"`. |
| `{ verdict: "accepted", close: true, words?: string }` | Lands nothing and completes the task at once, without waiting on its pull requests. `close` together with `land` is refused. |
| `{ verdict: "revise", words: string }` | Writes `words` as the user's steer and starts one more run on the same attempt, resuming the same coding session. A blank `words` is refused with a 400 and the review stays open. If the run commits again, it is reviewed again over all the branch's commits. |

- **Change requests count toward the 20-steer limit.** Past it the attempt fails. A harness that confirmed no session cannot take a revision: the attempt fails and the next brief carries the words.
- **A deadline** exists only if the host sets `userDeadlineMs`. At it the task completes and the output says `review: "deadline"`, which is never read as accepted. A cancel while the review waits closes it and starts nothing.

### A review that ends unanswered

The work can land while the review waits. Nobody answered, so the output's `review` is `null`.

| What happened | Result |
| --- | --- |
| One of the task's pull requests merged | The task completes with `landed: { kind: "pull-request", existing: true, state: "merged", ... }`. |
| The run's head reached its base branch, by a merge or push outside any landing | The task completes with `landed: { kind: "in-base", base, commit }`. `headInBase(cwd, tip)` from `@flow-state-dev/workspace` is the read. |
| A pull request closed without merging | The review is asked again without it, with every way to land the work. |

An accept of work that reached its base since the review was asked lands nothing more and settles as `in-base`.

### Landing

A landing puts only the commit that passed the run's check on the merge or push, so a commit made since never lands. `pull-request` pushes the run's branch and opens a pull request, recorded in `observed-pull-requests`. `merge` merges the run's branch into the base branch where you have it checked out. The host's `land(target, request)` does both, only for a run in a listed repository. The run's branch and checkout are kept whatever fails.

- **A failed landing** asks the review again with the error in `landFailed` and the tries in `landAttempts`. While tries are left and a run could fix the cause, the coding session takes a step to fix it first.
- **A run that switched branches.** If a run switched its checkout to another branch and committed there, the landing fast-forwards the run's branch to that commit first. It does so only when every added commit was made in that checkout. `LandTarget.ownPullRequests` names the pull requests known to be the run's own.
- **`pullRequestsAs: { token }`** on the host makes the push go over https with that token as GitHub's only credential, whatever the pinned remote's scheme, and hands `gh` the token. It works for `github.com` only. A merge never uses it.
- **`existingPullRequest(target)`** answers an `ExistingPullRequest`: `{ url, number, branch, tip?, unreachable? }`, where `tip` is a `PullRequestTip` (`pushed`, `ahead` or `diverged`). `readPullRequest` answers a `PullRequestRead` that names `base` and `mergedAt`.
- **`pullRequestRepository({ cwd, baseRef, remote? })`** answers the GitHub repository a pull request from the checkout would be in, from the pinned remote and never from the checkout's own config. `baseTip(target)` answers the commit the base branch is at, freshly fetched.

A landing refuses with a `WorkspaceRefusedError`:

| Reason | When |
| --- | --- |
| `land-unsupported` | The checkout is not in a listed repository. |
| `no-commits` | The run made no commits on its branch. Nothing is pushed or merged. |
| `moved-since-check` | The branch moved since its work was checked (`LandTarget.checkedCommit`). Nothing lands. |
| `off-branch` | The checkout is on another branch, and it holds commits this checkout did not make, or each branch has commits the other lacks. |
| `branch-checked-out` | The checkout is on another branch and the run's branch is checked out elsewhere, so it could not be moved up. |
| `branch-gone`, `moved-branch` | The run's branch is gone and the branch the checkout is on holds no commits over the base, or was not renamed from it. |
| `foreign-pull-request` | A pull request open from the branch the checkout is on is not one of the run's. Nothing is pushed to it. |
| `foreign-branch` | The run's branch is gone and the branch the checkout is on already exists on the remote with no pull request of the run's. |
| `pull-request-host` | `pullRequestsAs` is set and the pull request's repository is not on `github.com`. |
| `pull-request-failed`, `pull-request-gone` | GitHub could not be asked or `gh` failed, or the pull request the landing was aimed at is closed or merged. |
| `push-failed`, `no-push-remote`, `no-pull-request-repo`, `remote-repointed`, `base-gone` | The push was refused, there is no single pinned remote, the remote names no GitHub repository, the remote's URL changed since it was pinned, or the base branch is gone from the remote with no default branch to use. |
| `corrupt-object` | The branch reaches an object whose content does not match its name. |
| `merge-conflict`, `merge-failed`, `checkout-dirty`, `checkout-busy`, `base-unknown`, `base-not-checked-out`, `git-too-old` | A local merge: conflicts (never resolved for you), a merge that did not commit, uncommitted changes or an operation in progress in your checkout, no base branch checked out, or git older than 2.31. |

### Reading a session's reviews

From `@flow-state-dev/harness-manager/browser`:

| Reader | Answers |
| --- | --- |
| `reviewRounds(items)` | The session's items as rounds, each ending at its review stop: `{ items, stop }[]`. `stop` is `null` while a round has not stopped. Items that follow an accept, such as a landing, stay in that stop's round. |
| `latestReviewStop(items)` | The newest stop, or `undefined`. |
| `readReviewStops(client, runSessionId)` | Every review stop of a session, oldest first, in one read with no stream. |

A `ReviewStop` is `{ item, holdId, requestId, review }`: the suspension item, the board's hold id for that round, the request the run stopped in, and its `reviewDetail`.

## What happens to the checkout after a run

Nothing removes it. When a run ends, the manager lets go of the checkout and leaves it on disk with its branch and commits, so a retry, an answered question, a typed line or a change request picks up in the same place. The one checkout the host removes by itself is one it made in a provision it then refused, such as a repository that tracks a run file.

**Removing one.** `host.remove(target, options)` is the one removal path, and `fsdev worktrees <root> --remove` calls it ([CLI](./cli.md#fsdev-worktrees)). A refusal removes nothing and stops no process.

| Refusal | When |
| --- | --- |
| `uncommitted-work` | The worktree holds uncommitted or untracked changes. Ignored files go with it. |
| `place-busy` | A provision of the folder is running. |
| `in-use` | A run is working in it. |
| `unique-commits` | With `deleteBranch`, the branch holds commits nothing else holds, or a detached HEAD does. `force: true` removes it anyway. |
| `live-checkout` | It is a listed repository's own checkout, where a [live run](#a-live-checkout) works. |

**Removal hooks.** Each `onRemoved` hook is called with `{ cwd }` once git has removed the worktree, and answers what it could not take. The removal's answer, `RemovedWorktree`, lists those as `leftBehind: { path, reason }[]`. A hook that throws is named there too, and never fails the removal.

| Hook | Deletes |
| --- | --- |
| `claudeCodeStateRemover({ env? })` from `@flow-state-dev/claude-code` | Claude Code's project folder for that path, when its transcripts show it is that path's alone. |
| `cursorStateRemover({ env? })` from `@flow-state-dev/cursor` | Cursor's store for that path, its agents' transcripts and the short link a deep path used. |

Codex has no remover. A worktree removed with plain `git worktree remove` keeps its agent state, because no hook runs.

**Removing merged worktrees.** `removeMergedWorktrees(host, options)` removes every worktree whose work has merged and keeps its branch. `workMerged(options)` is the proof it asks for, and `mergeTarget(root, repository)` reads the default branch it judges against. A worktree is removed only when all of these hold:

| Condition | Detail |
| --- | --- |
| The branch has a commit of its own | It has commits past the point it was cut from. If that point cannot be read, the worktree is kept. |
| The merge is seen | A merge commit on the default branch brought the tip in, or a pull request on the branch merged into the default branch with nothing past its head. |
| Nothing is open | No pull request on the branch is open. |
| `host.remove` allows it | No uncommitted changes, and not in use. |

A fast-forward merge leaves no merge commit, so it is never proof by git alone. Unproven means kept.

- **The user's worktree list.** Collection `worktrees/**`, user scope, written only by the workspace host, readable by the user's sessions, by a model and by clients. One row per worktree: name, path, branch, repository, base commit, owner (`session` or `run`), attached sessions, `state` (`provisioning`, `ready`, `removed` or `lost`), commit count and pull requests. A removed worktree's row stays, marked `removed`. `host.recordCheckout` writes the branch and count at a turn's end. The count is the run's own commits: base commits it merged in are left out, for a board run, a session turn and a worktree row alike.
- **Held work.** On a host with a `heldWork` store, a run's commits and uncommitted changes are saved at the end of each turn. A retry on another machine gets them back in a fresh conversation, with a note that the checkout was rebuilt. Without a store the checkout lives only on the machine that made it, and a retry elsewhere starts from the base branch.
- **An interrupted checkout** is rebuilt only when the tree shows files missing and nothing else changed. Any other change is refused and kept.
- **The checkout is not a fence unless the place sets a level.** The framework prepares the checkout and hands its path to the agent as `cwd`. With no [access level](#access), each harness's own options decide what the agent can reach. The run deadline bounds the harness step, not what the run started, and a command the agent's process started can outlive the kill.

## A run's changes

The `coder` flow serves the `changes` session view on each run's session. It runs no harness and stores nothing.

```ts title="src/lib/run-changes.ts"
import type { FlowStateClient } from "@flow-state-dev/client";
import { runChangesViewRef } from "@flow-state-dev/harness-manager/browser";

export async function readRunFile(client: FlowStateClient, sessionId: string, path: string) {
  const { patch } = (await client.view(runChangesViewRef(), { path }, { sessionId })).value;
  return patch;
}
```

| Input | Answer |
| --- | --- |
| `{}` | `diff`: `{ files, fileCount, added, removed, verified }`, and `commits`: `{ count, subjects, log, verified }` with subjects newest first. `patch` is `null`. |
| `{ path }` | `patch`: `{ path, patch, truncated, lines, verified }`, that file's unified diff. `diff` and `commits` are `null`. |
| `{ uncommitted: true }` | The same, reading the working tree too: tracked files edited since the last commit and new files git does not ignore, each marked `uncommitted: true`. |
| `{ taskId }` | Reads another of that session's own tasks, a follow-up's or the task it followed. |

- **Limits.** `MAX_DIFF_FILES` and `MAX_COUNTED_FILES` are 200, `MAX_COMMIT_SUBJECTS` is 20 and `MAX_PATCH_CHARS` is 64,000. A patch past the cut has `truncated: true`, and `lines` counts the whole patch. A working-tree file over 4 MB is listed with no line counts.
- **`verified: false`** means git could not read the base or the checkout, or a working-tree read ran past its time limit. The answer is then an empty fallback, not a count.
- **A path the change does not include** (unchanged, a folder, a glob, outside the repository) throws `RunFileNotChanged`.
- **Refusals.** `HarnessRunChangesRefused` with `not-started` (the session ran no coding task) or `not-this-session`.
- **A run counts only its own commits.** Base commits it merged in are left out.
- **Working-tree reads count raw content.** A checkout that converts line endings on commit can show a file as changed where git would not.
- A run of kept files alone has no branch and answers a verified empty diff.

The readers behind the view are in `@flow-state-dev/workspace`:

| Export | Answers |
| --- | --- |
| `readRunCommits(cwd, baseRef, baseCommit, { log: true })` | `{ count, subjects, verified, log }`. A `RunCommitEntry` is `{ sha, subject, author, at, merge }`. |
| `readRunDiff`, `readRunFilePatch`, `readRunChanges` | The diff, one file's patch, or whichever the options name. |
| `effectiveCut(cwd, cut, tip)` | The base a run's reads start from, moved to the base branch's tip when the run merged it in. |
| `headCommit(cwd)`, `headInBase(cwd, tip)` | The commit a checkout is on, and that commit when the base's tip already has it. |
| `mergedBaseOf`, `turnDiffStart` | The base commit a session turn merged in, and where that turn's diff starts. |
| `runDiffSchema`, `runFilePatchSchema`, `runChangesSchema`, `runCommitEntrySchema` | The zod schemas of the answers. |

## The coding board

`codingBoard` on the kit's `harnesses` flow is a user view. Its input is `{ sessionId, taskId? }`, where `sessionId` names the conversation. It answers that conversation's coding tasks as `CodingBoardTask[]`, read with `codingBoardViewRef()` from `@flow-state-dev/harness-manager/browser`. A conversation that is not the caller's answers `[]`.

| Field | Value |
| --- | --- |
| `title`, `status` | What a screen shows for the task, and its [status](#a-runs-states). |
| `asks` | What holds it for the user, each with where its answer goes. |
| `harness` | The harness it runs through, `null` for a plain worker's task. |
| `modelRefused` | Why its first claim refused the model it carried, when the run took its harness's default instead. `null` otherwise. |
| `review` | `accepted`, `deadline` or `null`. |
| `landed` | Where an accepted run's work went, or `null`. |
| `error` | Why its last attempt failed, or the reason it was cancelled with. |
| `pullRequests` | The numbers of the pull requests it waits on. |
| `recordedPullRequests` | The pull requests its run session recorded, each with its link, title and state as last seen, at most 200. The state is updated when a pull request merges or closes, after the task ended too. |
| `runFlow` | The flow its run's session runs on, or `null`. |
| `detail` | Only on the task `taskId` names: `{ answer, answerCut }`. `null` on every other row. |
| `report` | Only on the task `taskId` names: `detail`'s answer read as [the run report](#the-run-report), `null` without an answer or its headings. `null` on every other row. |
| `requests` | Only on the task `taskId` names: the requests its runs ran under, every attempt's. `null` on every other row. A follow-up runs in the same session as the task it follows, so filter a run session's items by these to show one task's work. |

## What a run records

A run's harness or the manager writes each of these. A user reads them and a client writes none. The `coder` flow's `recordedWork` view, with input `{ requestId }`, answers `plan` (at most 200 steps, with `truncated`; `null` while none) and `pullRequests` (that run's, oldest first, at most 200, with `truncated`). `readRecordedWork` from `@flow-state-dev/harness-manager/browser` reads the same rows for a page, plus the files.

### Plan

`observed-plan/**` has one row per to-do item, keyed `conversation/<id>/<item>`, and `observed-plan-list/**` has one marker per conversation with `status` (`writing`, `complete` or `incomplete`), `count` and `reason`. A row has `title`, `status` (the harness's own word), `previousStatus`, `lastOutcome`, `lastTouchedAt` and `requestId`, and every field may be `null`. A plan belongs to the conversation, not one run, and a new conversation starts with none. It is session-scoped, client-readable and live.

| Harness | Records a plan |
| --- | --- |
| Claude Code | Yes, with `recordWork: true`, which `claudeCodeHarness()` sets |
| Codex, Cursor | Only with `recordPlan: true` (default `false`; `codexHarness()` and `cursorHarness()` do not set it) |

A harness that records no plan does not declare the collection, so check the session's resource manifest before showing an empty plan.

### Files touched

Claude Code only, with `recordWork`. `observed-file-ops/**`, keyed `<run id>/<path>`, has `lastKind` (`created` or `edited`), `outcome`, `lastTouchedAt` and `appliedCount` (operations the harness confirmed applied; `0` means the run touched the path and nothing applied; `null` when the count is unknown). It never holds contents. Only the file tools' calls are recorded: an edit made through the shell (`sed -i`, a redirect, `mv`) is not. `observed-gaps/**` gets a row when a file or plan tool call could not be recorded, such as an edit that names no path or a to-do item that was being created when the run ended, so a missing file row is not mistaken for an edit that never happened. A row has `kind` (`file`, `plan` or `run`), `reason`, `rawPath` and `at`, keyed by run and ordinal. Both are session-scoped.

### Pull requests

`observed-pull-requests/**` is session-scoped and client-readable, with no client write. Every field is nullable:

| Field | Value |
| --- | --- |
| `host` | Lower-cased |
| `repository` | `owner/name` |
| `number`, `url`, `title`, `branch`, `requestId` | As GitHub names them |
| `state` | `open`, `closed`, `merged` or `draft` |
| `source` | `tool` (seen in a tool call) or `branch` (found by a branch check) |
| `firstSeenAt` | Epoch ms |

The key comes from host, owner, repository and number, so a pull request seen twice is one row. A row comes from a tool call that creates one and whose output names a `https://<host>/<owner>/<repo>/pull/<n>` link: a shell call running `gh pr create` or `gh pr new`, or a tool named `create_pull_request` under any MCP prefix. `gh pr view`, `gh pr list`, a search, a link only in arguments, and git's `/pull/new/<branch>` hint do not count. The three agent blocks record by default; `recordPullRequests: false` records nothing and does not declare the collection.

- **Merge rules.** A new key is written whole with `firstSeenAt`. An existing row keeps `requestId` and `firstSeenAt` once set. A later sighting fills only a `null` `url`, `title`, `branch` or `requestId`. `state` is replaced by any later sighting that names a different one. A `tool` sighting upgrades a `branch` row's `source`.
- **The pull-request wait** reads each task pull request from GitHub and writes the state it read back to the record with `source: "branch"`.
- **`recordBranchPullRequests(ctx, options)`** from `@flow-state-dev/workspace` writes the pull requests whose head is the run's branch, with `source: "branch"`. The manager runs it before its verdict and when a run fails. With `repository` (`host/owner/name`), `gh` runs outside the checkout with that repository named, so the checkout's own remotes never pick it; the manager passes the host's `pullRequestRepository`. It never throws: when it cannot reach GitHub it records nothing. Its options and answers are on the [workspace API reference](/docs/reference/api/workspace). Only GitHub is supported.

### Following a run's pull requests

A *follower* is a function called with each pull request a run records. It subscribes the run's session to that pull request, so the session hears its reviews, comments and CI. The kit's `onPullRequestRecorded` option builds one, `(installation) => followPullRequest({ providers, installation })` with workforce's `followPullRequest`. With the option unset, nothing follows a pull request a run opens. The wait itself, and what ends it, is under [What marks a run's task complete](#what-marks-a-runs-task-complete).

- A failed CI check on the followed pull request reaches the run whoever ran it, as the check's name, conclusion, head commit and link. A passing one does not.
- The workforce `routines` view's event rows carry `follow: { taskId?, poll? }`. `poll` is `{ everyMinutes, checkedAt, since? }`, `null` when the app polls and this follow's poll has stopped, and absent when the app does not poll. `checkedAt` is when GitHub last answered the poll. A webhook delivery is not a check.
- `followsOfTask(routines, taskId)` and `pullRequestCheck(follows, now)` from `@flow-state-dev/workforce/browser` turn those rows into one line, `{ status, text }`. `PullRequestCheckLine` from `@flow-state-dev/workforce/react` draws that line from `follows` and keeps the age in its text current.

| `status` | `text` |
| --- | --- |
| `checked` | `Checked 3 min ago · every 5 min` |
| `late` | The same with ` · late`: no answer for more than two intervals. |
| `pending` | `Not checked yet · every 5 min` |
| `stopped` | `Not being checked: its scheduled check stopped` |
| `unscheduled` | `Not checked on a schedule` |
| `paused` | `Not checked automatically: paused. Send a message to check now` |
| `unfollowed` | `Not checked automatically: send a message to check now` |

With several follows, the line is the one that most needs a look, `stopped` first.

### Replies to pull request comments

A run answers review comments on its pull request through the host, never by posting on GitHub itself. It needs a poster: `harnessManager({ replies })`, or the kit's `replies` option. Workforce's `operatorGitHub(...)` returns one as `reviewReplies`.

| | Behavior |
| --- | --- |
| The folder | The brief names `<checkout>/.flow-state/data/harness-manager/replies/<attempt>-<run>/`. A prompt builder reads it as `replyFolder` on its run context. |
| A draft | One `.md` file per reply: the link to the comment it answers on line one, the reply after. `ReplyDraft` is `{ file, link, body }`. |
| At turn end | The manager reads the drafts, removes them, and hands them to the poster with the task's pull requests: those its landings touched and the one open from the run's branch, on `github.com` only. |
| The outcome | Each draft ends as a line in the run's session: `Replied to <link>: <reply link>`, or `Reply to <link> was not posted: <reason>.` |
| Refused unread | A draft that is a link, is not a regular file, resolves outside the checkout, or is over 32 KB. At most 50 drafts are read per run. |
| A `read-only` turn | Posts nothing. A turn that only answers on a merged or closed pull request cannot change GitHub. |

`ReviewReplyPoster` is `{ post(ctx, drafts, scope), resources? }`. `post` answers one `{ file, link, posted?, refused? }` per draft. A poster that fails never fails the run.

### Usage and cost

- The handle's `usage` is `{ inputTokens, outputTokens }` or `null`, and `cost` is `{ usd, basis: "reported" | "estimated" }` or `null`. Values are never invented. Claude Code reports a cost. Codex and Cursor estimate one from the model price table, `null` when no model was named or the table has no row. Cursor's own model ids are mostly not in the table, so its cost is usually `null`.
- The run record keeps the last attempt's `usage` and `costUsd` and clears them when the next attempt opens. They are for display; they do not affect whether a run passes or retries.
- **Subscription windows** (how much of a plan is used) are in `harness-usage/**`: one record per user and harness, user scope, no history. `status` is `windows`, `api-key`, `signed-out` or `unavailable`, with `plan` and `windows` (each with `origin` `read` or `run`). Clients read the rows through the usage view. Clients never see the account or the timestamps of the server's own checks.
- The kit serves no usage view. `harnessUsageFlow` is on the [harness-manager API reference](/docs/reference/api/harness-manager).

## The result handle

Every harness block returns a handle of the same shape, and a manager reads success from its `status` alone. Its input is `{ prompt, attachments? }` only. `cwd`, `resume`, `model` and `access` are configuration, never input, so a model cannot choose where a run works, which conversation it resumes or how far it reaches.

| Field | Values |
| --- | --- |
| `source` | `claude-code/sdk`, `codex/sdk` or `cursor/sdk` |
| `status` | `running`, `completed` or `errored` |
| `sessionId` | The harness's conversation id, or `null` when unknown. A resumed run's id starts as the one asked for, so `onSession` firing is what confirms it. For Cursor it is the agent, each prompt being one run in it. |
| `url` | A link to the run, or `null` |
| `dispatchedAt` | Epoch ms |
| `outcome` | `finished`, `stopped-at-limit`, `failed`, or `null` for no terminal result |
| `finalMessage` | The last assistant message, or `null` |
| `usage`, `cost` | As in [usage and cost](#usage-and-cost) |

Beside the shared fields, Claude Code returns `resultSubtype` (`success`, `error_max_turns`, `error_max_budget_usd`, `error_during_execution`, `error_max_structured_output_retries` or `null`) and `toolsObserved` (distinct tool names, first seen first). Codex returns `codexUsage` and `failureMessage`. Cursor returns `cursorUsage` and `failureMessage`.

- **How `outcome` is set.** Claude Code's `success` is `finished` unless `is_error` is set, then `failed`. `error_max_turns` and `error_max_budget_usd` are `stopped-at-limit`. Anything else is `failed`, and `null` means no terminal result arrived. Codex and Cursor give `finished` or `failed`. A Cursor run reported cancelled reads `failed` with the reason on `failureMessage`.
- **A run the agent itself fails** comes back as a handle with `status: "errored"` and no throw. For Claude Code `outcome` is `stopped-at-limit` or `failed` with a `resultSubtype`, and a turn ending on an API error is `success` with `is_error`, so `failed` with `resultSubtype: "success"`. For Codex and Cursor `outcome` is `failed` with `failureMessage`. Nothing retries.
- **A thrown run returns no handle.** A stopped run (a deadline or a cancel) is a throw. Its session id has already reached `onSession`, so the run can be continued.

| Agent | Errors thrown |
| --- | --- |
| Claude Code | `ClaudeCodeAgentRunError` (the SDK threw mid-stream), `ClaudeCodeSdkNotInstalledError`, `ClaudeCodeAgentAbortedError` (carries `sessionId`) |
| Codex | `CodexAgentRunError`, `CodexAgentConfigError`, `CodexSdkNotInstalledError`, `CodexAgentAbortedError` (carries `sessionId`) |
| Cursor | `CursorAgentRunError` (also a run passed `contained`), `CursorAgentConfigError`, `CursorSdkNotInstalledError`, `CursorAgentAbortedError` (carries the agent id on `sessionId`) |

- **Claude Code hooks.** `claudeCodeAgent({ hooks: { blockErrored: [block], blockCompleted: [block] } })` takes blocks: `blockErrored` runs in order when the run throws, `blockCompleted` when it returns.
- **`harnessFailureKind(error)`**, from `@flow-state-dev/core/harness`, reads through wrapped errors. It returns `"unknown-conversation"` when the agent does not know the conversation `resume` named, else `null`. The run throws and the stored id is untouched.
- **SDK versions.** The three blocks refuse to build against an installed SDK outside the tested range, with one error, `HarnessSdkVersionMismatchError` (code `HARNESS_SDK_VERSION_MISMATCH`). Its message names the SDK, the harness, the installed version (or that it cannot be read) and the range, and gives the install command. An absent SDK is not refused at build: the first run throws the agent's `...SdkNotInstalledError`.
- **A harness value** is the entry an app puts in the keyed `harnesses` slot. Its fields and what the slot refuses are on [Kits and slots](./kits.md#the-harness-value).

**What the manager passes** a harness value's `agent` function, typed `HarnessFeeds`:

| Field | What it carries |
| --- | --- |
| `cwd`, `worktree` | Where the run works, and its real path for a sandbox that names it. |
| `resume`, `onSession` | The conversation to continue, and the hook that confirms the run's own. |
| `model` | The model this run uses, or `undefined` for the harness's own options. |
| `access` | The [level](#access) passed to this run, or `undefined`. Read once per run, a resumed one included. |
| `gitDirs` | The git directories outside the working directory that git writes there. |
| `onUsage`, `onActivity`, `onSteerable`, `onToolApproval` | Usage reports, each message and tool call, the mid-turn steer, and per-call approval (only with `approveTools`). |
| `onEvent` | Marks each event so a working run is not stopped for silence. A harness not handed it is stopped at the idle window however busy it is, and the manager warns once. |

## Per-agent options

| | Claude Code | Codex | Cursor |
| --- | --- | --- | --- |
| Fill the slot with | `claudeCodeHarness()` | `codexHarness()` | `cursorHarness()` |
| Harness ids | `claude-code`, and `claude-code-plan` from `claudeCodeHarness({ plan: true })` | `codex` | `cursor` |
| Package | `@flow-state-dev/claude-code` | `@flow-state-dev/codex` | `@flow-state-dev/cursor` |
| SDK | `@anthropic-ai/claude-agent-sdk` `>=0.3.316 <0.4.0` | `@openai/codex-sdk` exactly `0.164.0` | `@cursor/sdk` exactly `1.0.40` |
| A run passed no level | permission mode `acceptEdits`, no sandbox | a permission profile built for the run, network on | agent mode `agent`, sandbox off |
| Levels held | `read-only`, `contained`, `full` | `read-only`, `contained`, `full` | `read-only`, `full` |
| Credential | `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, or a stored sign-in | `CODEX_API_KEY`, or `codex login` | `CURSOR_API_KEY`, or a stored Cursor login |
| Records a plan | yes | with `recordPlan: true` | with `recordPlan: true` |
| Cost | reported | estimated | usually `null` |
| State remover | `claudeCodeStateRemover` | none | `cursorStateRemover` |

Each harness value takes `access` (its own [level](#access), narrowing every run of it) and `extraEnv` (variables set on every run, in addition to the ones the harness passes through). An app that builds a harness block itself passes the block's own options.

### The environment every run starts with

- **The names a run is handed** are the base names (`PATH`, `HOME`, the proxy names and a few more) plus the ones each harness adds. Both lists are on [Environment](./environment.md#coding-harness-variables).
- `harnessEnv({ pass, env? })` builds an object holding exactly the named variables that are set, read when it is called, so a variable set later is not seen. The list is not a security boundary: a command the run starts as the server's OS user can read the server's own environment.
- `HOME`, and `CODEX_HOME` for Codex, hold the agent's sign-in and resumable state. A Codex conversation or a Cursor agent is found only under the same home.
- The readiness check runs over the same filtered environment. Cursor's stored-login check reads the checking process's own `HOME`, not `env.HOME`, so keep the two the same.
- A block you build yourself, outside a harness value, differs per agent when you set no environment. The harness values always set one from those lists.

| Block | With no environment option |
| --- | --- |
| `claudeCodeAgent` (no `env`) | The run gets the Claude Code pass list, `CLAUDE_CODE_PASS`, and no other server variable. Setting `env` replaces it. |
| `codexAgent` (no `client.env`) | The run gets the server's whole `process.env`. |
| `cursorAgent` (no `env`) | Cursor's runtime runs in the server's own process, and every command inherits the whole `process.env`. |

### Claude Code

Import `claudeCodeHarness`, `claudeCodeAgent` and the errors from `@flow-state-dev/claude-code`. The SDK is an optional peer dependency.

`claudeCodeHarness(options?)` returns the harness value `claude-code` (label "Claude Code"). The collections a run records into are declared on its agent block, so the flow that runs it installs them.

| Option | Default | Meaning |
| --- | --- | --- |
| `plan` | `false` | The value is `claude-code-plan` (label "Claude Code (plan)"): permission mode `plan`, and its own level is `read-only` whatever `access` says. Fill both values for an app with workers of each kind. |
| `access` | none | The value's own level. Ignored with `plan`. |
| `effort` | Claude Code's own | `low`, `medium`, `high`, `xhigh` or `max`. An effort named on the run's model (`params.effort`) wins. |
| `userSettings` | `false` | Also loads the operator's `~/.claude` (see `settingSources` below). |
| `extraAllowedTools` | none | Tools allowed without asking, beside `Read`, `Write`, `Edit` and `Bash`. `Skill`, `Grep` and `Glob` are offered to a run only when named here. |
| `extraEnv` | none | Variables set on every run. |
| `disableSkillShellExecution` | `false` | Shell snippets embedded in skill files do not run. |
| `defaultAuth` | `api-key` | The sign-in preference when the server leaves `FSD_CLAUDE_CODE_AUTH` unset. A value set on the server always wins. |

What the harness value sets on its block:

| Block option | Value | Meaning |
| --- | --- | --- |
| `allowedTools` | `["Read", "Write", "Edit", "Bash"]` plus `extraAllowedTools` | The SDK adds Claude Code's to-do tools (`TaskCreate`, `TaskUpdate`, `TaskGet`, `TaskList`). |
| `permissionMode` | `acceptEdits` (`plan` for the plan value) | |
| `settingSources` | `["project"]` | Loads the working folder's `CLAUDE.md`, skills and `.claude/settings.json`. With `userSettings`, `["user", "project"]`: also the operator's `CLAUDE.md`, skills, agents, plugins, MCP servers and `settings.json`, with hooks off. A `read-only` or `contained` run loads none. |
| `settings` | `{ disableAllHooks: true }` | Every hook off, since a turn could write a hook into `.claude/settings.json` that would run by itself on the next one. |
| `env` | The [variables the harness passes through](./environment.md#coding-harness-variables) for Claude Code, plus `extraEnv` | |
| `detached` | `true` | See below. |
| `recordWork` | `true` | Records the plan and the files touched. Default `false` on a block you build. |
| `sandbox` | none | Set only by the `contained` level. |

Options of `claudeCodeAgent` when you build the block yourself are on the [claude-code API reference](/docs/reference/api/claude-code).

- **`FSD_CLAUDE_CODE_AUTH`** decides which credential a run signs in with on a server that has both `ANTHROPIC_API_KEY` and a `claude` sign-in. It applies to a run, the readiness check and the model list alike. Any other value throws.

| Value | The key |
| --- | --- |
| `api-key` (default) | Is passed when set, so the run bills the key. |
| `prefer-login` | Is held back when Claude Code finds a sign-in without it, and passed when it finds none. A sign-in made after the server started is seen on restart. |
| `login-only` | Is never passed. A run with no sign-in fails to sign in. |

- **`createClaudeCodeWorkspaceMixin({ access })`** runs Claude Code over a projected workspace at the level `access` names, default `contained`. The level wins over the `sandbox`, `settingSources` and `disallowedTools` options given beside it. `full` runs with no sandbox.
- **Sessions.** With `detached: false`, the default, the block keeps the SDK session id in session state under `sdkSessionId` and a run log under `sdkAgentRuns`, and resumes the last session on the next request. `detached: true` turns all of that off, which a task-board worker needs because a dispatched run refuses a block that declares session state. The handle carries the `sessionId` either way. `resume` and `onSession` work only with `detached: true`: passing either without it throws when the block is built. `onSession` fires during the run, the moment the agent names its session. The aborted error carries the session id.
- **Credential check.** `probeClaudeCodeAccount` asks the SDK for the account without a model call, and is on the [claude-code API reference](/docs/reference/api/claude-code). It reports where a credential would come from, not that it works: a key that is set but rejected reads as an account.
- **Not ready** reads `The Claude Code SDK is not installed: <reason>` with remedy `Install @anthropic-ai/claude-agent-sdk`, or `Claude Code has no credential: <reason>` with remedy ``Sign in with `claude`, or set ANTHROPIC_API_KEY``, or, for no answer, `<reason>, so Claude Code's sign-in is unknown` with `unanswered: true` and no remedy. An unanswered probe is asked once more first.
- **Items a run emits:**

| Activity | Item |
| --- | --- |
| Assistant text | `message` |
| Extended thinking | `reasoning` (nothing when its text is withheld) |
| Tool call and result | `tool_output` with the call's id, name and arguments, and a transient status (the Bash `description`, or `Using <tool>…`) |
| A sub-agent | A `container` with a transient status cut at 120 characters |
| Run start, API retry, compaction | Transient statuses, cleared on the first output after them |
| Run loaded | One `data` item of type `claude-code-loaded`: the model, `CLAUDE.md` files, skills and effort |
| Run end | A kept status `Claude Code agent run completed in <duration>.` or `Claude Code agent run errored (<reason>).` |
| Failure | An `error` item |

### Codex

`codexHarness(options?)` fills the slot with id `codex` and label "Codex". A run's model may name an effort (`{ id, params: { effort: "high" } }`), which wins over the `effort` option. The model list reports each model's efforts as `variants`. `CodexHarnessOptions` is `CodexAgentOptions` less what the manager sets per run (`cwd`, `resume`, `onSession`, `onActivity`, `onEvent`, `writableDirectories`, `runConfig`), plus `access` and `extraEnv`.

- **Prerequisites.** A run needs `CODEX_API_KEY` or a logged-in Codex account, and expects a git repository: pass `thread: { skipGitRepoCheck: true }` to run elsewhere. A different SDK version, or one that cannot be read, throws `HarnessSdkVersionMismatchError` at build. There is no override.
- **A run passed no level** works under a permission profile built for that run. It reads everything, and writes its checkout, the temp directories, any directories the block's `additionalDirectories` option lists and the git directories the manager passes it, so git works in a worktree whose index, objects and refs live in the primary repository. Network is on unless `thread: { networkAccessEnabled: false }`. It never writes the checkout's `.git` or `.codex`, or an object store's `info` and `pack`.
- **`thread: { sandboxMode }`** replaces that profile with the mode you name, with those git directories added as writable directories. A run passed a level uses [that level's sandbox](#access) instead of either.
- **What the harness value sets:** `name: "codex"`, `client.env` from the [variables the harness passes through](./environment.md#coding-harness-variables) for Codex plus `extraEnv` (always, over any `client.env` given), and the manager's `cwd`, `resume`, `onSession`, `onActivity`, `onEvent`, `model` and `access`. It passes no `onSteerable`.

Options of `codexAgent` are on the [codex API reference](/docs/reference/api/codex). The ones below matter to a block you build:

| Option | Meaning |
| --- | --- |
| `effort` | A level or a resolver. Wins over a `modelReasoningEffort` set in `thread: { ... }`. |
| `writableDirectories` | A resolver for more directories the run may write, such as a worktree's git directories. Added after the block's `additionalDirectories`. |
| `runConfig` | `(run, ctx) => string[] \| undefined`: raw `--config` overrides for one run passed no level, such as a permission profile naming the run's directories. Called with `{ workingDirectory, writableDirectories }` once both resolve. The directories then reach Codex only through it. |

- **Readiness.** The SDK version first, then a credential source: a non-empty `CODEX_API_KEY`, else `codex login status` succeeding. It tests that a source exists, not that it is valid. Not ready reads `Codex has no credential: <reason>` with remedy ``Run `codex login`, or set CODEX_API_KEY``, or `The Codex SDK could not be loaded: <reason>` with remedy `Install @openai/codex-sdk`, or, for no answer, `<reason>, so Codex's sign-in is unknown` with `unanswered: true` and no remedy. The harness gives the check 30 s.
- **Errors.** An empty prompt throws before anything is spawned. A missing SDK throws on the first run. A different SDK version, or a `workingDirectory` or `signal` in `thread: { ... }`, or a `signal` in `client`, throws at build. The CLI exiting non-zero throws, carrying its stderr. The deadline throws with no handle. Resuming a conversation Codex does not have throws `CodexAgentRunError` with `harnessFailure` `"unknown-conversation"`, and the id you hold is left as it was.
- **Permissions.** A headless Codex run is set not to ask. The profile, or the sandbox and approval policy in `thread: { ... }`, decide what a run may do. Nothing else does.
- **Sessions and attachments.** Codex keeps no session state, so it has no `detached` option. It accepts image attachments.

### Cursor

`cursorHarness(options?)` fills the slot with id `cursor` and label "Cursor". `CursorHarnessOptions` is `CursorAgentOptions` less `cwd`, `resume`, `onSession`, `onSteerable`, `onActivity` and `onEvent`, plus `access` and `extraEnv`. Only Cursor's local runtime is supported: a `cloud` bag in `agent` or `send` is refused when the block is built, and so is an `agentId` or `local.cwd` in `agent`. A different SDK version throws `HarnessSdkVersionMismatchError` at build, naming both versions.

| Option | `cursorHarness()` sets | Meaning |
| --- | --- | --- |
| `model` | `"default"` | Cursor's own model id (`"default"` lets Cursor pick), or `{ id, params }`, or a resolver. Cursor's SDK refuses a local agent with no model, so the harness always sends one. A model named in `agent.model` or `send.model` is used when `model` names none. |
| `agent.mode` | `"agent"` | |
| `agent.local.sandboxOptions.enabled` | `false` | Off for a run passed no level, so nothing confines the agent's commands. Turn it on with `agent: { local: { sandboxOptions: { enabled: true } } }`. Cursor's sandbox fences the shell and not its file tool, which is why Cursor holds no `contained` level. |
| `env` | The [variables the harness passes through](./environment.md#coding-harness-variables) for Cursor, plus `extraEnv` | Unset on a block you build: Cursor's runtime in the server's process, every command inheriting the whole `process.env`. Set: the runtime runs in a separate Node process whose environment is exactly this. A function anywhere in `agent` or `send`, or a custom `resolveCursorClient`, is then refused at build. A process that cannot start fails the run and never falls back to the server's process. |
| `recordPlan` | `false` | Records the to-do list only when `true`. |
| `recordPullRequests` | `true` | |
| `name` | `"cursor"` | Default `cursor-agent` on a block you build. |

Other options of `cursorAgent` are on the [cursor API reference](/docs/reference/api/cursor).

- **Steering.** `onSteerable` is offered once the prompt is sent, on a run that can steer, then `null` on every exit. `steer(text)` answers `"delivered"` only for Cursor's delivered signal, else `"refused"`. A turn that ends with an answer owed waits for it, with no timer.
- **Sign-in.** A key counts only when `CURSOR_API_KEY` in the run's environment is non-empty. The stored login is read under the checking process's own `HOME`. With neither, the reason is `no CURSOR_API_KEY in the run's environment and no stored login`. `cursorSignIn` is on the [cursor API reference](/docs/reference/api/cursor).
- **Readiness** checks the SDK version and that the SDK loads (a key counts only when the SDK also loads), then sign-in. Not ready reads `Cursor has no sign-in: <reason>` with remedy `Set CURSOR_API_KEY, or sign in to Cursor`, or `The Cursor SDK didn't load or answer: <message>` with remedy `Install @cursor/sdk`. It never throws.
- **Conversations.** The handle's `sessionId` is the Cursor agent id, and each prompt is one run inside it. The package stores nothing. Resuming an unknown agent throws `CursorAgentRunError` with `harnessFailure` `"unknown-conversation"`. A run Cursor fails returns `status: "errored"` with `failureMessage`, no throw and no retry. A cancelled step throws `CursorAgentAbortedError`. `cost` is usually `null` because Cursor's model ids are not in the price table, so read `cursorUsage` for the counters. The block accepts image attachments.

## Other workspace exports

These are in `@flow-state-dev/workspace` for an app that builds its own host or runner. Signatures are on the [workspace API reference](/docs/reference/api/workspace).

| Export | What it is for |
| --- | --- |
| `acquireLock`, `tryAcquireLock`, `refreshLock(lease)`, `releaseLock` | A lock file. `AcquireOptions.onHeld(holder)` is called once with the `LockHolder` when the lock is found held by a live holder. A lock whose holder's process has exited on the same machine is taken at once. |
| `checkoutGitDirs({ repository, checkout, branch })` | The git directories outside a worktree that git writes when a run commits, fetches or pushes there. The manager feeds them to a harness as `gitDirs`. |
| `privateTempRoot(name, purpose)` | `<tmpdir>/<name>-<uid>`, made if missing and checked private to this OS user. |
| `scopeFolder(root, scope, principal)`, `workspacesRoot(root)` | The folder a scope's files go in, `root/workspaces/<scope>/...`, and the folder they all sit under. Pass the app's data root as `root`. |
| `projectionSession({ place, mounts })` | A projection kept across calls. `ProjectedEntryState` is one entry's state. |
| `runBytes`, `stopProcessGroups` | Run a command for its raw output, and stop process groups with SIGTERM then SIGKILL. |

### Committing a contained turn

`commitTurn(place, { message })` answers `{ commit }`, `null` when nothing changed. It makes one commit of every change in the checkout:

| | Behavior |
| --- | --- |
| What is committed | Every change git's own ignore rules do not exclude. Nothing inside a submodule. |
| What never runs | Hooks, clean and smudge filters, fsmonitor and signing programs from the shared clone's config. |
| Author | `fsdev host <host@fsdev.invalid>` when the host's git names none. |
| `git-dir-unrecorded` | The place's record names no git directory. Nothing is committed. |
| `git-dir-moved` | The worktree's `.git` file names another git directory than the one the place was made with. |
| `git-too-old` | The host's git is older than 2.31. |

Each refusal is a `WorkspaceRefusedError`, and under the manager it refuses the run. The turn's changes stay in the checkout.

- **Git directories.** The manager passes a harness the git directories its branch needs as `gitDirs`, from `checkoutGitDirs`. A harness session gets them when its `HarnessSessionWorkspace` has the optional `gitDirs(place)`.

## Where each part is stored

| Part | Owner | Who can see it | Stored | How many |
| --- | --- | --- | --- | --- |
| The checkout (directory, branch, commits) | The user the run belongs to; on a shared board, the user who started the run | Anyone with access to the host's disk. The user's worktree list names it. | On the machine that ran it, under the host's `root` | One per task and phase. Retries reuse it, and never two attempts in one tree at once. |
| The run record `runs/**` | The user | The run's user from a later session, through server code. Not client-readable. | The app's store, as a resource collection | One row per run. Nothing prunes it. |
| The task (its output, holds, steers, `statusNote` and `attempts`) | The board's owner | The Inbox, `getTask`, `listTasks` and `codingBoard` | The board's store | One per task |
| The user's worktree list `worktrees/**` | The user, written only by the host | The user's sessions, a model and clients (read, live) | The app's store | One row per worktree, never deleted |
| Held work | The run's owner | Server code | The host's `heldWork` store | One current pack per run, and off unless the host has a store |
| Plan, file operations, pull requests | The run's session | Clients (read, live) | The app's store, session scope | See [What a run records](#what-a-run-records) |
| A review's screenshots | The run's user | That user alone | The user's kept files | At most 12 screens per review, deleted when the review stops waiting |
| Subscription usage `harness-usage/**` | The user | The user's own rows, through the usage view | The app's store, user scope | One current record per user and harness |
| Readiness rows | The process | Every user the flow signs in, through `readiness` | Process memory only | One per harness filled |
| The question file and reply drafts | The run | Anyone with the disk, kept out of git by the host's `info/exclude` line | In the checkout, under `.flow-state/data/harness-manager/` | One question file per run that asks; drafts are removed once read |
| Host processes | The host | Anyone with the disk; `host.processes()` and `fsdev worktrees` | A registry and logs under `<root>/.processes/` | One per worktree and declared name |
| A question, review, approval or pull-request wait | The task | The user (Inbox, `getTask`) | On the task as an open hold | One open hold at a time per wait, oldest first |

## Next

- [Coding harnesses](../concepts/coding-harnesses.md): what a harness is and what the `coder` flow does with one.
- [Kits and slots](./kits.md): the `harnesses` kit's options and how harness values fill its slot.
- [Task board](./task-board.md): the statuses, holds and attempts a run's task moves through.
- [WORKER.md](./worker-md.md): the file a coding worker is written in, and its `flow`, `harness` and `review` lines.
- [CLI](./cli.md#fsdev-worktrees): `fsdev worktrees`, for listing, removing and previewing worktrees from a terminal.
- [Environment](./environment.md): the variables each agent's sign-in reads.
