---
title: Delegating work
type: catalog
description: A worker files tasks for the workers that work for it, each done in a session of its own, and hears how each ended.
---

import Figure from "@site/src/components/Figure";
import TaskHandedDown from "./figures/task-handed-down.svg";

# Delegating work

A lead that gets "fix the login redirect" should not make the change itself and go quiet for ten minutes. It should hand it to a coder, keep talking to you, and be told when the coder is done.

Delegation is how a worker does that. A worker is a named agent defined in a Markdown file, and your roster is the workers you have. A worker's **delegates** are the roster workers it may hand work to, listed in its file. It hands work over as a **task**: a request stored on a board, the session's list of tasks. The delegate works the task in a **task session**, a new session of its own, and the worker that filed it hears how it ended.

A worker can hand work only to its delegates.

<Figure svg={TaskHandedDown} caption="A task handed down and reported back" description={"Three boxes in a row, then a fourth below. On the left, the worker desk.lead calls createTask with the goal Fix the login redirect, for desk.coder. An arrow, numbered 01, runs to the middle box, the board, hatched because it outlives the request, which holds the task with status running. An arrow, numbered 02, runs to the right box, a task session for desk.coder, also hatched, which is a new session of its own that sees the task's brief. Below the lead, a highlighted box, the result in the lead's conversation, reads Task Fix the login redirect completed by desk.coder, Fixed, tests pass. An arrow numbered 03 runs from the task session to that box. Notes say the lead files the task for a worker on its delegates list, that it starts at once, and that the lead hears the ending once, in a line under the coder's name."} />

## What you get

- **A closed list of who gets work.** A task for anyone else is refused, and nothing is stored.
- **The coder works elsewhere.** `createTask` answers as soon as the task is stored, and the coder works it in a session of its own. The lead stays free to talk to you.
- **The lead is told once.** When the task ends, a line in the lead's session says how, under the coder's name.
- **A board your app can read.** Every task is a row a browser can list.

## Install it

Delegation comes with the [workforce kit](./index.md). The built-in worker flow and the coordinator flow both carry the task tools, so a worker on either needs only a `delegates:` line.

## Use it

### Filing a task

List the delegates in the worker's `WORKER.md`. A worker's id is `<team>.<name>`, so `desk.coder` is the worker in `teams/desk/workers/coder/`.

```md title="workforce/teams/desk/workers/lead/WORKER.md"
---
description: Hands each request to a coder and keeps you posted.
delegates: [desk.researcher, desk.coder]
---

Split a request into pieces and file one task per piece with createTask. A piece that
changes code goes to desk.coder. Everything else goes to desk.researcher.

A delegate sees only its goal, so write each goal so it can be done with nothing else.
```

No setting turns filing on. A worker gets the task tools when at least one of its delegates takes tasks, which every worker on the built-in flows does. The [WORKER.md reference](../../reference/worker-md.md) has the rules for `delegates:`, including `all` and the roster.

The lead's model files a task with `createTask`:

```json title="A createTask call"
{ "title": "Fix the login redirect", "goal": "In the shop app, /login sends signed-in users to /. Send them to /orders.", "assignee": "desk.coder" }
```

It answers `{ "ok": true, "taskId": "…" }` once the task is stored, and the coder starts at once. Your app files tasks the same way through the `createTask_tasks` action. The [task board reference](../../reference/task-board.md) lists the default assignee, the other fields and the refusals.

`title` is optional, and defaults to the goal's first sentence, cut to 80 characters.

A delegate must be on your own roster. Another user's worker gets the same `unknown_assignee` refusal as a worker that does not exist, so a lead can never file for someone else's coder. The task tools act as the signed-in user and refuse another user's call, so you only ever see tasks your own conversations filed.

### What a delegate takes

A task can carry structured `input` beside its goal. Workers on the built-in flows take any object. A worker flow you write declares what its tasks take on its `onTaskReceived` entry, the one a task filed for one of its workers runs. Say `desk.researcher` runs on a `research` flow of your own:

```ts title="src/flows/research/task-entry.ts"
import { taskInputSchema, workerTaskEntry } from "@flow-state-dev/workforce";
import { z } from "zod";
import { researchTurn } from "./blocks/research-turn";

export const researchWork = workerTaskEntry({
  name: "research",
  turn: researchTurn,
  inputSchema: taskInputSchema(
    z.object({
      question: z.string().describe("One question, answerable from public sources."),
      sources: z.number().int().max(10).describe("How many sources to read. At most 10."),
    }),
  ),
});
```

`researchTurn` is the block that answers one task, in its own file. It goes in the flow's `workerFlow` definition, as `onTaskReceived: researchWork`.

Every write that files a task for `desk.researcher` is checked against the schema first. A misfit is refused `input_refused`, naming the delegate, its flow, the field and what was expected, and nothing is filed. A batch with one misfit is refused whole.

The lead's model reads what each delegate takes before it files: `listDelegates` gives every delegate an `inputSchema`, either `{ jsonSchema, project }` or `null` for a flow that declares nothing. `project` says whether a task [needs a project](./projects.md#work-that-needs-a-project) to work in. `taskInputSchema` also takes hooks, `check` and `refuse`, for rules a schema can't express. Put such a rule in the field's `.describe()` text too, so the model reads it before it is refused. The [Workforce reference](../../reference/workforce.md#what-a-flows-tasks-take) has every option, including fields only the server writes.

### Splitting a task

A worker given a task can split it. `desk.coder` might file a piece for each of its own delegates, onto the task session's own board. A piece for any other worker is refused with `unknown_assignee`. When the job needs a worker that is not a delegate, the worker says so in its answer, and whoever filed the task decides.

The task reads `waiting` while its pieces run, and is not handed out again. Each piece's ending, a failure included, wakes the worker for a turn in the task session, where it reads the result and decides: file the piece again to the same or another delegate, or answer with what it has. The task completes once no piece is open and the worker has had a turn on every piece's ending. Its output is the latest `reportProgress` checkpoint or, with none, the answer from the last woken turn. The [task board reference](../../reference/task-board.md) has the completion rules and the limits on how deep and how large a chain may grow. Each task costs at least one model turn.

A piece that fails for good does not fail the task. Only a turn that throws fails the attempt, so a worker that ignores a failed piece completes its task anyway. Tell it what to do. The lead hears only that the coder's task ended, not each piece.

Run delegating workers on a [durable host](../../reference/durable-execution.md), which wakes a split task whose piece ended as the server stopped.

A worker can also file a step for itself, with `createTask({ assignee: "self" })`, on a flow that takes tasks. The step runs in a session of its own once the tasks it depends on have ended, and when the last step ends the worker is woken to answer with what they produced.

### When the worker needs the user

A worker that needs an answer only the user has calls `askUser`:

```json title="An askUser call"
{ "questions": [{ "kind": "question", "prompt": "Should signed-in users land on /orders or /account?" }] }
```

Inside a task, a question leaves the task waiting and ends the turn, and the answers start the next turn of the same attempt. Outside a task, on a durable host, the turn itself stops until the answer comes back as the tool's result. Either way the question shows in the user's Inbox. In place of questions it takes one `approval`, where a No cancels the task unless `onReject: "continue"`, or one `review` of some `data`. Inside a task, an approval stops the turn in place where the host can. A review always stops the turn, and is refused on a host that can't.

### Seeing what came back

The session that filed a task hears it end once, in a line under the delegate's name:

```text
Task "Fix the login redirect" (task_…) completed by desk.coder: Fixed, tests pass.
```

It hears when a task completes, fails for good, or stops on a question. It also hears a cancel, except one the filer's own model made through a task tool, since that call already answered. If the lead's model waited on the task with `getTask({ id, wait: true })`, no line arrives, because the `getTask` call returns the result. The [task board reference](../../reference/task-board.md) lists which endings raise the line.

Messages go the other way too. The filer's model sends one into a running task with `updateTask`'s `message`. It shows in the task's session as a line of its own, marked with who sent it, and the `workforce-lines` component in the [UI registry](../../reference/ui-components.md) draws it under *From the task's filer*. A message the board sends is drawn under *From the board*.

Your app reads one session's board through `listTasks_tasks` and `getTask_tasks`, or its `tasks` collection. To show the tasks from all of a user's conversations, read the `inbox` view on `workforce-roster`. Its `tasks` lists the open ones, and `{ done: true }` adds completed and cancelled ones:

```tsx title="src/app/tasks/open-tasks.tsx"
"use client";
import { useView } from "@flow-state-dev/react";
import { inboxViewRef } from "@flow-state-dev/workforce/browser";

export function OpenTasks() {
  const { value } = useView(inboxViewRef);
  return (
    <ul>
      {(value?.tasks ?? []).map((task) => (
        <li key={`${task.boardRef}/${task.id}`}>
          {task.owner}: {task.title} ({task.status})
        </li>
      ))}
    </ul>
  );
}
```

`owner` names whose board holds the task. One session's tasks are also a view, `listTasks_tasks`, which a screen watches like any other [view](../../concepts/views.md).

## Change it

A conversation follows the `delegates:` list in its worker's `WORKER.md` until your app changes it with the `addDelegate`, `removeDelegate` or `setFallback` action. From then on it keeps its own list. A coordinator's conversation also copies it at its first routed message, unless it says `delegates: all`.

The [Workforce reference](../../reference/workforce.md) lists what the actions take. To keep some workers off limits whatever the lists say, name them in the worker's `delegatesExcept:` setting, for example beside `delegates: all`. It applies to the next filing, in conversations already open too.

A task filed before a removal runs to its end. Once no delegate that takes tasks is left, the app's `createTask_tasks` answers `{ "ok": false, "error": "no_delegation_board" }`. Add one back and it is available on the next call. The kit's `taskChainLimit` raises how many tasks one top task may have.

## Next

- [Coordinators](./coordinators.md), the workers that pass each of your messages to a delegate as a task.
- [Messaging between workers](./messaging.md), for telling or asking another worker something without handing it work.
- [Tasks and boards](../../concepts/tasks-and-boards.md), the stored list a task sits on and how its tasks run.
- [The task board reference](../../reference/task-board.md), for statuses, the ending notice and the refusals.
