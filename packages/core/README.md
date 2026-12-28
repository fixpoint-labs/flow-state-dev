# @flow-state-dev/core

Blocks, flows and their type contracts: the builders every Flow State app is written in. Runs anywhere JavaScript runs.

A helper that takes a block's context takes `BlockContext`.

```bash
pnpm add @flow-state-dev/core
```

```ts
import { defineFlow, generator } from "@flow-state-dev/core";
import { z } from "zod";

const inputSchema = z.object({ message: z.string() });

const chat = generator({
  name: "chat",
  model: "openai/gpt-6-luna",
  prompt: "You are a helpful assistant.",
  inputSchema,
  history: true,
  user: (input) => input.message,
});

export default defineFlow({
  kind: "hello-chat",
  actions: { chat: { inputSchema, block: chat } },
})();
```

## Hooks

A hook is a named point that other blocks plug into. Declare one with `defineHook`, place it with `.tap(h.block)`, and fill it from the block's `hooks` config.

```ts
import { defineHook, handler, sequencer } from "@flow-state-dev/core";
import { z } from "zod";

const replyDrafted = defineHook({ name: "replyDrafted", inputSchema: z.string() });

const notifyLead = handler({
  name: "notify-lead",
  inputSchema: z.string(),
  execute: (reply) => console.log("drafted:", reply),
});

const deliver = sequencer({
  name: "deliver",
  inputSchema: z.string(),
  hooks: { replyDrafted: [notifyLead] },
}).tap(replyDrafted.block);
```

Built-in points (`requestStarted`, `requestFinished`, `actionErrored`, `blockCompleted`, `blockErrored`) need no `defineHook`. [Hooks reference](https://flow-state.dev/docs/reference/hooks).

## Long conversations

`utility.historySummary` folds older turns into a running summary before they leave the history window.

```ts
import { generator, utility } from "@flow-state-dev/core";

const earlier = utility.historySummary({
  summarize: utility.summarizer({ name: "earlier-turns" }),
  foldAt: { tokens: 100_000 },
});

const answer = generator({
  name: "answer",
  model: "openai/gpt-6-luna",
  prompt: "You are a support agent.",
  history: true,
  user: (input: string) => input,
  uses: [earlier.mixin],
});

const reply = earlier.answering(answer);
```

- `foldAt: { tokens }` also folds once the summary and the turns after it pass that size, counted with the flow's token counter.
- `answering(answer)` folds beside the answer. If the answer's first model call overflows the model's window, it compacts and answers once more. An overflow after a tool ran, or on the second try, fails the turn.
- `compact` folds every settled turn on request. Run it as an action, `actions: { compact: { block: earlier.compact } }`, with optional `instructions` for the summarize block.
- The summary resource counts folds by cause in `foldsBy: { turns, tokens, overflow, manual }`.

## Errors and helpers

A model call whose prompt passes the window throws `ContextLengthError`, so a sequencer can catch it with `.rescue([{ when: [ContextLengthError], block }])`. Its `firstModelCall` is `true` when no step or tool had run. A failed request reports `context_length_error`.

`isZodSchema(value)`, from `@flow-state-dev/core/helpers`, says whether a value is a Zod schema, from any installed copy of Zod.

Reference: [the `core` section of the Flow State API reference](https://flow-state.dev/docs/reference/api/core).
