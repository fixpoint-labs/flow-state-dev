---
title: Harnesses
type: catalog
description: Run a coding agent such as Claude Code, Codex or Cursor on a task in a checkout of its own, choose the agent by the worker a task goes to, and hold the task open until checks and, if you ask, a user say the work is done.
---

import Figure from "@site/src/components/Figure";
import WhatThisInstalls from "./figures/what-this-installs.svg";
import OneRun from "./figures/one-run.svg";

# Harnesses

The harnesses kit lets an app hand a coding task to a coding agent and get back work it can trust. Point an agent at a directory and it edits whatever is there. Then it stops, and stopping looks like finished.

So the kit gives each task a checkout of its own, a git branch in a directory made for it, and holds the task open until your checks say the work is done. The agent is a value you plug in: Claude Code, Codex or Cursor.

Harnesses is a kit, a feature an app installs with one config line. It needs Workforce, the kit that runs workers, each a named agent defined by a Markdown file. [Coding harnesses](../../concepts/coding-harnesses.md) explains the model. This page is what the kit adds.

<Figure svg={WhatThisInstalls} caption="What the harnesses kit installs" description={"Three columns. On the left, your app: a coding worker file with flow coder, which runs on the one agent filled, and fsdev.config.ts calling workforce, harnesses with a workspace, and fill with claudeCodeHarness. Arrows lead from the worker file to the coder flow, which runs each coding task in its own checkout, and from the config to the harnesses flow, which says which agents can run here. An arrow leads from the harnesses flow to its readiness view, with a row per agent filled. Along the bottom, the kit opens one slot for agents, harnesses, which is highlighted, and fills slots in Workforce: workerFlows, which adds the coder flow, and uses, which adds agent readiness to context. Two notes say the kit requires Workforce, and that every agent is a value the app fills in."} />

## What you get

- **A checkout per task.** A task such as `fix-cart-test` runs on its own branch. A failed attempt leaves its changes there, and a retry continues from them.
- **A verdict before done.** The task completes when the run ended normally and your checks pass in its checkout, not when the agent goes quiet.
- **Questions that wait.** A review, or a tool approval, holds the task and its checkout until a user answers.
- **An agent per coder.** The worker a task goes to decides its coding agent. A task may name a model, and keeps the agent and model it started with.
- **Modes.** An app names its kinds of coding work, such as `implement` and `answer`, each with its own brief and its own test of done.
- **Project code.** With one setting, a task works in a project's repository.

## Install it

```bash title="Terminal"
pnpm add @flow-state-dev/harness-manager @flow-state-dev/claude-code @anthropic-ai/claude-agent-sdk @flow-state-dev/workforce @flow-state-dev/workspace @flow-state-dev/orchestration
```

```ts title="fsdev.config.ts"
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { createFlowState } from "@flow-state-dev/engine";
import { codingDrainBudgetMs, harnesses } from "@flow-state-dev/harness-manager/kit";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";

const appRoot = dirname(fileURLToPath(import.meta.url));

const workspace = localRepoWorkspaceHost({ root: "./runs", repo: "/work/acme-shop", baseRef: "main" });
const checks = { commands: ["pnpm test"] };

export default createFlowState({
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
  kits: [
    workforce({ agent: { model: "openai/gpt-6-luna" } }),
    harnesses({ workspace, checks }),
  ],
  fill: { [harnesses.slots.harnesses]: [claudeCodeHarness()] },
  dispatchDrainTimeoutMs: codingDrainBudgetMs({ checks }),
});
```

`workspace` turns coding on. Its `root` is the directory every checkout is made under, and every run is a branch of `/work/acme-shop` cut from `main`. `fill` puts Claude Code in the kit's slot.

With no `workspace`, `harnesses({})` leaves coding off. The kit then serves only the view task cards read, `codingBoard`, with no `coder` flow and no readiness check.

`codingDrainBudgetMs` takes the options you give `harnesses` that set how long a run can take, so a shutdown waits long enough for one.

A worker becomes a coding worker with the `flow: coder` line in its file. It needs no `harness:` line here, because only one harness is filled:

```md title="workforce/teams/engineering/workers/coder/WORKER.md"
---
description: Fixes failing tests in the shop's repository.
flow: coder
---

Fix what the task describes. Keep the change small.
```

The body is the worker's instructions in the run's brief. [Harness runs](../../reference/harness-runs.md) covers the worker file's other lines.

## Use it

### Where a run works

<Figure svg={OneRun} caption="One run, with the kit's config keys" description={"Three boxes from left to right. The task fix-cart-test, with goal cart.test.ts passes, worker engineering.coder and harness claude-code, is on the board and has a hatched top because it outlives the request. An arrow leads to the run, claude-code in its own checkout, cut from workspace, on its own git branch and stopped by idleTimeoutMs when it goes quiet. An arrow leads to the verdict: checks pnpm test, and review off unless set. The last row, then the task completes, is highlighted. A dashed arrow runs from the verdict back to the task, labelled not done. Three notes say the run starts in a checkout made from workspace, that checks and review decide in that order, and that not done sends the task back to the board with the reason."} />

Each task gets a git worktree in a folder under `root`, on its own branch, whose name starts with `fsd/`. A retry lands in the same directory. The checkout is where the agent is pointed, not a jail. How far a run can reach beyond it is its access level, which each harness value takes as `access`. [Harness runs](../../reference/harness-runs.md#access) has the levels and what each agent can hold, with the checkout layout and the run timeouts.

### The verdict

A task completes when its run ended normally and, if it changed files, the commands in `checks` pass in the run's checkout. With `pullRequests` on, the default, a pull request the run opened holds the task until it merges or closes. With `review` on, a user's review holds it too, except in [some cases where the run already pushed all its commits to its pull request](../../reference/harness-runs.md#what-marks-a-runs-task-complete).

In the app above, `fix-cart-test` completes only when `pnpm test` passes in its checkout. A green check is evidence, not proof: the checkout's scripts are ones the agent could edit.

Anything short of done fails the attempt, and the next attempt's brief says why. [Harness runs](../../reference/harness-runs.md#what-marks-a-runs-task-complete) has the conditions in order and the shape of a completed task's output.

### Which agent a task runs on

The agent belongs to the worker. A task assigned to a coder runs on the harness that coder's `harness:` line names, and nothing on the task overrides it. To run a task on another agent, assign it to another coder.

With more than one harness filled, every coder names one, and a worker that names none is refused at start.

A task can name its model, checked against the coder's harness:

```json title="A createTask call"
{
  "title": "Fix the cart test",
  "goal": "cart.test.ts passes.",
  "assignee": "engineering.coder",
  "input": { "model": { "id": "gpt-6-luna", "params": { "effort": "high" } } }
}
```

That call suits a coder with `harness: codex`. A model the harness doesn't list is refused with the ones it does. Leave `model` out and the run uses the harness's default. [Harness runs](../../reference/harness-runs.md#what-the-kit-adds) has the rest of these rules.

### Modes

A mode is one kind of coding work. Register them on the kit, and a task names one in its input:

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
    doneWhen: (run) => run.answer !== null,
  },
};
```

Add `modes: codingModes, defaultMode: "answer"` to `harnesses`. A task filed with `input: { mode: "implement", issue: "SHOP-142" }` gets the first brief, and one that names no mode is filed as `answer`. A mode the app doesn't have, or `implement` with no `issue`, is refused at filing with the reason. Your `checks` apply in every mode. With no `modes`, the kit has one, `default`. [The kits reference](../../reference/kits.md#modes) has a mode's fields.

### Questions to a user

A review asks a user to read the run's commits, and shows in the user's Inbox, the list of things waiting on a user. With `approveTools: true`, a Claude Code run also stops to ask before its tool calls. A screen of your own answers a review like this:

```ts title="src/lib/review.ts"
import type { Client } from "@flow-state-dev/client";
import { createInboxClient, type InboxItem } from "@flow-state-dev/orchestration/inbox";

export async function acceptReview(client: Client, item: InboxItem) {
  await createInboxClient(client).answer(item, { value: { verdict: "accepted" } });
}

export async function askForChanges(client: Client, item: InboxItem, words: string) {
  await createInboxClient(client).answer(item, { value: { verdict: "revise", words } });
}
```

`accepted` completes the task. `revise` sends `words` to the same session for one more run. Reviews need a host with durable execution, one that can resume a waiting task after a restart. [Harness runs](../../reference/harness-runs.md#review) has the review's data, including the files the commits changed, and what happens at a deadline.

### A project's code and files

Set `project: true` and a task works in a project: its conversation's, set with the `setWorkProject` tool, or else the one the task names. It needs one, runs in its checkout, and passes the project's checks in place of the kit's `checks`. The host's `source` comes from `@flow-state-dev/projects`, and Workforce's `runProjectLookup` tells it which project a run is in:

```ts title="src/lib/workspace.ts"
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { projectWorkspace } from "@flow-state-dev/projects";
import { runProjectLookup } from "@flow-state-dev/workforce";

export const workspace = localWorkspaceHost({
  root: "./runs",
  remotes: { allow: ["github.com"] },
  source: projectWorkspace(runProjectLookup),
});
```

Pass it as `harnesses({ workspace, project: true })`. [Projects](../workforce/projects.md) covers the project, and the [Workforce reference](../../reference/workforce.md#projects-and-workstreams) its repository and checks.

## Slots it opens

The kit opens one slot, `harnesses`. Each entry is a harness value, one coding agent with an `id`: `claudeCodeHarness()` is `claude-code`, `codexHarness()` is `codex` and `cursorHarness()` is `cursor`. Add Codex with `pnpm add @flow-state-dev/codex @openai/codex-sdk@0.164.0` and one more entry. With several filled, each coder's file needs a `harness:` line:

```ts title="fsdev.config.ts"
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { codexHarness } from "@flow-state-dev/codex";
import { createFlowState } from "@flow-state-dev/engine";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { workforce } from "@flow-state-dev/workforce/kit";
import { workspace } from "./src/lib/workspace";

const appRoot = dirname(fileURLToPath(import.meta.url));

export default createFlowState({
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
  kits: [
    workforce({ agent: { model: "openai/gpt-6-luna" } }),
    harnesses({ workspace, project: true }),
  ],
  fill: {
    [harnesses.slots.harnesses]: [
      claudeCodeHarness(),
      claudeCodeHarness({ plan: true }),
      codexHarness({ model: "gpt-6-luna" }),
    ],
  },
});
```

`claudeCodeHarness({ plan: true })` is a second value, `claude-code-plan`. It is a plan harness: its runs are read-only, and a run that changes its checkout fails. [The kits reference](../../reference/kits.md#the-harness-value) has a harness value's fields.

## Slots it fills and views it serves

The kit requires `workforce`. It fills three of Workforce's slots: `workerFlows` with the `coder` flow, which every coding worker runs; `flows` with the `harnesses` flow; and `uses` with a mixin that tells a worker which agents are ready.

The `harnesses` flow holds the kit's views:

- `readiness`, read with no session, has a row per agent filled, saying whether this machine can run it and what to do if not. A ready row says whether a run signs in with a login or an API key. With `exposeAccount: true` it also names the account, for a host whose one user owns the machine.
- [`codingBoard`](../../reference/harness-runs.md#the-coding-board) lists a conversation's coding tasks, with the agent each runs on.

Before each task starts, the `coder` flow checks that its agent can run on this machine. If it can't, the task fails at once with the reason and what to run to fix it, and it never moves to another agent. A worker file whose `harness:` names an agent nobody filled stops the app at start, naming that agent.

## Change it

Besides the options above, the kit takes `screenshots`, `replies`, `worker`, `branchPrefix`, `idleTimeoutMs`, `runTimeoutMs` and `logReadiness`. An unknown key is refused. `idleTimeoutMs` stops a run after 20 minutes with no output from its agent, and `runTimeoutMs` caps a run's total time at 4 hours. [The kits reference](../../reference/kits.md#options) has every option and its default, and shows how to drop the `coder` flow for one of your own.

## Next

- [Coding harnesses](../../concepts/coding-harnesses.md): the model, a checkout and a verdict, and why the agent is a slot.
- [Kits and slots](../../reference/kits.md#the-harness-kit): every option, modes and a coding task's input.
- [Harness runs](../../reference/harness-runs.md): run states, the verdict contract, access levels and workspace options.
- [Projects](../workforce/projects.md): the project a coding task works in.
