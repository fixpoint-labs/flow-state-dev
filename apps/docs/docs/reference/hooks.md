---
title: Hooks
type: reference
description: "defineHook, placing a hook as a block, the order fills run in, what a failed fill does, every built-in point and its value, mixin and kit fills, and what is refused."
---

# Hooks

A hook is a named point that other blocks, its fills, plug into. [Hooks](../concepts/hooks.md) builds the model. This page is the lookup.

## `defineHook`

`defineHook({ name, inputSchema, outputSchema? })`, from `@flow-state-dev/core` or `@flow-state-dev/core/hooks`.

| Field | Type | What it does |
|---|---|---|
| `name` | `string`, required | The key a `hooks` map fills it under. One name means one point in a flow. |
| `inputSchema` | Zod, required | The value the point is raised with. Each fill gets it as input. |
| `outputSchema` | Zod | What every fill returns, when the fills answer. Each answer is checked against it. Left off, fills only observe. |

The result carries `name`, `inputSchema`, `outputSchema`, and two ways to place it: `block` and `handler()`.

## Placing a hook

A placed hook is a block. Put it in a sequencer with `.tap()`, `.sideChain()` or `.step()`, or use it as a route or a rescue handler.

| Placement | No `outputSchema` | With `outputSchema` |
|---|---|---|
| `h.block` | Runs every fill, passes its input on | Returns its one fill's answer, or `outputSchema.parse({})` when nothing fills it |
| `h.handler({ execute })` | Runs what `execute` chooses, returns what `execute` returns | The same |

Each read of `h.block` makes a new block with its own fills. Read it once per placement.

`h.handler()` takes what [`handler()`](./blocks.md#handler) takes. `name` defaults to the hook's name, `inputSchema` to the hook's, and `outputSchema` to the hook's `outputSchema`, or its `inputSchema` when it has none. `execute` gets a third argument.

| Member | What it is |
|---|---|
| `fills` | This placement's fill blocks, in order. |
| `hook(fill, value)` | Runs one of them with `value`, checked against the hook's `inputSchema`, and resolves its answer. It refuses a block that is not in `fills`. |

A fill runs as a traced child of the hook block, at `fill[<fill name>][<n>]` under its path, where `n` counts that fill's earlier calls in the same run.

## Where fills come from

`hooks: { [name]: [blocks] }` on the block that places the hook fills it. That block is usually the sequencer. Fills run in this order:

1. The placing block's own `hooks` config.
2. The [mixins](./mixins.md) its own `uses` lists, in `uses` order.
3. [Kits](./kits.md), in install order, then the app's `fill`.

Fills resolve once, when the flow is built. [`testBlock`](../concepts/testing.md) on a block alone runs no fills. Run the flow with `testFlow` to test them.

## When a fill fails

For a hook you placed, a failed fill writes one `warn` on the request's logger and shows as failed in the trace.

| Placement | What happens next |
|---|---|
| `h.block`, one fill | The hook block fails. `.rescue()` on it recovers. |
| `h.block`, several fills | The next fill runs and the hook block succeeds. |
| `h.handler()` | `hook()` rejects, and your `execute` decides. |

A fill that answers a value the `outputSchema` refuses counts as failed. A fill that suspends is not a failure: the suspension propagates.

## Built-in points

These need no `defineHook`, and a flow cannot define another hook under their names. Their fills' return values are dropped.

| Point | Filled through | Fill's input | If a fill throws |
|---|---|---|---|
| `requestStarted` | `request.hooks` on the flow | `{ requestId, actionName }` | The request fails; later fills do not run |
| `requestFinished` | `request.hooks` | `{ requestId, actionName, status, output?, error? }` | Logged; the next fill runs |
| `actionErrored` | `hooks` on an entry | `{ requestId, actionName, error }` | Logged; the next fill runs |
| `blockCompleted` | `hooks` on a block | the block's output, after its output check | The block fails; later fills do not run |
| `blockErrored` | `hooks` on a block | the thrown `Error` | Logged; the block's own error stands |

An entry is an action, an `internal` or `task` entry, a webhook binding or a static schedule.

| Point | When it runs |
|---|---|
| `requestStarted` | Before the action's block. |
| `requestFinished` | Once when a run ends, after the status is recorded. `status` is `completed` or `incomplete` (with `output`), `failed` (with `error`), `aborted` or `interrupted`. Not when the run suspends. |
| `actionErrored` | When the request fails, before `requestFinished`. Not for `aborted` or `interrupted`. |
| `blockCompleted` | On success. Under a retry policy, for the attempt that succeeded. A `.connectOutput()` copy runs it on the original output, before the mapper. |
| `blockErrored` | On any throw from the block, including a schema check or a `blockCompleted` fill. Once per failed attempt, before the block's rescue handler. Never for a suspension. |

Once the action's block has returned, no `requestFinished`, `actionErrored` or `blockErrored` fill changes the outcome.

Request and action fills run beside the action's block. In a trace they are named `observer[requestStarted]`, then `observer[requestStarted.1]`, and so on. Block fills run as children of the block.

```ts title="src/flows/support/blocks/draft-reply.ts"
import { generator } from "@flow-state-dev/core";
import { z } from "zod";
import { flagForHuman } from "./flag-for-human";

export const draftReply = generator({
  name: "draftReply",
  model: "openai/gpt-6-luna",
  prompt: "Draft a reply to the customer.",
  inputSchema: z.string(),
  user: (input) => input,
  hooks: { blockErrored: [flagForHuman] },
});
```

## Mixin fills

A preset may carry `hooks`: `presets: { record: { hooks: { replyDrafted: [recordReply] } } }`.

| Rule | Detail |
|---|---|
| Reach | Only a block whose own `uses` lists the mixin, and which places the point or raises it (`blockCompleted`, `blockErrored`). |
| Turning off | `mixin.with({ record: false })`. |
| Dynamic `uses` | A hook-carrying preset reached through a `(ctx) => [...]` entry is refused when it resolves. |
| Config | A config resolver that returns `hooks` is refused. Put fills in a preset. |

## Kit fills

The [Workforce kit](./workforce.md) has a `hooks` slot. An app fills it in `createFlowState`, and another kit through `contributes`. The fills reach every worker flow, your own included when its session spreads `installation.session()`.

```ts title="fsdev.config.ts"
import { createFlowState } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";
import { recordOutcome } from "./src/flows/support/blocks/record-outcome";

export default createFlowState({
  kits: [workforce({ agent: { model: "openai/gpt-6-luna" } })],
  fill: { [workforce.slots.hooks.requestFinished]: [recordOutcome] },
});
```

| Key | Raised | A failed fill |
|---|---|---|
| `workforce.slots.hooks.requestStarted` | As `requestStarted` above | As above |
| `workforce.slots.hooks.requestFinished` | As `requestFinished` above | As above |
| `workforce.slots.hooks.taskSettled` | When the worker that filed a task hears how it ended, with `{ notice, task, board }` | Fails the step, so the notice is sent again |

Workforce's own fills run first on each point. An ending that no conversation hears raises no `taskSettled`; it reaches the board's `onUndeliverable`.

`workforce.slots.hooks.at("<block name>").taskSettled` fills only the one hook block with that name. The `taskSettled` placement has two: `task-settled`, on the notice entry, and `workforce-take-finished-tasks`, present when the agent has `answerAgain`, which takes endings during a turn. A fill narrowed to `task-settled` misses the second. `.at()` is refused on `requestStarted` and `requestFinished`.

## The answer points

`answerStarted` and `answerCompleted` come from `@flow-state-dev/core/hooks`. Workforce's `agent` flow places them. A block that answers can place them in your own flow, such as `.sideChain(answerCompleted.block)`.

| Point | Value |
|---|---|
| `answerStarted` | The turn's input, any value |
| `answerCompleted` | The answer text, a string |

Fill them from a mixin preset. The answer points are not in the Workforce kit's `hooks` slot: add the mixin to `workforce.slots.uses`.

## What is refused

Each throws when the flow or the app is built.

| Refused | Why |
|---|---|
| A fill for a hook its block places nowhere | It would run nowhere. Check the name. |
| Two different hooks with one name in a flow | Import one `defineHook()` result, or rename one. |
| One `h.block` read placed by two blocks | Read `h.block` once per placement. |
| `h.block` with an `outputSchema` and two or more fills | It returns one answer. Use `h.handler()`. |
| `h.block` with an `outputSchema`, no fills, and a schema that cannot parse `{}` | Give the fields defaults, fill it, or use `h.handler()`. |
| A kit's `.at(name)` that matches no hook block, or several | It must name one. Rename with `h.block.as({ name })` or `name` on `.handler()`. |
| A kit fill in code that none of the kit's flows runs | The app does not start. |

## Types

From `@flow-state-dev/core` and `@flow-state-dev/core/hooks`: `HookDefinition`, `HookInput`, `HookPoint`, `HookBlock`, `HookPlacement`, `HookAnswer`, `HookHandlerConfig`, `HookHandlerBuilder`.
