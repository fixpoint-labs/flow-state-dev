---
title: Run work in milestones with workstreams
type: concept
description: "Define work as milestones, each with a block that does it and a block that judges it, and let anyone in your organization read where it stands."
---

# Run work in milestones with workstreams

Some work outlasts a single request. A return is one: send the customer a label, wait for the parcel, send another label if the carrier loses it, and ask a user when that keeps happening. A workstream is that work written down as milestones. Each milestone names a block that does the work (`act`) and a block that decides what came of it (`judge`). A block is a function, a model call or a chain of them.

A workstream is done only when a judge or a user says so. An event, such as a carrier scan, never moves it by itself. It reaches the current milestone's judge, and the judge's verdict moves it.

```bash
pnpm add @flow-state-dev/workstreams
```

## Define a workstream

The return has two milestones. `labelSent` only acts, and `received` only judges.

```ts title="src/flows/returns/workstream.ts"
import { defineWorkstream } from "@flow-state-dev/workstreams";
import { judgeParcel } from "./blocks/judge-parcel";
import { sendLabel } from "./blocks/send-label";

export const returnWorkstream = defineWorkstream({
  name: "return",
  milestones: {
    labelSent: { act: sendLabel },
    received: {
      judge: judgeParcel,
      verdicts: {
        arrived: "done",
        lost: { to: "labelSent", maxRounds: 2 },
        stop: "end",
      },
      answers: ["lost", "stop"],
    },
  },
});
```

```ts title="src/flows/returns/blocks/send-label.ts"
import { handler } from "@flow-state-dev/core";
import { actOutputSchema, milestoneInputSchema } from "@flow-state-dev/workstreams";
import { sendReturnLabel } from "../../../lib/returns";

export const sendLabel = handler({
  name: "send-label",
  inputSchema: milestoneInputSchema,
  outputSchema: actOutputSchema,
  execute: async ({ input, round }, ctx) => {
    await sendReturnLabel(String(input.orderId), ctx.session.identity);
    return `sent label ${round} for order ${input.orderId}`;
  },
});
```

```ts title="src/flows/returns/blocks/judge-parcel.ts"
import { handler } from "@flow-state-dev/core";
import { judgementSchema, milestoneInputSchema } from "@flow-state-dev/workstreams";
import { z } from "zod";
import { findOrder } from "../../../lib/returns";

export const judgeParcel = handler({
  name: "judge-parcel",
  inputSchema: milestoneInputSchema,
  outputSchema: judgementSchema.extend({ verdict: z.enum(["arrived", "lost", "wait"]) }),
  execute: async ({ input }, ctx) => {
    const order = await findOrder(String(input.orderId), ctx.session.identity);
    if (order?.parcel === "arrived") return { verdict: "arrived" as const, reason: "the warehouse has it" };
    if (order?.parcel === "lost") return { verdict: "lost" as const, reason: "the carrier lost it" };
    return { verdict: "wait" as const, reason: "the parcel is in transit" };
  },
});
```

`src/lib/returns.ts` is your own code: it emails labels and looks up orders for the signed-in user.

An act returns one line, which goes into the workstream's history. A judge returns `{ verdict, reason }`, and its `verdict` must be a `z.enum` of what it can answer. Both receive the same input: the `input` the workstream was opened with, the `round`, the `reason` it is running, and the `event` being judged, or null. The event is cleared after the first verdict, so later rounds in that turn get null. A judge can be a model call, and so can an act.

Milestones run in the order you write them. `verdicts` says where each answer goes:

| Move | What happens |
| --- | --- |
| `"next"` | On to the following milestone. From the last one, done |
| `"done"` | Done |
| `"end"` | Ends without being done, with the judge's reason or the user's note |
| `{ to, maxRounds }` | On to the named milestone. Going back needs `maxRounds`, the number of times that milestone may run before a user is asked |

Two verdicts are built in. `wait` ends the turn until something else happens. `ask` asks the user, and their answer is the verdict. A milestone with no judge moves on once its act has run.

`defineWorkstream` checks all of this before anything runs, and throws one error that names every mistake:

```text
workstream "return" can't be defined:
  - milestone "received"'s verdict "lost" goes back to "labelSent" with no maxRounds
```

It also refuses a last milestone with no judge, a move to an unknown milestone, and a judge that can return a verdict with nowhere to go.

## Open one by key

The `workstreams` kit (a feature you install with one entry in `kits`) adds one flow, `workstream`, that runs every workstream you give it. It needs a store that persists, because asking a user [saves the run until they answer](../reference/durable-execution.md).

```ts title="fsdev.config.ts"
import { createFlowState } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { workstreams } from "@flow-state-dev/workstreams";
import returns from "./src/flows/returns/flow";
import { returnWorkstream } from "./src/flows/returns/workstream";

export default createFlowState({
  flows: [returns],
  kits: [workstreams({ workstreams: [returnWorkstream] })],
  stores: { default: { primary: sqliteStores({ filename: "returns.sqlite" }) } },
});
```

Your own flow opens a workstream, from a block that runs when your app's event happens:

```ts title="src/flows/returns/flow.ts"
import { defineFlow } from "@flow-state-dev/core";
import { openReturn } from "./blocks/open-return";

export default defineFlow({ kind: "returns", actions: { start: { block: openReturn } } })();
```

```ts title="src/flows/returns/blocks/open-return.ts"
import { handler } from "@flow-state-dev/core";
import { openWorkstream } from "@flow-state-dev/workstreams";
import { z } from "zod";

export const openReturn = handler({
  name: "open-return",
  inputSchema: z.object({ orderId: z.string() }),
  outputSchema: z.object({ sessionId: z.string() }),
  execute: async ({ orderId }, ctx) => {
    const { sessionId } = await openWorkstream(ctx, {
      workstream: "return",
      key: orderId,
      title: `Return for order ${orderId}`,
      input: { orderId },
    });
    return { sessionId };
  },
});
```

The workstream runs in a session of its own, as the same user, and the session exists when `openWorkstream` returns. Its first turn runs afterwards. It also returns `requestId` and `adopted`, which is true when the workstream already existed.

There is one workstream per key for each session that opens it. Opening the same key again from that session runs nothing, unless its opening turn failed, in which case it runs again. Opening it from a different session makes a second workstream. `openWorkstream` throws when the dispatch is refused, for example when the kit isn't installed. A misspelled workstream name is not refused there: the opening turn fails.

## Move it along

Send later turns to the workstream's session, like any other action:

```ts title="src/lib/report-scan.ts"
export async function reportScan(userId: string, sessionId: string) {
  await fetch(`/api/flows/workstream/${sessionId}/actions/event`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId, input: { kind: "scan" } }),
  });
}
```

| Action | Input | What it does |
| --- | --- | --- |
| `event` | `{ kind, data? }` | Hands the event to the current milestone's judge |
| `step` | `{}` | Runs the current milestone again with no event |
| `end` | `{ reason }` | Ends it without being done |
| `finish` | `{}` | Runs a turn and reports `refused` unless that turn ends in done |

Each returns `{ workstream, milestone, status, question, endedBecause, stoppedBecause }`. `status` is `"open"`, `"done"` or `"ended"`. A done or ended workstream takes no more actions, and the result carries `refused`, such as `"it is done"`. The exception is `finish` on a done workstream, which reports done with no `refused`.

On `ask`, or past a `maxRounds`, the turn stops with `ctx.suspendForUser`. The user answers with `{ verdict, note? }`, choosing from the milestone's `answers`, or from all its verdicts and `next` when you leave `answers` out. In the return, a second lost parcel asks the user to send another label (`lost`) or give up (`stop`). Their answer can go past the cap. An event that arrives in the meantime is judged after it. Calling `end` while a question is open takes the question out of the user's Inbox, the list of questions waiting on them.

To tell someone who isn't watching, give the workstream `onQuestion(ctx, question)` and `onAnswer(ctx, answer)`. Make both safe to run twice.

## Read the progress entry

Each workstream publishes an entry after every turn and before it asks a user: its `title`, `milestone`, `status`, `history` (the latest 100 lines), the `question` it waits on, `endedBecause` and `updatedAt`. Anyone in the organization can read it. Only its owner can write it.

A block in any flow declares `workstreamProgress` to read the entries. In a browser, use the [resource route](../reference/http-api.md#resources-and-views-with-no-session). This example is for apps with no sign-in, where the route needs `userId` in the query and answers 404 without it:

```ts title="src/lib/read-progress.ts"
import { WORKSTREAM_PROGRESS_PATTERN, workstreamProgressSchema } from "@flow-state-dev/workstreams";

export async function readProgress(userId: string) {
  const pattern = encodeURIComponent(WORKSTREAM_PROGRESS_PATTERN);
  const response = await fetch(`/api/flows/resources/org/${pattern}/entries?userId=${encodeURIComponent(userId)}`);
  const { items } = (await response.json()) as { items: { value: unknown }[] };
  return items.map((item) => workstreamProgressSchema.parse(item.value));
}
```

The route returns 50 entries at a time, with a `nextCursor` when there are more.

## Rolling up many workstreams

`rollupWorkstreams` adds up entries you have already read, and picks out the ones that went quiet:

```ts title="src/flows/returns/blocks/returns-report.ts"
import { handler } from "@flow-state-dev/core";
import { rollupWorkstreams, workstreamProgress, workstreamProgressSchema } from "@flow-state-dev/workstreams";
import { z } from "zod";

export const returnsReport = handler({
  name: "returns-report",
  inputSchema: z.object({}),
  outputSchema: z.object({ waiting: z.number(), quiet: z.array(z.string()) }),
  resources: { progress: workstreamProgress },
  execute: async (_input, ctx) => {
    const refs = await ctx.resources.progress.list();
    const entries = refs.map((ref) => workstreamProgressSchema.parse(ref.state));
    const rollup = rollupWorkstreams(entries, { quietAfterMs: 2 * 24 * 60 * 60 * 1000 });
    return { waiting: rollup.waiting, quiet: rollup.quiet.map((entry) => entry.title) };
  },
});
```

The result also has `workstreams` (the total), `byStatus` and `byMilestone` (open ones only). `quiet` lists open workstreams with no change for `quietAfterMs`, seven days by default, oldest first, including ones waiting on a user. It reads no store, so it works the same in a browser.

## Reviewing every pull request

[Workforce](../catalog/workforce/index.md) ships a workstream for the pull requests its coding tasks open. It has three milestones: `reviewed` (your `review` act reviews the current head), `checksGreen` (the required checks pass) and `merged`. A push goes back to `reviewed`, three rounds at most, and then the user chooses one more round or stop. Closing the pull request unmerged ends it.

```ts title="src/lib/pull-request-review.ts"
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { githubTrustedReviewers, operatorGitHub, pullRequestWorkstreamKit } from "@flow-state-dev/workforce";
import type { ActBlock } from "@flow-state-dev/workstreams";

export function pullRequestReview(
  review: ActBlock,
  github: ReturnType<typeof operatorGitHub>,
  reviewers: ReturnType<typeof githubTrustedReviewers>,
  installation: () => WorkerInstallation | undefined,
) {
  const { kit, workstream } = pullRequestWorkstreamKit({ review, github, installation });
  return { kit, onPullRequestRecorded: reviewers.follow(github, { workstream }) };
}
```

`review` is your reviewer. It must post one GitHub review on the head it looks at. `github`, `reviewers` and the harness kit that takes `onPullRequestRecorded` are set up in [Hear GitHub reviews in a coding run](./webhooks/github-reviews.md). Install `kit` after the workforce kit. `installation` returns that kit's installation.

A pull request opened by a run that works a task then gets a workstream. The task follows the pull request too, so reviews and check results reach the task directly. The workstream messages it only when the cap is reached and with the user's answer. If the task fails or is cancelled, the workstream ends.

The judges read GitHub with the user's token. Where the base branch requires no checks, every check on the head must pass. `checksGreen` waits when no check has reported on the head, or when it can't read what the base branch requires. In [Teammates](../catalog/starters/teammates.md), passing `pullRequestReview` to the host turns all of this on.

## Workgroups

A workgroup puts several of a user's workers on one message board for one workstream. Each works in a separate session for it, so their other conversations don't fill up with this work. You need the workforce kit. An act opens one with `openWorkgroup`:

```ts title="src/flows/launch/blocks/start-launch.ts"
import { handler, sequencer } from "@flow-state-dev/core";
import { openWorkgroup } from "@flow-state-dev/workforce";
import { actOutputSchema, milestoneInputSchema } from "@flow-state-dev/workstreams";
import { z } from "zod";

export const startLaunch = sequencer({ name: "start-launch", inputSchema: milestoneInputSchema })
  .step(
    openWorkgroup({
      members: ["writer", "researcher", "reviewer"],
      start: { filer: "chief-of-staff", assignee: "writer", goal: "Draft the launch note." },
    }),
  )
  .step(
    handler({
      name: "note-workgroup",
      inputSchema: z.object({ workgroup: z.string() }),
      outputSchema: actOutputSchema,
      execute: ({ workgroup }) => `opened ${workgroup}`,
    }),
  );
```

`members` takes two or more worker ids from the user's roster, and is fixed at open. `start` is the first task, filed on `filer`'s board, so `assignee` must be one of that worker's delegates.

The block returns the `workgroup` id and the workers named, as soon as the open is sent. The names are checked afterwards: one that isn't on the roster fails that later request, not your act, and nothing is opened. Opening again reaches the same board and files nothing more, unless the first task was refused. Naming different workers is refused with `members_fixed`.

Inside a workgroup session, a worker's `tell` or `askSession` to another of them goes on the workgroup's board. It can't ask a question while it is answering one. A task whose `target` is the workgroup runs in the assignee's session there, and can't be moved to another worker. [Messaging](../catalog/workforce/messaging.md) covers message boards.

## Next

- [`workstreams` API reference](/docs/reference/api/workstreams/): every export and type.
- [Put a human in the loop](./human-in-the-loop.md): answering a run that waits for a user.
- [Durable execution](../reference/durable-execution.md): what is saved while a question waits.
