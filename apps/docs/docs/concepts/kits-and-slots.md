---
title: Kits and slots
type: concept
description: A kit is a feature an app installs with one entry in its config. A slot is an opening a kit leaves for other kits, or your app, to fill.
---

import Figure from "@site/src/components/Figure";
import TheChain from "./figures/the-chain.svg";
import WhatAKitBrings from "./figures/what-a-kit-brings.svg";
import YourAppFillsASlot from "./figures/your-app-fills-a-slot.svg";

# Kits and slots

A kit is a feature packaged so your app installs it with one entry in its config. It brings the code that does the work, the config that code takes, and the files in your repo that it reads. A slot is an opening a kit leaves so other kits, or your app, can add to it.

:::caution Experimental
Kits are experimental. `defineKit`, slots and the kit options can change between releases.
:::

## If you know plugins

You list a kit in your config and it adds a feature. A kit declares typed openings, and another kit fills one by naming it. The kit that owns the opening has never heard of the kit that fills it. Flow State also has [plugins](../build/plugins.md): folders of files, installed beside your app, that fill kits' openings.

<Figure svg={TheChain} caption="Two kits and your app, each filling the last one's slot" description={"Three boxes side by side. On the left, the workforce kit, which opens a slot named workerFlows. In the middle, the harnesses kit, which holds a coder entry and a slot of its own named harnesses; that slot is highlighted because the kit both fills a slot and opens one. On the right, your app, which holds one entry, claudeCodeHarness(). An arrow runs from the coder entry to workerFlows, and another from the claudeCodeHarness() entry to the harnesses slot; each means fills a slot. Notes say workforce has never heard of harnesses or your app, harnesses adds a coder flow to workforce and opens a slot of its own, and your app fills the slot harnesses opened."} />

## Two kits in a config file

The example is a help desk that adds a team of workers and a coding agent.

```ts title="fsdev.config.ts"
import path from "node:path";
import { fileURLToPath } from "node:url";
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { createFlowState } from "@flow-state-dev/engine";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import helpDeskFlow from "./src/flows/help-desk/flow";

const appRoot = path.dirname(fileURLToPath(import.meta.url));

const workspace = localWorkspaceHost({
  root: ".flow-state/data/support/runs",
  remotes: { allow: [] },
  localRepositories: [appRoot],
  source: () => ({ kind: "repo", repo: appRoot }),
});

export default createFlowState({
  kits: [
    harnesses({ workspace }),
    workforce({ agent: { model: "openai/gpt-6-luna" } }),
  ],
  flows: [helpDeskFlow],
  fill: { [harnesses.slots.harnesses]: [claudeCodeHarness()] },
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
});
```

`workforce` brings a team of workers. `harnesses` adds a `coder` flow to it and leaves an opening of its own for coding agents, which the app fills with Claude Code on the `fill` line. `workspace` turns coding on: it is where each coding run gets its own checkout of this repo. `folders` names your app's folder, so `workforce` can read `workforce/` in it. A flow is a self-contained system inside your app that clients can call, and the kits' flows are served beside `help-desk`.

You don't have to list kits in the order they need each other. Each step installs the first listed kit whose required kits are already installed, so this app installs `workforce`, then `harnesses`, though `harnesses` is listed first. A missing kit does matter: delete `workforce(...)` and keep `harnesses({ workspace })`, and the app refuses to start, naming the kit `harnesses` needs. [Kits reference](../reference/kits.md#install-order) has the rule.

## What a kit brings

<Figure svg={WhatAKitBrings} caption="One entry in kits, and what comes with it" description={"A large box for your app, fsdev.config.ts. Inside it, a small box for your own flow, help-desk, and a larger box for the workforce kit, highlighted as the one entry in kits. The kit box holds three parts side by side: its flows, served beside your own; a folder it reads, workforce/, with one WORKER.md per worker; and its views, which includes roster. An arrow labelled reads runs from the views box down to a hatched box, hired workers, which is stored data that outlives the request."} />

Beside flows, a kit can bring:

- **Config.** The options your app passes when it calls the kit, checked at that call. The [Kits reference](../reference/kits.md) lists the checks.
- **Files.** `workforce` reads `workforce/`, one `WORKER.md` file per worker, when the app starts. It reads that folder in every place you name in `folders`, so a plugin or your own user folder can add workers. A file there that nothing reads, such as a stray `notes.txt`, is listed in a report at start and the app runs. The [per-path rules](../reference/workforce-folder.md#paths-the-kit-reads) say which files count.
- **Views.** A kit's flows bring their views, resources and mixins with them. [Views](./views.md) shows what a screen reads.

## A slot

The kit that owns a slot declares it and says what an entry looks like. `workforce` declares `workerFlows`. Every entry is checked against that declaration, and the owner receives what was filled in. A slot can also name the files that fill it, which is how `workforce` collects `WORKER.md` files: see [Slots filled from files](../reference/kits.md#slots-filled-from-files).

A contribution goes in by the slot's key, which you read off the kit instead of typing it: `workforce.slots.workerFlows`. A kit can fill a slot only if it requires the owner, directly or through another kit, and the [requires rule](../reference/kits.md#who-may-fill-a-slot) is in the reference.

## A kit that fills one can open another

Here is `harnesses`, cut down to its shape.

```ts title="harnesses/kit.ts"
import { defineKit, slot } from "@flow-state-dev/core";
import type { WorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";
import { coderFlow } from "./coder-flow";
import { harnessSchema } from "./harness";

export const harnesses = defineKit({
  name: "harnesses",
  requires: [workforce],
  config: z.object({
    workspace: z.custom<WorkspaceHost>((value) => typeof value === "object" && value !== null).optional(),
  }),
  slots: { harnesses: slot.keyed(harnessSchema) },
  contributes: ({ config: { workspace }, slots }) =>
    workspace === undefined
      ? {}
      : { [workforce.slots.workerFlows]: { coder: coderFlow(workspace, slots.harnesses) } },
  install: () => ({ flows: [] }),
});
```

`config` is the schema the factory checks its argument against, so a value of the wrong type throws at the call. With no `workspace`, coding is off and this kit adds no `coder` flow. `requires` makes `harnesses` install after `workforce` and lets it fill `workforce`'s slots. `contributes` puts `coderFlow`'s result in `workerFlows` under the key `coder`, and `workforce` serves it as one of its own.

`slots` opens `harnesses`' own slot, and `slot.keyed` makes it keyed: each harness carries an `id`, and the `id` becomes its key. Claude Code's is `claude-code`, and a worker picks a harness by that key. Two entries with the same key stop the app, naming both. `coderFlow` receives every harness in the slot, by key. ([List slots](../reference/kits.md#keyed-and-list-slots) append every entry instead.)

`install` returns the flows the kit serves itself. This one returns none: what it brings goes into `workforce`'s slots. The real kit fills two more of them: `uses`, with a readiness check, and `flows`, with a `harnesses` flow of its own. [Harness runs](../reference/harness-runs.md#what-the-kit-adds) lists them.

## Running your own block at a point

Some slots take blocks. `workforce` opens one called `hooks`, where each slot key is a [hook](./hooks.md), a named point that blocks fill: `requestStarted`, `requestFinished` and `taskSettled`. The last one runs when a conversation hears how a task it filed ended. Your help desk can tell someone:

```ts title="src/flows/help-desk/blocks/notify-on-ending.ts"
import { handler } from "@flow-state-dev/core";
import { z } from "zod";

export const notifyOnEnding = handler({
  name: "notify-on-ending",
  inputSchema: z.object({ notice: z.object({ taskId: z.string(), ending: z.string() }) }),
  outputSchema: z.object({}),
  execute: ({ notice }) => {
    console.log(`task ${notice.taskId}: ${notice.ending}`);
    return {};
  },
});
```

Add `[workforce.slots.hooks.taskSettled]: [notifyOnEnding]` to `fill`, and it runs on every worker flow. Another kit can put a block there too, and each runs after Workforce's own. A fill that none of the kit's flows would run stops the app at start. The [hooks slot rules](../reference/kits.md#hooks-slots) cover failures and narrowing a fill to one block.

## Work once the app is serving

`install` can return a second thing beside `flows`: `onStarted(host)`, a function the app runs once per process when it begins serving. Serving means its HTTP router is built, or a job-queue worker starts processing. A process that serves nothing, such as a one-off `fsdev run`, never runs it.

`workforce` uses it to check its schedule indexes, the lists that say which of each user's routines are due. A routine is something a worker does on its own, on a clock or an event. An entry lost or reset while the app was down is put back. Start-up does not wait for `onStarted`. The [Kits reference](../reference/kits.md#definekit-fields) has what `host` offers.

## Filling a slot from your app

The first example already did it: `fill` names a slot by its key and gives it entries, the way a kit's `contributes` does. Say you want Codex beside Claude Code. Add it to the same list.

```ts title="fsdev.config.ts"
import { claudeCodeHarness } from "@flow-state-dev/claude-code";
import { codexHarness } from "@flow-state-dev/codex";
import { createFlowState } from "@flow-state-dev/engine";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { workforce } from "@flow-state-dev/workforce/kit";
import helpDeskFlow from "./src/flows/help-desk/flow";
// appRoot and workspace as in the first example

export default createFlowState({
  kits: [
    harnesses({ workspace }),
    workforce({ agent: { model: "openai/gpt-6-luna" } }),
  ],
  flows: [helpDeskFlow],
  fill: { [harnesses.slots.harnesses]: [claudeCodeHarness(), codexHarness()] },
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
});
```

`claudeCodeHarness()` carries the `id` `claude-code` and `codexHarness()` carries `codex`, so the slot holds both. With two filled, each coding worker's file names the one it runs in `harness:`.

<Figure svg={YourAppFillsASlot} caption="The app fills a slot the way a kit does" description={"On the left, two boxes. The top one is your app's fill in fsdev.config.ts, holding a claudeCodeHarness() entry. The bottom one is the entry you add, codexHarness(), highlighted as the new entry. On the right, one box for the slot harnesses.slots.harnesses, opened by harnesses, holding a Claude Code row and a Codex row, with a note that every entry is checked against the slot's type. Two arrows, each meaning fills a slot, run from the two entries into the two rows. A line below says the app names the slot by its key, the way a kit does."} />

To drop what a kit contributes, call `without` on it: `harnesses({ workspace }).without(workforce.slots.workerFlows, "coder")` installs the kit without its `coder` flow. The reference covers [the rest of `fill` and `without`](../reference/kits.md#fill-and-without).

## What it gets you

- **One entry adds a feature.** Listing `workforce` serves its flows beside `help-desk`, with no wiring.
- **Features stack without edits.** `harnesses` adds a flow to `workforce`, and your app adds Codex to `harnesses`. Neither kit changes.
- **Mistakes stop at start-up.** A bad fill throws when `createFlowState` runs, naming the kit and the slot, and the reference lists [each error](../reference/kits.md).

## How it fits with the others

A [mixin](./mixins.md) is a bundle of resources, state and helpers that a block pulls in with `uses`. If you're packaging something for other apps, ask what it is. Is it a piece several blocks share? Make it a mixin. Does it serve its own flows, take config, read files or leave openings? Make it a kit. One flow on its own is a flow, listed in `flows`.

## Next

- [Views](./views.md): what a kit's screens read, and how they refresh.
- [Kits reference](../reference/kits.md): every `defineKit` option, the slot types and each start-up error.
