---
title: Coding harnesses
type: concept
description: A coding agent such as Claude Code, Codex or Cursor, run as one block in a checkout of its own, with a verdict read before its task counts as done.
---

import Figure from "@site/src/components/Figure";
import SupervisedRun from "./figures/a-supervised-run.svg";
import HarnessSlot from "./figures/the-harness-is-a-slot.svg";

# Coding harnesses

A coding harness is how an app hands a coding agent a job and gets back work it can trust. Point an agent at code and it edits the directory you are working in. Then it stops, and stopping looks like finished.

So a harness gives the agent a directory of its own, and holds the task open until a verdict says the work is done.

## If you know coding agents

The agent is the one you already use at a terminal: Claude Code, Codex or Cursor, each the vendor's own. It takes a prompt, works in a loop in a directory, and reports what it did.

The difference is who runs it. Flow State runs the agent as a step with a typed input and a typed result, in a directory it prepared, and decides when the work counts.

## The model

Take a task called `fix-cart-test`. It sits on a board, filed for the worker `engineering.coder`, with the goal "make `cart.test.ts` pass". The run happens in a checkout, a directory and git branch made for that task. When the agent stops, a verdict is read. Only then does the task complete.

<Figure svg={SupervisedRun} caption="A supervised run: checkout, agent, verdict" description={"Three boxes from left to right. The task fix-cart-test, with its goal, worker engineering.coder and harness claude-code, is on the board and has a hatched top because it outlives the request. An arrow leads to the run, claude-code working in its own git branch and its own directory, with a note that it is set up apart from your working tree. An arrow leads to the verdict: status completed, outcome finished, pnpm test passes. The last row, then the task completes, is highlighted. A dashed arrow runs from the verdict back to the task and is labelled not done."} />

## A coding agent as a block

A harness is a block, one step of a flow. On its own it needs a prompt and nothing else:

```ts title="src/flows/tidy/blocks/tidy-imports.ts"
import { claudeCodeAgent } from "@flow-state-dev/claude-code";

export const tidyImports = claudeCodeAgent();
// Step it in a flow with { prompt: "Tidy the imports in src/." }
```

It returns one result shape whichever agent ran, so code that reads it does not change when the agent does. A block like this has no checkout and no verdict. Those come from the harness kit, a feature an app installs. The [Harness runs](../reference/harness-runs.md) reference lists the fields.

## Install the kit

The harness kit turns coding tasks into supervised runs. It needs Workforce, the kit that runs workers, and an agent to run:

```ts title="fsdev.config.ts"
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { createFlowState } from "@flow-state-dev/engine";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";

const appRoot = dirname(fileURLToPath(import.meta.url));

const workspace = localRepoWorkspaceHost({ root: "./runs", repo: "/work/acme-shop", baseRef: "main" });

export default createFlowState({
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
  kits: [
    workforce({ agent: { model: "openai/gpt-6-luna" } }),
    harnesses({ workspace, checks: { commands: ["pnpm test"] } }),
  ],
  fill: { [harnesses.slots.harnesses]: [claudeCodeHarness()] },
});
```

`workspace` says where runs work and where their files come from, and `checks` are commands a run has to pass. `fill` hands the kit its agent. A worker is an agent defined by a file, and it becomes a coding worker with two lines:

```md title="workforce/teams/engineering/workers/coder/WORKER.md"
---
description: Fixes failing tests in the shop's repository.
flow: coder
harness: claude-code
---

Fix what the task describes. Keep the change small.
```

## Its own checkout

Each task gets its own git branch and its own directory, and a retry picks up the work already in it. Two users working the same issue get separate checkouts. Setting up a run never touches your working tree or index. They do share the repository's refs: a run can create or move branches and tags in the repository it was cut from.

The checkout is where the agent is pointed, not a jail. How far a run reaches is its access level: `read-only`, `contained` to its working folder, or `full`. The app above sets none, so Claude Code runs shell commands as the server's user and can reach the rest of the machine, whether a task tells it to or a file it reads does. Set a level on the workspace, or on one agent with `claudeCodeHarness({ access: "contained" })`. [Harness runs](../reference/harness-runs.md#access) has what each level allows for each agent.

## A verdict before it counts

The agent finishing and the task being done are separate facts. A task completes when the run ended normally and, if it changed files, your `checks` pass in the checkout. A run that opened a pull request then waits for it: the task completes when the pull request merges, and is cancelled if it closes unmerged. A run that spends its turns or budget stops cleanly and is not done.

Anything short of done fails the attempt, and the next attempt is told why. A green check is evidence, not proof: the checkout's scripts are ones the agent could edit. Set `review: true` on the kit to have a user read the commits before the task completes. In a repository you list in `localRepositories`, with `pullRequests` on, a run that already pushed all of them to the task's pull request isn't asked: you review it there. The order of the conditions and the run's statuses are in [Harness runs](../reference/harness-runs.md).

## Asking you a question

A review, or a run you let ask, stops the task and waits on you. While it waits nothing runs, and its checkout stays on disk. The question shows in your Inbox, the list of things waiting on a user. A review you turned on waits there. By default the agent does not ask you questions itself. [Harness runs](../reference/harness-runs.md) shows how to let it.

You answer a question in the Inbox, or by typing a line in the run's session. The answer resumes the same coding session in the same checkout, and does not use up a retry. A review is answered in the Inbox: accepting it completes the task, and asking for changes sends your words to the same session for one more run.

## Choosing a harness

Agents go in a slot called `harnesses`. A slot is an opening the harness kit leaves for an app to fill, and each agent is one value in it, with an id.

<Figure svg={HarnessSlot} caption="The agent is a value in a slot" description={"Three boxes from left to right. The worker file for engineering.coder says flow coder and harness claude-code; the harness line is highlighted as the one line you change. An arrow leads to the coder flow, which takes the checkout, runs the agent and reads the verdict, the same for every agent. An arrow leads to the harnesses slot, which holds two values in boxes, claude-code from claudeCodeHarness() and codex from codexHarness()."} />

Add Codex by putting its value beside Claude Code's:

```ts title="src/lib/coding-agents.ts"
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { codexHarness } from "@flow-state-dev/codex";

export const codingAgents = [claudeCodeHarness(), codexHarness({ model: "gpt-6-luna" })];
```

Pass it as `fill: { [harnesses.slots.harnesses]: codingAgents }`. In this app, moving `engineering.coder` to Codex changes its `harness:` line to `codex`. The flow does not change, and what differs between agents lives inside each value.

The worker decides the agent. A task assigned to `engineering.coder` runs on the harness its file names, and whoever files it can't choose another. To use a different agent, assign the task to a coder that names it. An app that fills several harnesses must have every coder name one.

A task may name its model and effort. Its first run freezes the agent, the model and the mode, which says what kind of work the task is. A retry, or a line you type to the run later, reaches the same ones.

Before each task the flow checks that its harness can run on this machine. If it can't, say Codex has never been signed in here, the task fails at once with the reason and what to run, such as `codex login`. It never falls back to another agent.

## Whose name is on the commits

A run's git and `gh` act as whoever the server's machine is signed in as. To have runs commit, push and open pull requests as an account of their own, give each harness value that account's environment. Here is `coding-agents.ts` again, with an account:

```ts title="src/lib/coding-agents.ts"
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { codexHarness } from "@flow-state-dev/codex";
import { gitHubAccountEnv, gitHubAccountFrom } from "@flow-state-dev/core/harness";

const bot = gitHubAccountFrom(process.env, {
  token: "SHOP_BOT_TOKEN",
  name: "SHOP_BOT_NAME",
  email: "SHOP_BOT_EMAIL",
});

const asBot = bot === undefined ? {} : { extraEnv: gitHubAccountEnv(bot) };

export const codingAgents = [claudeCodeHarness(asBot), codexHarness({ model: "gpt-6-luna", ...asBot })];
```

`gitHubAccountFrom` reads a token, a name and an email from three variables you name. All three set is an account, none set is `undefined`, and some set throws. `gitHubAccountEnv` builds the variables that make git and `gh` act on github.com as that account, and `extraEnv` sets them on every run. The agent can read its own environment, so give the token no more reach than the repository needs.

## What it gets you

- **Failures stay in a branch.** A failed attempt leaves its changes on its own branch, not in your checkout.
- **Done means checked.** `fix-cart-test` is not closed because the agent went quiet.
- **Questions wait for you.** Your answer continues the same session, without using a retry.
- **Agents are interchangeable.** Codex is one more value in the slot. The flow stays the same.
- **A task keeps its agent.** A retry of `fix-cart-test` next week runs on the agent and model it started with.

## How it fits with the others

A coding worker is a [worker](./workers.md) on the `coder` flow. A lead that delegates to it files a task on a [board](./tasks-and-boards.md), and the run is the work of that task.

## Next

- [Harnesses](../catalog/harnesses/index.md) is the kit's page: install it, modes and its views.
- [Harness runs](../reference/harness-runs.md) has run states, the verdict contract, access levels and per-agent differences.
- [The harness kit](../reference/kits.md#the-harness-kit) has every option, modes and a coding task's input.
- [Workers](./workers.md) covers the file that makes `engineering.coder`.
- [Kits and slots](./kits-and-slots.md) covers how a kit opens a slot and an app fills it.
