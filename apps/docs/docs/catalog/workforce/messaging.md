---
title: Messaging between workers
type: catalog
description: "A worker tells another worker some news, files it a task when there is work to do, or asks it a question and waits for the answer."
---

import Figure from "@site/src/components/Figure";
import TwoWays from "./figures/messaging-two-ways.svg";

# Messaging between workers

A worker is a named agent the user talks to, and the roster is the set of workers that user has. Workers on one roster have three ways to reach each other. `tell` passes on news and wants no reply. A task hands over work and brings back a result. `askSession` asks a question and waits for the answer.

The question to ask is what the sender needs back. Nothing: tell. Something done, such as a fact looked up or copy drafted: file a task. An answer this turn cannot go on without: ask.

<Figure svg={TwoWays} caption="Tell, hand over work, or ask and wait" description={"Three rows, each starting from chief-of-staff and reaching researcher. In the first, tell, a dashed sending turn passes a hatched message to a dashed turn by researcher, and no reply is owed. In the second, createTask, a dashed filing turn passes a hatched task, with the work on it highlighted, to a dashed task session run by researcher; a hatched result line then wakes a later dashed turn by chief-of-staff. In the third, askSession, one long dashed asking turn sends a hatched message down to a dashed turn by researcher, and the hatched answer comes back up into the same turn. A note says that with no answer by the deadline, the same turn gets no_answer and goes on."} />

## What you get

Every worker on the built-in `agent` flow, and every [coordinator](./coordinators.md), has a tool called `tell`. A worker does not list it in `tools:`, and its file cannot drop it, though a session can turn it off with `disabledTools`. `askSession` sits beside it when the host can pause a turn and resume it: a process that serves the routes, such as `fsdev dev`, `fsdev serve` or a self-hosted server, on a store that persists.

Both tools reach only workers on the same user's roster, so Alice's worker cannot message Bob's. A send to any other id, one of Bob's workers included, is refused with `no_worker: no worker "<id>" on your roster.`, the same text as for an id that does not exist, so the sender learns nothing about other rosters.

## Install it

There is nothing separate to install. Messaging is part of the workforce kit, which reads your workers from the folders `createFlowState` names. [Workforce](./index.md) covers the install.

## Use it

### Tell

The model calls `tell` with `to` and `text`:

```json title="tell"
{ "to": "teammates.researcher", "text": "The launch date moved to May 14." }
```

The tool answers `{ "sent": "msg_…" }`: the message is logged and on its way. The sender's turn goes on, and the recipient takes a turn on it.

The message goes on a **message board** the two workers share. Each reads what both have said there, and neither worker's conversation with the user fills up with the back and forth. When the recipient's turn ends, its final text goes on the board and wakes no one. If it has something that needs the sender's attention, it calls `tell` back, with `inReplyTo` set to the message's id.

### File a task for work

Anything a teammate can do is a task: find a fact, look something up, draft or tighten copy. The sender calls `createTask`, goes on, and is woken when the task ends. [Delegating work](./delegating-work.md) covers it. A `tell` never carries work, and `tell` refuses the options that would make the sender wait on one.

A worker that needs something only the user can answer uses `askUser`, not another worker.

### Ask and wait

When the turn cannot go on without the answer, the sender calls `askSession`:

```json title="askSession"
{ "to": "teammates.researcher", "prompt": "Which date did the launch plan settle on?", "deadline": 60000 }
```

The answer is the final text of the recipient's turn, and it comes back as the tool's result in the same turn:

```json title="askSession result"
{ "status": "answered", "sent": "msg_…", "answer": "May 14, from the launch plan." }
```

With no `deadline`, a wait lasts five minutes. With no answer by then the result is `{ "status": "no_answer", "sent": "msg_…" }`, and the sender's turn goes on. A turn waits on one answer at a time, and a turn that is answering a question cannot ask one of its own. The other limits are in the [Reference](../../reference/worker-messaging.md#the-asksession-tool).

A worker that answers only inside its tasks, such as one that runs only coding tasks, cannot be told or asked by id. File it a task.

### Tell a worker which to use

The worker's model decides. The tools describe themselves, and the worker's file can say more:

```md title="workforce/teams/teammates/workers/chief-of-staff/WORKER.md"
---
name: Chief of Staff
description: Runs the team's work with you. It hands facts to researcher and drafts to writer.
delegates: [teammates.researcher, teammates.writer]
---

File a task on researcher for any fact or lookup, and on writer for any draft. Use `tell`
only for news they should know. Ask the user only for things that are theirs to decide.
```

### Where you see it

In the sender's conversation, the call shows as a line saying what was sent to whom. In the recipient's session on the board, a landed message is a `workforce:received` data item, a structured record for the app to draw.

Shift Manager, the browser app a workforce is worked through, draws a sent message as *To teammates.researcher: …*, and a received one as a line under the sender's name. Its Messages screen lists the message log: one row per message, never another user's.

## Workgroups

A workgroup is one message board for two or more of a user's workers, named when it opens and fixed after. In a workgroup session, a `tell` or `askSession` to another of its workers goes on that board. [Workstreams](../../build/workstreams.md#workgroups) shows how to open one with `openWorkgroup`.

## Slots it opens

None.

## Slots it fills and views it serves

A slot is an opening a kit leaves for other kits. Messaging uses one, the workforce kit's `workerFlows`, where an app adds worker flows beside `agent`. A flow you add there with `workerFlow` receives messages through its `onMessageReceived` block. See [Coordinators](./coordinators.md#make-your-own-flow-a-delegate) for one.

Messaging keeps the message log, a resource collection an app's screens read. The item's fields, and the log's, are in the [Reference](../../reference/worker-messaging.md).

## Change it

A limit stops workers that keep messaging each other with no user in between. Every sixth message in such a stretch, a cheap model judges whether they made progress, and pauses the stretch if not. `budget`, 60 by default, stops it whatever the model says. `perTurn`, 3 by default, is the most one turn sends. A paused send is refused until the user writes. What each counts is in the [Reference](../../reference/worker-messaging.md#how-many-messages).

```ts title="fsdev.config.ts"
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFlowState } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";

const appRoot = path.dirname(fileURLToPath(import.meta.url));

export default createFlowState({
  kits: [workforce({ messages: { budget: 30, perTurn: 5, check: { model: "openai/gpt-6-luna" } } })],
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
});
```

## Next

- [Delegating work](./delegating-work.md): file a task when a result is owed.
- [Coordinators](./coordinators.md): workers that route messages to delegates.
- [Worker messaging reference](../../reference/worker-messaging.md): delivery states, every refusal, the log row, the option table.
- [Workers](../../concepts/workers.md): the file that briefs a worker.
