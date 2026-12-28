---
title: Projects
type: catalog
description: A project is a body of work with an owner, shared with an organization or kept private, with a brief, a repository and files that your workers' coding runs use.
---

import Figure from "@site/src/components/Figure";
import ASharedProject from "./figures/a-shared-project.svg";

# Projects

A project is a body of work that several users can work on together without sharing a conversation. It has a title, a brief, an owner and members, and it can name a git repository. Projects live in their own package, `@flow-state-dev/projects`, and work with Workforce, where a **worker** is a named agent defined in a Markdown file.

Users on a team need to agree on what a piece of work is and where its code lives. They do not need to read each other's conversations with their workers. A shared project is read by the whole **organization**, the group of users your app serves together. Every conversation with a worker stays with the user it belongs to.

<Figure svg={ASharedProject} caption="One shared project, used from each user's own conversations" description={"At the top, a hatched box, the shared project apollo, holding two entries: its brief and repository, read by everyone in the organization, and its members, alice and bob, who may change it. Below it, two columns. On the left, Alice's conversation, hatched, holding engineering.lead, which is highlighted as her own conversation working in apollo; below that, a task filed from it, hatched, where engineering.coder works in apollo. On the right, the same for Bob. An arrow numbered 01 runs up from each conversation to the project it works in. An arrow numbered 02 runs down from each conversation to the task it filed, which works in the same project. Two red lines run from Bob's side toward Alice's boxes and end in a bar: Bob cannot read them. Hatched boxes are stored records."} />

## What you get

- **A shared record of the work.** Bob reads `apollo`'s brief and repository without asking Alice.
- **Private conversations.** Alice's conversations and the tasks they file are closed to Bob.
- **A place for coding runs.** A run on `apollo` works on its repository, or on the files the project keeps.
- **Private projects.** A project can be one user's alone.

## Install it

```bash title="terminal"
npm install @flow-state-dev/projects @flow-state-dev/workforce
```

`defineProjectBlocks` builds the project actions and the blocks behind them:

```ts title="src/lib/project-blocks.ts"
import { defineProjectBlocks } from "@flow-state-dev/projects";

export const projectBlocks = defineProjectBlocks();
```

Your app serves them on a flow of its own:

```ts title="src/flows/projects/flow.ts"
import { defineFlow } from "@flow-state-dev/core";
import { PROJECTS_FLOW } from "@flow-state-dev/projects";
import { projectBlocks } from "../../lib/project-blocks";

export const projectsFlow = defineFlow({
  kind: PROJECTS_FLOW,
  actions: projectBlocks.actions,
  views: projectBlocks.views,
})();
```

The [workforce kit](./index.md) takes the flow in its `flows` slot. Its `catalog`, the tools a worker's file can choose from, is where the project tools go:

```ts title="fsdev.config.ts"
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFlowState } from "@flow-state-dev/engine";
import { projectTools } from "@flow-state-dev/projects";
import { setWorkProjectTool } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { projectsFlow } from "./src/flows/projects/flow";
import { projectBlocks } from "./src/lib/project-blocks";

const appRoot = path.dirname(fileURLToPath(import.meta.url));

export default createFlowState({
  kits: [
    workforce({
      agent: {
        model: "openai/gpt-6-luna",
        catalog: { ...projectTools(projectBlocks), setWorkProject: setWorkProjectTool },
      },
    }),
  ],
  fill: {
    [workforce.slots.flows]: { projects: () => [projectsFlow] },
  },
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
});
```

`projectTools` gives `listProjects`, `createProject`, `setRepository` and `setBrief`. `setWorkProject` sets the project a conversation works in. A worker gets the ones its file names:

```md title="workforce/teams/engineering/workers/lead/WORKER.md"
---
description: Plans engineering work and keeps track of the projects it belongs to.
tools: [listProjects, createProject, setRepository, setBrief, setWorkProject]
---

When the user asks about their projects, call `listProjects` and answer from
what it returns.
```

`setRepository`, and `createProject` with a repository, stop for the user's approval before they write.

## Use it

### Private and shared

Alice creates `apollo` with a client call. Whoever sends it owns the project, and the input has no owner field:

```ts title="src/lib/create-apollo.ts"
import { createClient } from "@flow-state-dev/client";

export async function createApollo(userId: string) {
  const projects = createClient({ userId, baseUrl: "" }).flow("projects");
  const session = await projects.createSession();
  await projects.send(
    "createProject",
    { id: "apollo", title: "Apollo", brief: "Ship the new checkout.", visibility: "shared", members: ["bob"] },
    { sessionId: session.id },
  );
  return session.id;
}
```

A **shared** project lives in the organization. Everyone in it can read the project. Only its members work in it and change it: the owner, plus the users named in `members`. A **private** project lives with its creator, and nobody else can list it or read it. Leave `visibility` out and the project is shared. Visibility and members are fixed when the project is created. The [workforce reference](../../reference/workforce.md) lists the `createProject` fields and defaults.

Every later call addresses the project by its visibility and its id, `{ visibility: "shared", id: "apollo" }`, so a private `apollo` and a shared `apollo` are two projects.

### Work in a project from a conversation

A conversation with a worker can be set to work in one project. A worker does that with `setWorkProject`, and your screen does it through the workforce client:

```ts title="src/lib/work-on-apollo.ts"
import { createClient } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";

export async function workOnApollo(userId: string) {
  const workforce = createWorkforceClient(createClient({ userId, baseUrl: "" }));
  await workforce.setWorkProject("engineering.lead", { visibility: "shared", id: "apollo" });
}
```

The user must be a member, or own it if it is private. Setting another project later replaces it, and tasks already filed keep theirs. A task's own session can't be changed: it works in the project the task was filed in.

### Work that needs a project

Some work has to happen somewhere. A coding task needs files, and a project supplies them: its repository, or the files it keeps. A worker flow says so on its task entry:

```ts title="src/flows/builder/work.ts"
import { taskInputSchema, workerTaskEntry } from "@flow-state-dev/workforce";
import { z } from "zod";
import { buildTurn } from "./blocks/build-turn";

export const builderWork = workerTaskEntry({
  name: "builder",
  turn: buildTurn,
  inputSchema: taskInputSchema(z.record(z.string(), z.unknown()), { project: "required" }),
});
```

`buildTurn` is the block that does one task, in its own file. The flow uses `builderWork` as its `onTaskReceived` entry. A task filed for it with no project to work in is refused `no_project` and nothing is filed. The harness kit's `project: true` declares the same for its `coder` flow.

A task works in the project of the conversation that filed it. From a conversation with no project, it works in the one its `input.project` names, as `{ visibility: "shared", id: "apollo" }`. A task that names a different project from its conversation's is refused when it runs.

### Run tools

The tools that run a project's work come from `@flow-state-dev/projects`. Each takes a lookup that says which project a run is in, and Workforce supplies one, `runProjectLookup`. `projectWorkspace` gives a coding run its project's files. It can also point a shared project at a checkout on the server's machine:

```ts title="src/lib/workspace.ts"
import { projectWorkspace } from "@flow-state-dev/projects";
import { runProjectLookup } from "@flow-state-dev/workforce";
import { localWorkspaceHost } from "@flow-state-dev/workspace";

const checkout = "/work/acme-shop";

export const workspace = localWorkspaceHost({
  root: "./runs",
  remotes: { allow: ["github.com"] },
  localRepositories: [checkout],
  source: projectWorkspace(runProjectLookup, {
    checkouts: [
      {
        remote: "https://github.com/acme/shop.git",
        checkout,
        projects: [{ orgId: "acme", id: "apollo" }],
        live: { userId: "alice" },
      },
    ],
  }),
});
```

Pass it as `harnesses({ workspace, project: true })`. Alice's runs on `apollo` edit `/work/acme-shop` directly. Every other user's runs get a worktree of it. Leave `live` out and every run gets a worktree.

With `project: true`, a run that changed files also has to pass the project's check commands, if it names any, before it counts as done. `projectMcpTools` gives a run the MCP (Model Context Protocol) servers the project names, and `projectSourceMixin` lets a worker read the project's code without a coding run. The [projects API reference](/docs/reference/api/projects/) has their options.

## Slots it opens

Projects open no slot of their own.

## Slots it fills and views it serves

Projects fill the workforce kit's `flows` slot, with the flow above. Projects serve one view, `checkRepository`, which reports whether a project's repository is usable for coding runs. It is present when you pass a `checkRepository` option to `defineProjectBlocks`. [Harnesses](../harnesses/index.md) covers repositories.

## Change it

`setBrief` changes a project's brief, and `null` clears it:

```ts title="src/lib/set-brief.ts"
import { createClient } from "@flow-state-dev/client";

export async function setBrief(userId: string, sessionId: string) {
  const projects = createClient({ userId, baseUrl: "" }).flow("projects");
  return projects.send(
    "setBrief",
    { project: { visibility: "shared", id: "apollo" }, brief: "Ship the new checkout before the holiday freeze." },
    { sessionId },
  );
}
```

`setRepository`, `setMcpServers` and `setChecks` change the rest, each naming its `project` the same way. Only members may call them.

## Next

- [Delegating work](./delegating-work.md), how a worker files a task and what a task carries.
- [Harnesses](../harnesses/index.md), for a project's repository and the coding runs that use it.
- [Shift Manager](../starters/shift-manager.md), where each project has a page.
- [The workforce reference](../../reference/workforce.md), for the project's fields, its collections and every refusal.
