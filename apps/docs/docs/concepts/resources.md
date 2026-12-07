---
title: Resources
type: concept
description: A resource is named, stored data, like a file with typed state of its own, declared by a block or by the flow.
---

import Figure from "@site/src/components/Figure";
import StateAndResources from "./figures/state-and-resources.svg";
import AResourceTravels from "./figures/a-resource-travels.svg";

# Resources

A resource is named, stored data, a bit like a file. It can hold a body of content, and it can also carry typed state of its own. Each write to that state is atomic, and `incState` and `updateState` apply a change to whatever is stored, so two requests adding to it at once both land. It is for things that have a name of their own, like a refund policy every reply should follow, or the notes piling up on a support ticket. A collection is a set of them.

A block is one piece of work in a flow, one of the steps your app calls through its actions. Declare a resource on the block that needs it, and the framework stores it and hands the block a handle to it, kept apart from session state and from other resources. When any block in the flow should reach it, rather than one block in particular, declare it on the flow instead. The examples are a support desk. `refundPolicy` is a document, `draftReply` is the block that drafts each reply, and `ticketNotes` is a collection.

A flow also keeps session state, the typed fields on each session's record. The figure sets the two side by side.

<Figure svg={StateAndResources} caption="Session state beside the resources it can reach" description={"At the top, a box for the browser, which sees neither session state nor resources unless a client config exposes it; two dashed arrows run up from the columns below to it, each meaning only when exposed. Below, two hatched columns, both stored with the scope so both outlive the request. On the left, session state on the session record, two flat fields, escalated and ticketCount, read as ctx.session.state, for flags, counters and small settings. On the right, resources, each in its own store keyed by scope and then path: refundPolicy at org/refundPolicy, highlighted as having a name of its own, and one note of the ticketNotes collection at session/ticketNotes/n-1. Each has a content body and its own typed state, and refundPolicy is read as ctx.resources.refundPolicy."} />

## A resource a block declares

`defineResource` takes a scope, a schema for the resource's typed fields, and its starting content. The scope says whose it is: one `session`, one `user`, or one `org`. The refund policy is the same for everyone, so it is org-scoped.

```ts title="src/flows/support/resources/refund-policy.ts"
import { defineResource } from "@flow-state-dev/core";
import { z } from "zod";

export const refundPolicy = defineResource({
  scope: "org",
  stateSchema: z.object({ version: z.string().default("v1") }),
  content: "Refunds are issued within 30 days of purchase. After that, offer store credit.",
});
```

A block declares it in its `resources` map, and reads it from `ctx.resources`.

```ts title="src/flows/support/blocks/draft-reply.ts"
import { generator } from "@flow-state-dev/core";
import { z } from "zod";
import { refundPolicy } from "../resources/refund-policy";

export const draftReply = generator({
  name: "draft-reply",
  model: "openai/gpt-6-luna",
  prompt: "You answer customer support messages. Follow the refund policy you are given.",
  inputSchema: z.string(),
  resources: { refundPolicy },
  user: async (input, ctx) => {
    const policy = await ctx.resources.refundPolicy.readContent();
    return `Refund policy:\n${policy ?? ""}\n\nCustomer message:\n${input}`;
  },
});
```

The key in `resources` is the name on `ctx.resources`, and a name the block did not declare is a type error. `readContent()` returns the body. The [resources reference](../reference/resources.md) lists every method on the handle.

## State or a resource?

Session state is for flags, counters and small settings. Every block in the flow reads its fields by name from one shared set. The [reference](../reference/resources.md) covers what happens when two blocks declare the same field differently.

A resource has its own name and its own handle, so it cannot collide with another resource's fields. Reach for one when the data has a body of content, needs an identity of its own, or has a nested structure.

Both live on the same three scopes. The refund policy is a resource, and org scope fits: it is one document for every user. User scope would give each user their own, and session scope would give each session its own. At user and org scope, flows that serve the same user or org share a resource by default; the [reference](../reference/resources.md) covers keeping one flow's copy apart.

## Collections

Ticket notes pile up, and you cannot say how many. A collection is a typed set of resources created while the app runs.

```ts title="src/flows/support/resources/ticket-notes.ts"
import { defineResourceCollection } from "@flow-state-dev/core";
import { z } from "zod";

export const ticketNotes = defineResourceCollection({
  pattern: "ticketNotes/**",
  scope: "session",
  stateSchema: z.object({ author: z.string(), pinned: z.boolean().default(false) }),
});
```

```ts title="src/flows/support/blocks/add-note.ts"
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { ticketNotes } from "../resources/ticket-notes";

export const addNote = handler({
  name: "add-note",
  inputSchema: z.object({ key: z.string(), author: z.string(), text: z.string() }),
  outputSchema: z.object({ path: z.string() }),
  resources: { notes: ticketNotes },
  execute: async (input, ctx) => {
    const note = await ctx.resources.notes.create(input.key, { author: input.author });
    await note.writeContent(input.text);
    return { path: note.path };
  },
});
```

The pattern says every note's key sits under `ticketNotes`, at any depth. The name you give in `resources`, here `notes`, is how the block reaches the collection. `create` makes a note and returns its handle, which has its own state and content like any resource. It throws if a note with that key already exists, so a second message on ticket `T-1042` would fail here. When the note may already be there, call `getOrCreate` or `upsert` instead. `get(key)` rejects when the key is missing, and `getOptional(key)` returns `undefined`. The [reference](../reference/resources.md) covers reading notes back and the rest of the collection methods.

If the set is small and fixed, say three attachments per ticket, one resource with an array in its state is simpler.

## Who can read it: the model, your code, the browser

Your code reads a resource through `ctx.resources`, in any block that declares it.

The model reads nothing by default. `draftReply` passed the policy into its prompt itself. Set `llmReadable` or `llmWritable` on a resource, and give the generator the resource tools, `readResourceContentTool()` and `writeResourceContentTool()`, and its model can read or write it. Set them on a collection and they apply to every note in it. The [reference](../reference/resources.md) has the options.

The browser reads nothing by default either. A `client` config on the resource opens the body, and `expose` picks which state fields the page sees. The [reference](../reference/resources.md) lists the options.

## It travels with the block

<Figure svg={AResourceTravels} caption="draftReply carries its refundPolicy into two flows" description={"On the left, a block named draftReply with its resources declaration, resources: { refundPolicy }, highlighted as the one thing that travels. In the middle, two flows, support and billing, each containing draftReply and a refundPolicy resource. An arrow from the block to each flow means installs. On the right, one hatched box, the stored org/refundPolicy document, which outlives the request; an arrow from each flow into it means reads, so both flows read the same stored document. Notes say a block's resources come with it, and that at org scope the stored document is shared."} />

A block's declaration goes wherever the block goes. A sequencer, a block that runs other blocks in order, collects the declarations of its steps, and a flow collects them from its blocks. Put `draftReply` in the billing flow and `refundPolicy` is there too, with no entry in the flow itself.

What comes along is the definition. The stored document is keyed by scope, and an org-scoped one is shared, so billing reads the same policy support does.

## What a request loads

A request loads only the resources its flow declares, directly or through its blocks. Say the org also stores a `serviceHours` document that no block and no flow declares. It stays stored, but no request loads it, so no block can read it.

Resources declared on the flow itself load on every request. Resources declared in an action's blocks load when that action runs, and a sibling action's do not. The [reference](../reference/resources.md) covers deferring a load further.

## Reaching another session

A session-scoped resource belongs to one session, and `ctx.resources.notes` is the running session's own. On the support desk each ticket is a session, and one customer can have several. When two tickets turn out to be about the same fault, a block can copy a note onto the other ticket by naming its session.

```ts title="src/flows/support/blocks/copy-note.ts"
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { ticketNotes } from "../resources/ticket-notes";

export const copyNote = handler({
  name: "copy-note",
  inputSchema: z.object({ toSession: z.string(), key: z.string(), author: z.string(), text: z.string() }),
  outputSchema: z.object({ path: z.string() }),
  resources: { notes: ticketNotes },
  execute: async (input, ctx) => {
    const theirs = ctx.resources.at({ session: input.toSession }).notes;
    const note = await theirs.create(input.key, { author: input.author });
    await note.writeContent(input.text);
    return { path: note.path };
  },
});
```

`at({ session })` hands back the other ticket's `notes`, and the calls after it are the ones `addNote` made on its own. The note lands in the other session, and a screen watching that ticket hears the write.

A block reaches only sessions owned by the user it runs as, in the same organization. Any other session id, another customer's ticket included, is answered as a session that does not exist, so `toSession` can come from input. The [reference](../reference/resources.md#reaching-another-session) covers single resources, the refusals, and starting a turn in the session you wrote to.

## Looking across sessions

To list a customer's notes from every ticket, read the collection across sessions.

```ts title="src/flows/support/blocks/all-notes.ts"
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { ticketNotes } from "../resources/ticket-notes";

export const allNotes = handler({
  name: "all-notes",
  inputSchema: z.object({ after: z.string().optional() }),
  outputSchema: z.object({
    notes: z.array(z.object({ session: z.string(), key: z.string(), author: z.string() })),
    next: z.string().optional(),
  }),
  resources: { notes: ticketNotes },
  execute: async (input, ctx) => {
    const page = await ctx.resources.acrossSessions().notes.list({ after: input.after });
    return {
      notes: page.entries.map((entry) => ({ session: entry.session, key: entry.key, author: entry.value.author })),
      next: page.next,
    };
  },
});
```

Each entry names the session it came from, with the note's key and its state. The read covers the same sessions `at` reaches, comes a page at a time, and writes nothing. To change a note it found, pass the entry's `session` to `at`. The [reference](../reference/resources.md#looking-across-sessions) has the paging rules and the filters.

## What it gets you

- **A name of its own.** `refundPolicy` cannot collide with a field in session state.
- **The block brings what it needs.** Drop `draftReply` into another flow and its policy installs with it.
- **It lasts as long as its scope and store.** A user-scoped resource is there in the user's next session, and on a store that persists, after a restart.
- **Private until you open it.** The model and the browser see a resource only when its definition says so.

## How it fits with the others

What a session records, the messages and results, is kept as items, which the [sessions page](./sessions-items-and-streaming.md) covers. Resources are named records read by key, not a database: there is no query language over them.

## Next

- [Search a collection](../build/search-a-collection.md) finds notes by path and by content.
- [Link records with edges](../build/link-records.md) connects one resource to another.
- [Run a block when a resource changes](../build/react-to-a-change.md) reacts to a write.
- [Resources reference](../reference/resources.md) lists every option, the scopes and storage, reaching other sessions, and the browser and HTTP access.
