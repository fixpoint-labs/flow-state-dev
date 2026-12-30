---
title: Workers
type: concept
description: A worker is a named agent you brief in a Markdown file, then talk to or hand tasks.
---

import Figure from "@site/src/components/Figure";
import Worker from "./figures/worker.svg";

# Workers

A worker is an agent with a name and a job. You brief it in a Markdown file, the way you would brief a new colleague: what it's for, what it can use, who it can ask for help.

You can talk to a worker, or hand it a task and come back later. Everyone who uses the app gets their own copy of each worker, and what a copy learns about its user stays with that user.

## If you know agents

In most frameworks an agent is one thing: a model, a prompt, some tools, and a loop the framework runs for you. A worker can be exactly that, and the ones that come with Workforce are. Think of them as agents and you won't go wrong.

The difference is underneath. A worker runs on a flow, and you decide what the flow is. It can be one model call. It can be several, with a plan, a draft and a review. It can be mostly plain code that asks a model one question at the end. From the outside it is the same worker either way: it has a name, you can talk to it, and you can hand it work and expect the work back.

So "worker" names the job, and the flow decides how the job gets done. [What runs a worker](#what-runs-a-worker) shows how to change it.

## The file

```md title="workforce/teams/engineering/workers/lead/WORKER.md"
---
name: Engineering Lead
description: Breaks a request into tasks and reports what came back.
model: openai/gpt-6-luna
delegates: [engineering.coder, engineering.reviewer]
---

You are the engineering lead. You do not write code yourself. You break the
request into tasks, hand them to the coder and the reviewer, and report what
came back.
```

That file gives you a worker with the id `engineering.lead`. The team and worker folders give it the id, and `name` is what people see. The settings between the `---` lines say what it is and what it can reach, and `description` is the only one a file must have. `delegates` names other workers by id. Everything below the second `---` is its instructions.

Someone who doesn't write TypeScript can add a worker, or change what one has been told, by editing a document.

<Figure svg={Worker} caption="One file, a worker on each user's roster" description={"On the left, a WORKER.md file in your repo, at workforce/teams/engineering/workers/lead. In the middle, two rosters, Alice's and Bob's, each holding its own engineering.lead made from that one file; Alice's is highlighted as one user's own worker. On the right, Alice's sessions, where her worker works: a conversation, where she talks and it answers, and a task, which it runs and reports back on. Each is a session of its own. The rosters and the sessions are hatched: they outlive the request."} />

## Install the roster

Workers come with the Workforce kit. Point it at the folder:

```ts title="fsdev.config.ts"
import { createFlowState } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce";

export default createFlowState({
  // The app's own folder, which holds workforce/, trusted in its own code.
  folders: { scopes: [{ path: ".", scope: "folder" }], trusted: (root) => root === "." },
  kits: [workforce()],
});
```

The folder is read when the app starts. A file the kit can't use stops the app from starting, and the error names the file.

## Talk to one

A session is one conversation or one task, with its own history. To start a conversation, ask for the session with that worker:

```ts title="src/lib/ask-lead.ts"
import { createClient } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";

export async function askLead(userId: string, message: string) {
  const fsd = createClient({ userId, baseUrl: "" }); // "" is this page's own origin
  const workforce = createWorkforceClient(fsd);

  const session = await workforce.ensureWorkerSession({ worker: "engineering.lead" });

  return fsd.flow(session.flowKind).send("respond", { message }, { sessionId: session.id });
}
```

`ensureWorkerSession` returns this user's conversation with that worker and creates it the first time. The worker sees the recent turns of that conversation, and those turns stay in it.

## Hand one a task

A worker with `delegates` can hand work to the workers it names. The lead above doesn't write code. It files a task for `engineering.coder`. The coder works on it in a session of its own, with the task's goal as its message, and its answer is recorded as the task's result. When the task ends, the lead is told and carries on.

The tasks sit on a [board](./tasks-and-boards.md) that belongs to the conversation, so your page can show what is waiting, running and done.

A worker can only hand work to its own delegates. A task filed for anyone else is refused, and the refusal names the worker.

When you want one front door for a whole team, make it a [coordinator](../catalog/workforce/coordinators.md): a worker whose job is to pick the right delegate for each message.

## Whose worker it is

The files in your repo define the **standard** workers. Every user gets each of them, and each user's set of workers is their **roster**. Take two users, Alice and Bob. Alice's lead answers to Alice. Bob can't open her conversations or read what her lead remembers about her.

A user can edit a standard worker from inside the app. The edit makes that user's own copy under the same id, and the file in your repo never changes; a reset deletes the copy and brings the standard back. A user who wants a second worker beside it **forks** it, and gets a new worker of their own that starts from the same settings. A user can also hire a worker from scratch while the app runs. Those workers belong to that user alone. No file changes and nothing restarts.

## What runs a worker

Every worker runs on a flow, the piece of backend that handles each message. Leave `flow:` out of the file and it runs on the built-in agent: a model, the worker's instructions, its tools, and the conversation so far.

When a worker needs to be more than a model with a brief, write a flow and name it:

```md title="workforce/teams/support/workers/triage/WORKER.md"
---
description: Sends an incoming request to an answer or to someone on the team.
flow: request-triage
---

Answer directly when the request is about a feature that already shipped.
```

The flow itself lives at `src/flows/request-triage/flow.ts`, and it can give the worker fixed steps, branching, or a review before anything is sent. The file remains a document anyone can edit.

## What a worker won't do

- Act for anyone but its owner.
- Carry a message between two users. Workers message other workers on the same roster.

## Next

- [Run a starter](../start/run-a-starter.md) gives you a team of workers to talk to in about ten minutes.
- [Workforce](../catalog/workforce/overview.md) covers what the kit installs and every way to extend it.
- [Tasks and boards](./tasks-and-boards.md) is the list a worker's tasks live on.
- [WORKER.md reference](../reference/worker-md.md) lists every setting.
