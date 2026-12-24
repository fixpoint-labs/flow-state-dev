---
title: Hooks
type: concept
description: A hook is a named point that blocks fill. Add work before, after or beside a pipeline's steps without rewriting the pipeline.
---

import Figure from "@site/src/components/Figure";
import PointAndFills from "./figures/hooks-point-and-fills.svg";

# Hooks

A pipeline collects extra work over time: tell the team lead about a drafted reply, record it, check it before it goes out. Written as steps, each addition is an edit to the pipeline, and a package you install has no way to add its own.

A hook is a named point in a pipeline where other blocks can be plugged in. The pipeline says where the point is. Whoever configures it says what runs there. A block plugged into a point is called a fill, and a fill is an ordinary block.

<Figure svg={PointAndFills} caption="A point and what fills it" description={"The sequencer handleTicket drawn as three boxes in a row: cleanMessage, then draftReply, then a highlighted hook block replyDrafted. Below the hook block are two fills, notifyLead from the block's hooks config and recordReply from a mixin it uses, each with an arrow up into the hook block."} />

The support desk's `handleTicket` cleans a customer's message and drafts an answer. It gets a point for "a reply was drafted".

```ts title="src/flows/support/hooks/reply-drafted.ts"
import { defineHook } from "@flow-state-dev/core";
import { z } from "zod";

export const replyDrafted = defineHook({ name: "replyDrafted", inputSchema: z.string() });
```

```ts title="src/flows/support/blocks/handle-ticket.ts"
import { sequencer } from "@flow-state-dev/core";
import { z } from "zod";
import { replyDrafted } from "../hooks/reply-drafted";
import { cleanMessage } from "./clean-message";
import { draftReply } from "./draft-reply";
import { notifyLead } from "./notify-lead";

export const handleTicket = sequencer({
  name: "handle-ticket",
  inputSchema: z.object({ message: z.string() }),
  hooks: { replyDrafted: [notifyLead] },
})
  .step(cleanMessage)
  .step((cleaned) => cleaned.text, draftReply)
  .tap(replyDrafted.block);
```

`defineHook` names the point and says what value it carries, here the drafted reply. `replyDrafted.block` places it, with the same `.tap()` any block gets. `hooks` on the sequencer fills it with `notifyLead`, a block in its own file that takes the reply.

The fill runs as a step inside the hook block, so it shows up in the trace under the point. A hook name that the block places nowhere stops the app when the flow is defined.

## Points that are already there

Some points need no `defineHook`. Every block has `blockCompleted` and `blockErrored`. A request has `requestStarted` and `requestFinished`, and an action has `actionErrored`, which runs when its request fails.

```ts title="src/flows/support/flow.ts"
import { defineFlow } from "@flow-state-dev/core";
import { handleTicket } from "./blocks/handle-ticket";
import { recordOutcome } from "./blocks/record-outcome";
import { releaseTicket } from "./blocks/release-ticket";

export const supportFlow = defineFlow({
  kind: "support",
  actions: { reply: { block: handleTicket, hooks: { actionErrored: [releaseTicket] } } },
  request: { hooks: { requestFinished: [recordOutcome] } },
});
```

`releaseTicket` and `recordOutcome` are blocks in their own files. `releaseTicket` gets the error, and `recordOutcome` gets how the request ended. Each point takes a list, run in order.

## When a point needs an answer

A hook can ask its fills a question. Give it an `outputSchema`, and place it with `.handler()` when you want to decide what to do with the answers.

```ts title="src/flows/support/hooks/reply-review.ts"
import { defineHook } from "@flow-state-dev/core";
import { z } from "zod";

export const replyReview = defineHook({
  name: "replyReview",
  inputSchema: z.string(),
  outputSchema: z.object({ approved: z.boolean().default(true) }),
});
```

```ts title="src/flows/support/blocks/check-reply.ts"
import { z } from "zod";
import { replyReview } from "../hooks/reply-review";

export const checkReply = replyReview.handler({
  name: "check-reply",
  outputSchema: z.string(),
  execute: async (reply, _ctx, { fills, hook }) => {
    for (const fill of fills) {
      const { approved } = await hook(fill, reply);
      if (!approved) return "A person will answer this one.";
    }
    return reply;
  },
});
```

A fill returns the answer.

```ts title="src/flows/support/blocks/no-refunds.ts"
import { handler } from "@flow-state-dev/core";
import { z } from "zod";

export const noRefunds = handler({
  name: "no-refunds",
  inputSchema: z.string(),
  outputSchema: z.object({ approved: z.boolean() }),
  execute: (reply) => ({ approved: !reply.includes("refund") }),
});
```

In `handleTicket`, add `.step(checkReply)`, and fill the point with `hooks: { replyDrafted: [notifyLead], replyReview: [noRefunds] }`. `hook(fill, value)` runs one fill and returns its answer. The block you write around it is the policy: here, one refusal is enough.

## When a fill fails

It depends on the point. A failing `blockErrored`, `actionErrored` or `requestFinished` fill is logged and the next one runs, so cleanup cannot fail a request whose work is done. A failing `requestStarted` or `blockCompleted` fill fails the request or the block. At a point you placed with `.block`, a failing fill fails the hook block when it is the only fill. With two or more, it is logged and the next one runs. [The reference](../reference/hooks.md#when-a-fill-fails) covers `.handler()`.

## Who else can fill it

A [mixin](./mixins.md), a bundle a block pulls in with `uses`, can carry fills in a preset.

```ts title="src/flows/support/mixins/audit.ts"
import { defineMixin } from "@flow-state-dev/core";
import { recordReply } from "../blocks/record-reply";

export const audit = defineMixin({
  name: "audit",
  presets: { record: { hooks: { replyDrafted: [recordReply] } } },
});
```

Add `uses: [audit]` to `handleTicket`, and `recordReply` runs after `notifyLead`. `audit.with({ record: false })` turns it off. A [kit](./kits-and-slots.md), a feature your app installs, can fill certain points across every flow it serves.

## What it gets you

- **The pipeline stays put.** Adding `recordReply` changed no step in `handleTicket`.
- **Fills show in the trace.** When `notifyLead` fails, you see it failed, under `replyDrafted`.
- **A finished request stays finished.** A broken `recordOutcome` writes a warning and leaves the reply alone.
- **Other packages get an opening.** A mixin adds work at your point without knowing your pipeline.

## How it fits with the others

If you know which block runs, write it as a step or a [side chain](./composition.md). Reach for a hook when the choice belongs to someone else, or when you want one of the built-in points.

## Next

- [Composition](./composition.md): the joins a hook block is placed with.
- [Mixins](./mixins.md): how a bundle reaches a block.
- [Kits and slots](./kits-and-slots.md): features an app installs.
- [Hooks reference](../reference/hooks.md): every point, its value and each refusal.
