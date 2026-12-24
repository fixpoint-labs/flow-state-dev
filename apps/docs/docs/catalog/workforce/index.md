---
title: Workforce
type: catalog
description: A team of named agents your app reads from a folder of Markdown files, shared by every user until one edits it, one built-in agent to run them, and the views a screen needs.
---

import Figure from "@site/src/components/Figure";
import WhatThisInstalls from "./figures/what-this-installs.svg";
import AWorkersTurn from "./figures/a-workers-turn.svg";

# Workforce

Once an app has more than one agent, the same questions come up. Where does each one's brief live? Whose copy is the user talking to? Which may hand work to which? Workforce answers them.

It gives your app a team of named agents, called workers. A team is a [folder of Markdown files](./the-workforce-folder.md) in your repo: each worker gets a name, a job and the instructions for doing it. Every user gets each worker, with conversations of their own, shares the file's version until they edit it, and can hire, edit and fire workers of their own while the app runs. A flow is one self-contained part of your backend, registered with the server for clients to call. One built-in flow, `agent`, runs every worker whose file names no other. [Workers](../../concepts/workers.md) explains what a single worker is.

Workforce is a kit: a feature an app installs. Each starter in this catalog is built on it. What it unlocks:

- **One worker in front of a team.** A [coordinator](./coordinators.md) hands each message to the delegate that should answer.
- **Work handed down.** A worker [files tasks](./delegating-work.md) for its delegates and hears how each ended.
- **Work in milestones.** A [workstream](../../build/workstreams.md) runs a job in judged milestones.
- **Workers that talk.** A worker [messages another](./messaging.md) on the same user's roster.
- **Work that starts on its own.** A [routine](./routines.md) files a task on a schedule, or wakes a worker on an event.
- **Shared projects.** In a [project](./projects.md), users see where each other's work stands, and conversations stay private.
- **Bug reports.** The [Error Reporter](./error-reporter.md) turns a failure that doesn't recover into one report.
- **Screens.** [Components](./screens.md) draw a roster and its task boards.
- **Coding agents.** Claude Code, Codex and Cursor run as workers through the [harnesses](../harnesses/index.md) kit.

<Figure svg={WhatThisInstalls} caption="What the workforce kit installs" description={"Three columns. On the left, your app's workforce folder: teams/support/workers/billing, with its WORKER.md highlighted as the part you write, then a blocks folder and org/workers. Arrows lead from the folder to two flows the kit serves: agent, which runs every worker whose file names no flow, and workforce-roster, which hires, forks, edits, fires and resets. Arrows lead from each flow to some of the views it answers: listTasks_tasks from agent, and roster, workerUsage and routines from workforce-roster. A band below lists four slots the kit opens: workerFlows, uses, flows and sessionFields. Two notes say the folder is read once at start-up, and that another kit adds a kind of worker by filling workerFlows."} />

## What you get

- **A team from a folder.** Add `workforce/teams/support/workers/billing/WORKER.md` and `support.billing` exists, for every user. A description and a body are enough.
- **Workers users own**, hired, forked, edited and fired while the app runs.

## Install it

```bash title="Terminal"
pnpm add @flow-state-dev/workforce
```

```ts title="fsdev.config.ts"
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFlowState } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";

const appRoot = path.dirname(fileURLToPath(import.meta.url));

export default createFlowState({
  kits: [workforce({ agent: { model: "openai/gpt-6-luna" } })],
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
});
```

Set `AI_GATEWAY_API_KEY` or `OPENROUTER_API_KEY`: a gateway key alone is enough, with no gateway package to install. In a bundled Next.js server build, pass a gateway instance under `gateways` too ([Models reference](../../reference/models.md#providers-keys-and-gateways)).

The kit reads `workforce/` in each trusted folder in `folders`, once, at start. Without `folders`, it reads no files. A file that fails to load stops the app; one outside the layout is only reported. [The workforce folder](./the-workforce-folder.md) has the layout.

## Use it

### The built-in agent

A worker file that names no flow runs on `agent`, on the model its `model:` line gives, or `agent.model` where it names none.

<Figure svg={AWorkersTurn} caption="What goes into one turn of a worker" description={"On the left, four boxes with arrows into one dashed box on the right. The boxes are the brief, the tools, memory and the conversation. Memory and the conversation are hatched because they outlive the request. The dashed box is one turn of support.billing, which is one model call of at most 50 steps by default. Two notes say memory is off until the app adds it, and that the model sees the last 50 turns of this conversation and none from another."} />

**Tools.** A `tools:` line lists every tool of the worker's own. The framework adds a few regardless: `tell`, `askSession` where the host can pause a turn, `askUser` there and inside a task, the standing-rule tools on a turn the user started, and the task tools when the worker or a delegate of its takes tasks. A session's `disabledTools` turns any off. A worker's own tool is a block in its `blocks/` folder, named in `tools:`.

```md title="workforce/teams/support/workers/billing/WORKER.md"
---
description: Answers billing questions from the order record.
tools: [look-up-order]
---

You answer billing questions for the support team. Look the order up before you answer, and say plainly when you cannot find it.
```

```ts title="workforce/teams/support/workers/billing/blocks/look-up-order.ts"
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { findOrder } from "../../../../../../src/lib/orders";

export default handler({
  name: "look-up-order",
  inputSchema: z.object({ orderId: z.string() }),
  outputSchema: z.object({ status: z.string() }),
  execute: async ({ orderId }, ctx) => {
    const order = await findOrder(orderId, ctx.session.identity);
    return { status: order?.status ?? "not found" };
  },
});
```

`findOrder` is the app's own lookup, which returns nothing for an order the caller may not see.

Run `fsdev gen`, which writes `workforce/workforce.gen.ts`, a list of every block in the folder. Pass it to the kit as `generated`:

```ts title="fsdev.config.ts"
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFlowState } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";
import * as generated from "./workforce/workforce.gen";

const appRoot = path.dirname(fileURLToPath(import.meta.url));

export default createFlowState({
  kits: [workforce({ generated, agent: { model: "openai/gpt-6-luna" } })],
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
});
```

A `tools:` entry that names a block nothing registers stops the app at start-up, and the error names the entry.

**Skills.** A skill is a folder holding a `SKILL.md`, under `org/skills/`, a team's `skills/`, or a worker's own. A message that starts `/<skill>` activates it for that turn, and a worker that holds one is offered a tool to load it. The [Workforce reference](../../reference/workforce.md#skills) has the settings.

**Memory.** A worker sees its conversation's last 50 turns, a summary of the older ones, and nothing said in another. Turns also fold into the summary when they grow past about 100,000 estimated tokens, and the `compact` action folds them on request. Long-term memory is off until you put the memory mixin in `agent.uses`:

```ts title="fsdev.config.ts"
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFlowState } from "@flow-state-dev/engine";
import { system } from "@flow-state-dev/memory";
import { workforce } from "@flow-state-dev/workforce/kit";

const appRoot = path.dirname(fileURLToPath(import.meta.url));

const mem = system({ model: "openai/gpt-6-luna", working: { capacity: 7 }, episodic: true, semantic: true });

export default createFlowState({
  kits: [
    workforce({
      agent: {
        model: "openai/gpt-6-luna",
        uses: [mem.mixin.with({ recall: false, connect: false, semantic: true, episodic: true })],
      },
    }),
  ],
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
});
```

The one `uses` entry both reads memory and records each answer. Add `capture: false` to read without recording. `agent.hooks` runs your own blocks around each answer.

### A user's own workers

A user hires a worker from the client:

```ts title="src/lib/workforce.ts"
import { createClient } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";

export async function hireScribe(userId: string, baseUrl: string) {
  const workforce = createWorkforceClient(createClient({ userId, baseUrl }));
  const hired = await workforce.hire({ id: "scribe", instructions: "Take short notes." });
  const stop = workforce.watchRoster((roster) => {
    console.log(roster.map((worker) => worker.id));
  });
  return { hired, stop };
}
```

`hired` is `{ id: "scribe", flow: "agent" }`, and `scribe` is on the roster at once, on any process of the app. No file is written. `watchRoster` hands over the roster, and again each time it changes.

- **Fork.** `fork(from, id)` copies a worker, standard or the user's own, into a new worker of the user's own, which does not change when the files do.
- **Edit.** `edit({ id, ... })` replaces each field given on a worker of the user's own.
- **Fire.** `fire(id)` removes the worker. Past conversations stay readable, and a new turn in one is refused.

You can't hire, fork into, or fire under a standard worker's id, or hire under an id already on the roster. The call rejects, naming the id ([messages](../../reference/workforce.md#roster-writes)).

Editing a standard worker makes the user's own copy under the same id, and other users keep the file's version. The copy takes its core instructions, `mixins:` and `tools:` from the file on every turn, and an edit can't change them. A user adds `additionalInstructions`, which the worker reads after its own each turn, under `## Additional instructions`:

```ts title="src/lib/tune-billing.ts"
import type { WorkforceClient } from "@flow-state-dev/workforce/browser";

export async function tuneBilling(workforce: WorkforceClient) {
  await workforce.edit({ id: "support.billing", additionalInstructions: "Quote amounts in euros." });
  return workforce.instructions("support.billing");
}
```

`instructions(id)` answers `{ instructions, additionalInstructions, fixed }`, and `fixed` is `true` for a standard worker. A fork is the user's own worker under a new id, so its instructions, mixins and tools are all theirs to change. `reset(id)` deletes the copy.

| Stored part | Whose | Who sees it |
| --- | --- | --- |
| A standard worker | The app | Every user, the same for all who have not edited it |
| A user's own worker | One user | That user |
| An edited standard worker | One user | That user; everyone else gets the file |
| A worker's skills | One worker, for one user | That user |
| Long-term memory | The user | That user's workers on `agent` |

A user has a separate roster in each organization.

### Hiring from a conversation

A worker can do the hiring. The `hireWorkers` mixin gives it two tools, `hire` and `fire`, which write the roster of the user it is talking to:

```md title="workforce/teams/support/workers/lead/WORKER.md"
---
description: Runs the support desk and staffs it.
mixins:
  hireWorkers: [tools]
---

When the user asks for help no worker covers yet, hire a worker for it. Fire one only when they ask.
```

Naming `hire` or `fire` in a `tools:` line grants them too. Both run only on a turn the user's own message started, and the user approves each one before anything is written. A server without [durable execution](../../reference/durable-execution.md) can't ask, so it refuses both.

The kit's `hire.models` lists the models a hire or an edit may name in `settings.model`. A hire or an edit that carries anything shaped like an API key is refused. The [Workforce reference](../../reference/workforce.md#hiring-from-a-conversation) has the refusals.

### Values your app keeps on a conversation

A session field is a value of your app's own on each conversation, such as the customer account it is about. Declare one in the kit's `sessionFields` slot:

```ts title="fsdev.config.ts"
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFlowState } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";

const appRoot = path.dirname(fileURLToPath(import.meta.url));

export default createFlowState({
  kits: [workforce({ agent: { model: "openai/gpt-6-luna" } })],
  fill: {
    [workforce.slots.sessionFields]: { account: { schema: z.string().min(1) } },
  },
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
});
```

```ts title="src/lib/billing-chat.ts"
import type { WorkforceClient } from "@flow-state-dev/workforce/browser";

export async function openBillingChat(workforce: WorkforceClient, account: string) {
  const session = await workforce.startSession("support.billing", { fields: { account } });
  return session.id;
}
```

A field is written once, when the conversation opens, and a task the conversation files for a delegate carries it. A choice that changes mid-conversation belongs in the worker's settings or on the task. The browser reads every field, so never put a secret in one. Refusals are in the [Workforce reference](../../reference/workforce.md#session-fields).

### What a worker can find

`discover` is a tool a worker calls to list the workers, skills and resources around it, for one `domain` or all three. It returns only what the worker is allowed to read.

The kit does not switch `discover` on: add `createWorkforceMixin` to `agent.uses`. The [Workforce reference](../../reference/workforce.md#discovery) has its options.

## Slots it opens

Workforce opens slots for other kits, these among them, and fills none.

- **`workerFlows`** adds a kind of worker, which a file picks with `flow:`. The `harnesses` kit fills it with `coder`.
- **`uses`** adds a mixin to the agent flow.
- **`flows`** serves another kit's or the app's own flows beside this one's.
- **`sessionFields`** adds a value to every worker session, as above.
- **`instructionFills`** adds a line to a named slot in one worker's instructions. A worker declares its slots with `instructionSlots:`.

## Views it serves

A view answers one question from stored data and never writes.

- On `workforce-roster`: `roster`, the user's workers; `workerUsage`, tokens each used; `workerSessions` and `sessionTurns`; `workerMessages`; `inbox`, waiting asks and tasks; and `routines`, if configured.
- On `agent`: `listTasks_tasks`, the conversation's task list, and `delegates`, the workers it hands tasks to.

`roster` answers for a user before their first conversation. The [Workforce reference](../../reference/workforce.md#views-the-kit-serves) says what each view returns.

## Change it

Edit a `WORKER.md` and deploy: the worker changes for every user, except a setting a user's own copy overrides, such as its model. `agent.model` sets the model for workers that name none, and `agent.catalog` registers tool blocks any worker may name. The other config keys are in the [Workforce reference](../../reference/workforce.md#kit-options).

## Next

- [Workers](../../concepts/workers.md): what a worker is and who owns each part.
- [The workforce folder](./the-workforce-folder.md): where each file goes and who it reaches.
- [Kits and slots](../../concepts/kits-and-slots.md): how a kit fills the slots Workforce opens.
- [Workforce reference](../../reference/workforce.md): hire options, session fields, the roster entry and every refusal. File settings are in the [WORKER.md reference](../../reference/worker-md.md).
