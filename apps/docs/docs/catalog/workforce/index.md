---
title: Workforce
type: catalog
description: A team of named agents your app reads from a folder of Markdown files, with a copy for every user, one built-in agent to run them, and the views a screen needs.
---

import Figure from "@site/src/components/Figure";
import WhatThisInstalls from "./figures/what-this-installs.svg";
import AWorkersTurn from "./figures/a-workers-turn.svg";

# Workforce

Once an app has more than one agent, the same questions come up every time. Where does each one's brief live? Is the user talking to their own copy or everyone's? Which agents may hand work to which? What does a screen show about them? Workforce answers them.

It gives your app a team of named agents, called workers. A team is a [folder of Markdown files](./the-workforce-folder.md) in your repo: each worker gets a name, a job and the instructions for doing it. Every user gets their own copy of each worker, with their own conversations, and can hire, edit and fire workers of their own while the app runs. A flow is one self-contained part of your backend, registered with the server for clients to call. One built-in flow, `agent`, runs every worker whose file names no other. [Workers](../../concepts/workers.md) explains what a single worker is.

Workforce is a kit: a feature an app installs with one config line. The `harnesses` kit requires it, and each starter in this catalog is an app on top of it. What it unlocks, each on a page of its own:

- **One worker in front of a team.** A [coordinator](./coordinators.md) hands each message to the delegate that should answer.
- **Work handed down.** A worker [files tasks](./delegating-work.md) for its delegates and hears how each ended.
- **Workers that talk.** A worker [messages another](./messaging.md) on the same user's roster.
- **Work that starts on its own.** A [routine](./routines.md) files a task on a schedule, or wakes a worker on an event.
- **Shared projects.** In a [project](./projects.md), users see where each other's work stands, and conversations stay private.
- **Bug reports.** The [Error Reporter](./error-reporter.md) turns a failure that doesn't recover into one report.
- **Screens.** [Components](./screens.md) draw a roster and its task boards.
- **Coding agents.** Claude Code, Codex and Cursor run as workers through the [harnesses](../harnesses/index.md) kit.

<Figure svg={WhatThisInstalls} caption="What the workforce kit installs" description={"Three columns. On the left, your app's workforce folder: teams/support/workers/billing, with its WORKER.md highlighted as the part you write, then a blocks folder and org/workers. Arrows lead from the folder to two flows the kit serves: agent, which runs every worker whose file names no flow, and workforce-roster, which hires, forks, edits, fires and resets. Arrows lead from each flow to the views it answers: listTasks_tasks from agent, and roster, workerUsage, workstreamReport and routines from workforce-roster. A band below lists three slots the kit opens for other kits: workerFlows, uses and flows. Two notes say the folder is read once at start-up, and that another kit adds a kind of worker by filling workerFlows."} />

## What you get

- **A team from a folder.** Add `workforce/teams/support/workers/billing/WORKER.md` and `support.billing` exists, for every user. A description and a body are enough.
- **Workers users own**, hired, forked, edited and fired while the app runs, with no restart.
- **A roster and views for screens.**

## Install it

```bash title="Terminal"
pnpm add @flow-state-dev/workforce
```

```ts title="fsdev.config.ts"
import { createFlowState } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";

export default createFlowState({
  kits: [workforce({ agent: { model: "openai/gpt-6-luna" } })],
});
```

The model needs a key in the server's environment. A gateway key alone is enough: with `AI_GATEWAY_API_KEY` or `OPENROUTER_API_KEY` set, there is no gateway package to install. A bundled Next.js server build also passes a gateway instance under `gateways` ([Models reference](../../reference/models.md#providers-keys-and-gateways)).

The kit reads `workforce/` beside the app, once, when the app starts. Every file in it must be a `WORKER.md`, a `TEAM.md`, a `SKILL.md` or a code file the layout names. A stray file stops the app, and the error names it. The folder rules are in the [Workforce reference](../../reference/workforce.md).

## Use it

### The built-in agent

A worker file that names no flow runs on `agent`, on the model its `model:` line gives, or `agent.model` where it names none.

<Figure svg={AWorkersTurn} caption="What goes into one turn of a worker" description={"On the left, four boxes with arrows into one dashed box on the right. The boxes are the brief, the tools, memory and the conversation. Memory and the conversation are hatched because they outlive the request. The dashed box is one turn of support.billing, which is one model call of at most 50 steps by default. Two notes say memory is off until the app adds it, and that the model sees the last 50 turns of this conversation and none from another."} />

**Tools.** A worker has no tools of its own unless its file grants them, and a `tools:` line is the whole of what the file grants. The framework's control tools stay whatever the line says: `sendMessage` on every turn, the standing-rule tools on a turn the user started, and the task tools while a delegate takes tasks. A worker's own tool is a block in its `blocks/` folder, named in `tools:`.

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

export default handler({
  name: "look-up-order",
  inputSchema: z.object({ orderId: z.string() }),
  outputSchema: z.object({ status: z.string() }),
  execute: async ({ orderId }) => ({ status: `Order ${orderId} shipped` }),
});
```

Run `fsdev gen`. It writes `workforce/workforce.gen.ts`, which lists every block in the folder. Pass that module to the kit as `generated`:

```ts title="fsdev.config.ts"
import { createFlowState } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";
import * as generated from "./workforce/workforce.gen";

export default createFlowState({
  kits: [workforce({ generated, agent: { model: "openai/gpt-6-luna" } })],
});
```

A `tools:` entry that names a block nothing registers stops the app at start-up, and the error names the entry.

**Skills.** A skill is a folder holding a `SKILL.md`, under `org/skills/`, a team's `skills/`, or a worker's own. A message that starts `/<skill>` activates it for that turn, and a worker that holds one is offered a tool to load it. The [Workforce reference](../../reference/workforce.md#skills) has the settings.

**Memory.** A worker sees its conversation's last 50 turns and nothing said in another. Long-term memory is off until you put the memory capability in `agent.uses` and its write side in `agent.afterAnswer`:

```ts title="fsdev.config.ts"
import { createFlowState } from "@flow-state-dev/engine";
import { system } from "@flow-state-dev/memory";
import { workforce } from "@flow-state-dev/workforce/kit";

const mem = system({ model: "openai/gpt-6-luna", working: { capacity: 7 }, episodic: true, semantic: true });

export default createFlowState({
  kits: [
    workforce({
      agent: {
        model: "openai/gpt-6-luna",
        uses: [mem.capability.with({ recall: false, connect: false, semantic: true, episodic: true })],
        afterAnswer: mem.captureFromItems,
      },
    }),
  ],
});
```

Without `afterAnswer`, long-term memory stays empty.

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

`hired` is `{ id: "scribe", flow: "agent" }`, and `scribe` is on the roster at once, on any process of the app. Nothing appears in `workforce/`. `watchRoster` hands over the roster, and again each time a hire, fork, edit or fire changes it.

- **Fork.** `fork(from, id)` copies a worker, standard or the user's own, into a new worker of the user's own, which does not change when the files do.
- **Edit.** `edit({ id, ... })` replaces each field given on a worker of the user's own.
- **Fire.** `fire(id)` removes the worker. Past conversations stay readable, but a new message in one is refused with `Worker "scribe" was fired. This session stays readable; a new turn can't run as it.`

You can't hire, fork into, or fire under a standard worker's id, or hire under an id already on the roster. The call rejects, naming the id ([messages](../../reference/workforce.md#roster-writes)).

Editing a standard worker makes the user's own copy under the same id, and other users keep the file's version. The copy takes its core instructions, `capabilities:` and `tools:` from the file on every turn, and an edit can't change them. A user adds `additionalInstructions`, which the worker reads after its own each turn, under `## Additional instructions`:

```ts title="src/lib/tune-billing.ts"
import type { WorkforceClient } from "@flow-state-dev/workforce/browser";

export async function tuneBilling(workforce: WorkforceClient) {
  await workforce.edit({ id: "support.billing", additionalInstructions: "Quote amounts in euros." });
  return workforce.instructions("support.billing");
}
```

`instructions(id)` answers `{ instructions, additionalInstructions, fixed }`, and `fixed` is `true` for a standard worker. To change what one may call, fork it: a forked or hired worker keeps instructions the user can replace. `reset(id)` deletes the copy.

| Stored part | Whose | Who sees it |
| --- | --- | --- |
| A standard worker | The app | Every user, the same for all who have not edited it |
| A user's own worker | One user | That user |
| An edited standard worker | One user | That user; everyone else gets the file |
| A worker's skills | One worker, for one user | That user |
| Long-term memory | The user | That user's workers on `agent` |

A user in two organizations has a separate roster in each.

### Hiring from a conversation

A worker can do the hiring. The `hireWorkers` capability gives it two tools, `hire` and `fire`, which write the roster of the user it is talking to:

```md title="workforce/teams/support/workers/lead/WORKER.md"
---
description: Runs the support desk and staffs it.
capabilities:
  hireWorkers: [tools]
---

When the user asks for a new kind of help, hire a worker for it. Fire one only when they ask.
```

Naming `hire` or `fire` in a `tools:` line grants them too. Both run only on a turn the user's own message started, and the user approves each one before anything is written. A server without [durable execution](../../reference/durable-execution.md) can't ask, so it refuses both.

The kit's `hire.models` lists the models a hire or an edit may name in `settings.model`, from the client or a conversation. A value shaped like an API key is refused on both. The [Workforce reference](../../reference/workforce.md#hiring-from-a-conversation) has the refusals.

### Values your app keeps on a conversation

A session field is a value of your app's own on each conversation, such as the customer account it is about. Declare one in the kit's `sessionFields` slot:

```ts title="fsdev.config.ts"
import { createFlowState } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";

export default createFlowState({
  kits: [workforce({ agent: { model: "openai/gpt-6-luna" } })],
  fill: {
    [workforce.slots.sessionFields]: {
      account: { schema: z.string().min(1), written: "open" },
    },
  },
});
```

```ts title="src/lib/billing-chat.ts"
import type { WorkforceClient } from "@flow-state-dev/workforce/browser";

export async function openBillingChat(workforce: WorkforceClient, account: string) {
  const session = await workforce.startSession("support.billing", { fields: { account } });
  return session.id;
}

export function askCodex(workforce: WorkforceClient, sessionId: string, text: string) {
  return workforce.send(sessionId, text, { fields: { codeWith: { harness: "codex", model: "gpt-6-luna" } } });
}
```

`openBillingChat` opens a conversation with `account` set. `written` says when a value is written:

- **`"open"`**: once, when the conversation opens. Every hand-over carries it down.
- **`"turn"`**: the user chooses again each turn, through `send`'s `fields` or `setSessionFields`. A hand-over never carries it.
- **`"server"`**: only your app's code writes it, with `ctx.session.patchState`. Tasks filed below carry it.

`askCodex` sends a turn field the harness kit declares, `codeWith`: the coding agent this conversation's coding work runs on. The browser reads every field, so never put a secret in one. Refusals are in the [Workforce reference](../../reference/workforce.md#session-fields).

### What a worker can find

A list of nearby workers and skills in a worker's instructions is paid for on every step. `discover` is a tool that returns the list only when the worker asks, for one `domain` (`workers`, `skills` or `resources`) or all three. What a model may not read is absent from the answer.

The kit does not switch `discover` on: add `createWorkforceCapability` to `agent.uses`. The [Workforce reference](../../reference/workforce.md#discovery) has its options.

## Slots it opens

Workforce opens four slots for other kits and the app to fill. It fills none.

- **`workerFlows`** adds a kind of worker, which a file picks with `flow:`. The `harnesses` kit fills it with `coder`.
- **`uses`** adds a capability to the agent flow.
- **`flows`** serves another kit's or the app's own flows beside this one's.
- **`sessionFields`** adds a value to every worker session, as above.

## Views it serves

A view answers one question from stored data and never writes.

- On `workforce-roster`: `roster`, the user's workers; `workerUsage`, tokens each used; `workerSessions` and `sessionTurns`; `workerMessages`; `inbox`, what waits on the user; `workstreamReport`; and `routines`.
- On `agent`: `listTasks_tasks`, the conversation's task list, and `delegates`, the workers it hands tasks to.

`roster` answers for a user before their first conversation. The [Workforce reference](../../reference/workforce.md#views-the-kit-serves) says what each view returns.

## Change it

Edit a `WORKER.md` and deploy: the worker changes for every user, except a setting a user's own copy overrides, such as its model. `agent.model` sets the model for workers that name none, `agent.catalog` registers tool blocks any worker may name, and `directory` moves the folder. The other config keys are in the [Workforce reference](../../reference/workforce.md#kit-options).

## Next

- [Workers](../../concepts/workers.md): what a worker is and who owns each part.
- [The workforce folder](./the-workforce-folder.md): where each file goes and who it reaches.
- [Kits and slots](../../concepts/kits-and-slots.md): how a kit fills the slots Workforce opens.
- [Workforce reference](../../reference/workforce.md): hire options, session fields, the roster entry and every refusal. File settings are in the [WORKER.md reference](../../reference/worker-md.md).
