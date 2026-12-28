---
title: Mixins
type: concept
description: A mixin bundles the tools, context and resources for one ability, so a block gets all of it with one line.
---

import Figure from "@site/src/components/Figure";
import Mixins from "./figures/mixins.svg";

# Mixins

A support generator (a block that calls a model) that answers questions about orders needs the order data, a note in its prompt on how to use that data, and a tool that looks an order up. The data lives in a resource, which is named, stored data a block declares. Wire them by hand and every generator that touches orders repeats the same edits. Adding a second tool means finding all of them again.

A mixin is those pieces packaged under one name. A block lists it in `uses` and gets everything the mixin carries. The examples are a support desk with an `orders` mixin.

<Figure svg={Mixins} caption="One mixin, listed by two blocks" description={"On the left, one box named orders, highlighted, is a mixin. It holds three parts: a hatched resource named orderLog, a context preset that says to quote the order number, and a tools preset holding lookUpOrder. Two arrows run from it to two generator blocks on the right, each arrow meaning the block lists the mixin in uses. The first block, draftReply, lists orders and receives all three parts: resource, context and tools. The second block, summarizeOrder, lists orders with the tools preset switched off and receives only the resource and the context. Hatching marks the resource as stored data that outlives the request."} />

## A mixin, defined once

The mixin carries a resource, a section of prompt context, and a tool the model can call. The context and the tool sit in named presets, which a block can switch on and off. `default` lists the presets that are on unless a block says otherwise.

```ts title="src/flows/support/tools/look-up-order.ts"
import { handler } from "@flow-state-dev/core";
import { z } from "zod";

export const lookUpOrder = handler({
  name: "lookUpOrder",
  inputSchema: z.object({ orderId: z.string() }),
  outputSchema: z.object({ status: z.string() }),
  execute: async (input) => ({ status: `Order ${input.orderId} has shipped.` }),
});
```

```ts title="src/flows/support/mixins/orders.ts"
import { defineMixin, defineResource } from "@flow-state-dev/core";
import { z } from "zod";
import { lookUpOrder } from "../tools/look-up-order";

const orderLog = defineResource({
  scope: "session",
  stateSchema: z.object({ lastOrderId: z.string().nullable().default(null) }),
});

export const orders = defineMixin({
  name: "orders",
  resources: { orderLog },
  presets: {
    context: { context: "Quote the order number whenever you mention an order." },
    tools: { tools: [lookUpOrder] },
    default: ["context", "tools"],
  },
});
```

`lookUpOrder` is a block the model calls as a tool, and it lives in its own file beside the flow. `orderLog` is session-scoped, so each session gets its own record.

## One line in the block

The generator lists the mixin and nothing else.

```ts title="src/flows/support/blocks/draft-reply.ts"
import { generator } from "@flow-state-dev/core";
import { z } from "zod";
import { orders } from "../mixins/orders";

export const draftReply = generator({
  name: "draftReply",
  model: "openai/gpt-6-luna",
  prompt: "Answer the customer's question about their order.",
  inputSchema: z.string(),
  user: (input) => input,
  uses: [orders],
});
```

`draftReply` has the `orderLog` resource, the context section in its prompt and `lookUpOrder` in its tool list. A flow that includes `draftReply` gets the resource from the block, so the flow declares nothing. Every kind of block takes `uses`, but context and tools are for generators: a mixin that brings them to any other block fails when that block is built.

## Turning a part off

An order summarizer that should see the order context but never call a tool switches the `tools` preset off for that block.

```ts title="src/flows/support/blocks/summarize-order.ts"
import { generator } from "@flow-state-dev/core";
import { z } from "zod";
import { orders } from "../mixins/orders";

export const summarizeOrder = generator({
  name: "summarizeOrder",
  model: "openai/gpt-6-luna",
  prompt: "Summarize the order in one sentence.",
  inputSchema: z.string(),
  user: (input) => input,
  uses: [orders.with({ tools: false })],
});
```

`.with()` returns a new mixin and leaves `orders` alone, so `draftReply` keeps its tool. A misspelled preset name throws. [The Reference page](../reference/mixins.md) lists every key `.with()` accepts.

## Tools a block names itself

A generator's `tools:` replaces the tools a mixin would add. A mixin's built-in controls, such as a skills loader, come through anyway.

```ts title="src/flows/support/blocks/refund-reply.ts"
import { generator } from "@flow-state-dev/core";
import { z } from "zod";
import { orders } from "../mixins/orders";
import { issueRefund } from "../tools/issue-refund";

export const refundReply = generator({
  name: "refundReply",
  model: "openai/gpt-6-luna",
  prompt: "Handle the refund request.",
  inputSchema: z.string(),
  user: (input) => input,
  tools: [issueRefund],
  uses: [orders],
});
```

`issueRefund` is another tool block, in `tools/issue-refund.ts`. The context section and the `orderLog` resource arrive, but `lookUpOrder` does not. Declaring `tools:` is what counts: `tools: []` drops every mixin tool except those built-in controls, and leaving `tools:` out means the mixin's tools reach the model. To keep one, name it in the list yourself.

## A mixin that takes a value

When a mixin needs a value at build time, such as which scope its resource has, export a function that returns the mixin.

```ts title="src/flows/support/mixins/create-orders-mixin.ts"
import { defineMixin, defineResource } from "@flow-state-dev/core";
import { z } from "zod";
import { lookUpOrder } from "../tools/look-up-order";

export function createOrdersMixin(options: { scope: "session" | "user" }) {
  return defineMixin({
    name: `orders:${options.scope}`,
    resources: {
      orderLog: defineResource({
        scope: options.scope,
        stateSchema: z.object({ lastOrderId: z.string().nullable().default(null) }),
      }),
    },
    presets: { tools: { tools: [lookUpOrder] } },
  });
}
```

`scope: "session"` keeps the order log for one session, and `scope: "user"` keeps it across a user's sessions. Every block that reads the order log must list a mixin built with the same scope. Two calls with different arguments need different names, which is why the scope is in the name.

## Who owns what it stores

A mixin stores nothing itself. Its resource does, and the resource's `scope` decides who owns the data. With `scope: "session"`, one `orderLog` exists per session, and the browser sees it only if the resource's client config exposes fields. [Resources](./resources.md) covers where it lives and how it is exposed.

## What it gets you

- **One edit reaches every block.** Add a second tool to the `tools` preset and every generator that lists `orders` has it.
- **One line per block.** `uses: [orders]` brings the resource, the context and the tool, so no block repeats the wiring.
- **A block can opt out of one part.** `orders.with({ tools: false })` changes one block. The others keep their tools.
- **Types follow.** A block that lists a mixin sees the state and resources the mixin declares in its `ctx`, with no second declaration.
- **Mistakes show up when the block is built.** Context or tools on a block that is not a generator, or two different mixins with one name, fail before the first request.

## How it fits with the others

A preset can also fill a [hook](./hooks.md), a named point that a block places, such as "after the agent answers". The [memory](../catalog/memory/index.md) mixin from `system()` records each answer that way.

A kit packages a whole feature, with its flows and screens, that an app installs with one config object. A kit can contain mixins. A mixin never contains a kit, because a block lists a mixin in `uses` and an app installs a kit. Reach for a kit when the feature has screens or flows of its own, and a mixin when you are bundling one ability for blocks.

## Next

- [Write a mixin](../build/write-a-mixin.md) builds one step by step, with helper functions and presets.
- [Kits and slots](./kits-and-slots.md) shows how a whole feature is packaged for an app.
- [Generators and tools](./generators-and-tools.md) covers the tool list a mixin adds to.
- [Mixins reference](../reference/mixins.md) lists every field, preset rule, config option and limit.
