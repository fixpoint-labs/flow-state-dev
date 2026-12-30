---
title: State and scopes
type: concept
description: State is typed data your app keeps on the server between steps. Four scopes decide how long it lasts and who shares it.
---

import Figure from "@site/src/components/Figure";
import FourScopes from "./figures/four-scopes.svg";
import WhoSeesWhat from "./figures/who-sees-what.svg";

# State and scopes

State is typed data your app keeps on the server so that one step can use what an earlier one worked out: a customer's plan, a count of tickets, a setting an admin chose. You declare its shape with a Zod schema and read and write it from the code that runs a step. Flow State keeps it in four places, called scopes, and they differ in how long the data lasts and who shares it.

The example is a support desk, a flow named `support`: a self-contained system inside your app that a client calls by action name. A session is where a flow keeps a run of requests together, here one customer conversation.

<Figure svg={FourScopes} caption="Four scopes, four separate records" description={"Four columns side by side, left to right: request, session, user and org. Request has a dashed outline, meaning it lasts one action run, and holds a field named tries. Session, user and org have hatched tops, meaning they outlive the request, and hold ticketCount, plan and licenses. Each column shows how to reach it from code, what it is for and what keys it: the request, the session id, the user within an organization, and the organization. An arrow labelled names runs from the session to the user and the org: a session names them and holds none of their state. None of the four boxes sits inside another."} />

Request state is scratch space for one run, such as a retry count, `tries`. A second request cannot read what the first put there. A block declares it with `requestStateSchema`. The request's start time is also on `ctx`; see [Request metadata](../reference/blocks.md#request-metadata-on-ctx).

## Session first

Most state belongs to the session: if the next request might care, put it there. A block declares the fields it touches with a schema; you don't declare them again on the flow. A field's default is what a new session reads.

The block reads and writes it through `ctx`, the object every block receives, and `ctx.session.state` is typed from the schema. `countTicket` runs inside `handleTicket`, the flow's action, which is what a client calls.

```ts title="src/flows/support/blocks/count-ticket.ts"
import { handler } from "@flow-state-dev/core";
import { z } from "zod";

export const countTicket = handler({
  name: "count-ticket",
  inputSchema: z.object({ message: z.string() }),
  outputSchema: z.object({ first: z.boolean() }),
  sessionStateSchema: z.object({ ticketCount: z.number().default(0) }),
  execute: async (_input, ctx) => {
    const before = ctx.session.state.ticketCount;
    await ctx.session.incState({ ticketCount: 1 });
    return { first: before === 0 };
  },
});
```

`incState` adds to a number. `patchState` merges fields into the state instead. State is read-only on `ctx`; you change it through these calls. The next request with the same session id reads the count the last one left, and a new session starts again at `0`. [State operations](../reference/state-operations.md) lists every call and what it returns.

A session belongs to one user in one organization, fixed when it is created. A flow's `session.createCheck` can refuse a new session, or accept it and set fields over its starting state. [Creating a session](../reference/flows.md#creating-a-session) has the rules.

## State a user carries between conversations

The customer's plan should follow them into every conversation, so it is user state. Declare it on a block the same way, with `userStateSchema`: a `plan` that defaults to `"free"` and an internal `score` that defaults to `0`. Org state takes `orgStateSchema`, here a `licenses` field that defaults to `5`.

```ts title="src/flows/support/blocks/upgrade-plan.ts"
import { handler } from "@flow-state-dev/core";
import { z } from "zod";

export const upgradePlan = handler({
  name: "upgrade-plan",
  inputSchema: z.object({ plan: z.string() }),
  outputSchema: z.object({ plan: z.string(), licenses: z.number().optional() }),
  userStateSchema: z.object({
    plan: z.string().default("free"),
    score: z.number().default(0),
  }),
  orgStateSchema: z.object({ licenses: z.number().default(5) }),
  execute: async (input, ctx) => {
    await ctx.user.patchState({ plan: input.plan });
    return { plan: input.plan, licenses: ctx.org?.state.licenses };
  },
});
```

The calls are the same as for the session. Only the scope changes. `ctx.org` is typed as optional, so read it with `?.`. When a customer, Alice, upgrades to `"pro"`, a brand-new session of hers reads `plan` as `"pro"`. A user's state belongs to them inside one organization: Alice in another organization reads `"free"`, and so does Bob, who shares her organization but not her user record. How flows share or keep apart a user's record is in the [flows reference](../reference/flows.md).

## State an organization shares

Org state is for what everyone in an organization uses, such as settings an admin controls. Where the organization comes from is [Auth and tenancy](./auth-and-tenancy.md).

<Figure svg={WhoSeesWhat} caption="Alice and Bob share one org record" description={"Two rows, one per user, both in the organization acme. Each row has a hatched user record on the left, a hatched box of that user's two sessions in the middle, and arrows from the sessions to the left and to the right. Alice's user record holds plan pro and Bob's holds plan free, so each has a record of their own. Both rows send an arrow to the single tall org record on the right, which holds licenses 9 and is highlighted because Alice and Bob both read and write it. The key marks arrows as reads and writes and hatching as outliving the request."} />

Two users in one organization share the org record and nothing else. When Alice sets `licenses` to `9`, Bob reads `9`. His plan and his sessions stay his.

## What the browser may see

The browser's client data never holds raw state. Only the fields you name in a scope's `client.expose` appear in it, so an internal score stays out by being left out. The stream of a running request follows the same list for session, user and org state. A change to an exposed field arrives with its new value. A change to any other field arrives as a bare notice, with no field name and no value, and a scope with no `expose` list streams no values at all. Request state and a block's own state never appear in client data, but `expose` does not cover them: their changes stream whole while a request runs, so keep secrets out of both.

Exposure is set on the flow. `handleTicket`, the flow's action, is a sequencer that runs `countTicket` and `upgradePlan`, each in its own file beside the flow. The flow exposes `plan`:

```ts title="src/flows/support/flow.ts"
import { defineFlow } from "@flow-state-dev/core";
import { handleTicket } from "./blocks/handle-ticket";

export const supportFlow = defineFlow({
  kind: "support",
  actions: { handleTicket },
  user: { client: { expose: ["plan"] } },
});

export default supportFlow();
```

A component then asks for it by name. The values come back untyped, hence the `String`.

```tsx title="src/app/plan-badge.tsx"
"use client";

import { useClientData, useSession } from "@flow-state-dev/react";

export function PlanBadge({ sessionId }: { sessionId: string }) {
  const session = useSession(sessionId, { flowKind: "support" });
  const data = useClientData(session, { user: ["plan"] });

  return <span>{String(data.user.plan)}</span>;
}
```

Blocks on the server can read and write `score`. A value computed from state is a [view](./views.md), not an exposed field.

## What it gets you

- **Typed state on the server.** `ctx.session.state.ticketCount` is a `number`, and writing a string to it is a compile error.
- **A lifetime picked by where the field goes.** `tries` lasts one run, `ticketCount` one conversation, `plan` one customer and `licenses` one organization.
- **No filtering code.** A customer in two organizations has two user records, so no block writes `where orgId = ...`.
- **A schema can change without a migration.** A field added with a default reads that default on every record saved before it existed. A stored value that does not fit its field reads as the field's default, or as absent when it has none, and the fields beside it are untouched. [State operations](../reference/state-operations.md#a-stored-value-that-fails-its-schema) has the cases.
- **Client data holds only what you name.** Adding a field to a schema does not put it in `useClientData`. Only `expose` does.

## How it fits with the others

State is typed data on a scope. A [resource](./resources.md) is a named container of structured data with a scope of its own. A session's items, the messages and tool calls it records, sit beside its state and are not part of it; [Sessions, items and streaming](./sessions-items-and-streaming.md) covers them.

## Next

- [State operations](../reference/state-operations.md) lists every call on `ctx.session`, `ctx.user` and `ctx.org`, what each returns and what happens when two requests write at once.
- [Views](./views.md) shows how to send the browser a value computed from state.
- [Auth and tenancy](./auth-and-tenancy.md) covers where the user and organization come from.
- [Flows reference](../reference/flows.md) lists the isolation settings and every field of a scope's config.
