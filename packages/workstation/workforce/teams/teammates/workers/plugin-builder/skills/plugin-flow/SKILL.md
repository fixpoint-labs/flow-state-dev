---
name: plugin-flow
description: Keep a plugin's data and serve it, a resource plus a flow with views and actions, shared by its teammates' tools and its UI fills.
---

# Data that lasts: a resource and a flow

Load this when the plugin keeps anything past one turn, or shows anything on screen. The pattern,
as the decision-log plugin does it:

```
kit/schema.ts   zod schemas for the stored state and each record, with their types
kit/store.ts    the resource, and the functions that read and change it
kit/flow.ts     the flow: views to read, actions to change, for the UI
kit/mixin.ts    the tools teammates call, over the same resource
kit/index.ts    the kit: the mixin into workforce.uses, the flow into install, the UI into its slots
```

## The resource (kit/store.ts)

```ts
import { defineResource } from "@flow-state-dev/core";

export const notesResource = defineResource({
  ref: "my-plugin/notes", // where it is stored: the plugin's name, then what it holds
  scope: "user",          // one per user; "session" for one conversation's
  flowIsolation: false,   // the same data in the flow and in every worker's turn
  stateSchema: notesStateSchema,
  default: { notes: [] },
});
export const notesResources = { notes: notesResource } as const;
```

- Start every stored name with the plugin's name. A single record says `ref: "my-plugin/notes"`; a
  `defineResourceCollection` says `pattern: "my-plugin/notes/*"`, never `my-plugin/*`, whose list
  would hold the plugin's single records too. Without it, two plugins that both store `notes`
  write over each other. Once someone uses the plugin, keep the name: a new one starts empty.
- Declare `notesResources` as `resources:` on **every** block, mixin and view that touches it. A
  block reaches it as `ctx.resources.notes`: read `.state`, change it with
  `await .updateState((current) => next)`. Never mutate `.state`.
- `flowIsolation: false` is what lets a teammate's tool write what the UI then reads. Without it,
  each flow has its own copy.
- Every state field has a default, so an empty store reads cleanly; parse `.state` with the schema
  and fall back to the default when it doesn't parse.
- Keep the readers and writers in `store.ts`, as plain functions taking `ctx`; the flow and the
  mixin both call them, so the rules live once.

## The flow (kit/flow.ts)

```ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";

const add = handler({
  name: "add",
  inputSchema: z.object({ text: z.string().min(1).describe("The note") }),
  outputSchema: z.object({ id: z.string() }),
  resources: notesResources,
  execute: async (input, ctx) => ({ id: await addNote(ctx, input.text) }),
});

const list = defineView({
  scope: "user",
  description: "Every note of the current user.",
  block: handler({
    name: "list", inputSchema: z.object({}), outputSchema: listSchema, resources: notesResources,
    execute: (_input, ctx) => ({ notes: readNotes(ctx).notes }),
  }),
});

export const createNotesFlow = () =>
  defineFlow({
    kind: "notes",
    actions: { add: { inputSchema: add.inputSchema, block: add } },
    views: { list },
  })({ id: "notes" });
```

The kit serves it with `install: () => ({ flows: [createNotesFlow()] })`. A UI fill reads the view
as `viewRef("notes", "list")` and calls the action by `flowKind: "notes"` (plugin-ui).

- A view is a read: no writes, and its `scope` matches the resource's.
- An action changes state and answers with something small: an id, a found flag, the changed record.
- The flow's kind is the plugin's name or close to it, and never one of Workstation's own flows.
- A model call of the plugin's own is a `generator` with `model: "intent/chat"`, the model the team runs on, or
  the type of work it does: `"intent/utility"` (a title, a label), `"intent/plan"`, `"intent/synthesize"`,
  `"intent/code"` or `"intent/reason"`. The user picks the model for each in Settings. Never name a provider's
  model or look for a key.

## Tools and context (kit/mixin.ts)

A teammate's tools are handlers in a mixin, over the same resource and store functions:

```ts
defineMixin({
  name: "notes",
  resources: notesResources,
  presets: {
    tools: { tools: [addNoteTool, listNotesTool] },
    brief: { context: (_input, ctx) => formatNotes(readNotes(ctx)) },
    default: ["tools"],
  },
});
```

- Each tool: a `name` in camelCase (what `WORKER.md`'s `tools:` lists), a one-line `description`
  of when to call it, every input field `.describe()`d, an `outputSchema`.
- A tool answers small: filter and cap a list (`limit`, a query), never return all of it.
- A context preset is short text a teammate gets every turn; keep it a summary, not the data.
- A handler never calls another block. Shared work is a store function.

## Hooks

A hook runs blocks at a point of every worker flow: `workforce.hooks.requestStarted`,
`workforce.hooks.requestFinished` or `workforce.hooks.taskSettled`, each a list of blocks. Keep one
cheap and quiet: it runs on every turn of every teammate.
