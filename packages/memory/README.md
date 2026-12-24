# @flow-state-dev/memory

Cross-turn memory for agents: working, episodic, semantic and digest tiers, as one mixin.

```bash
pnpm add @flow-state-dev/memory
```

```ts
import { defineFlow, generator } from "@flow-state-dev/core";
import { createMemoryMixin } from "@flow-state-dev/memory";

const mem = createMemoryMixin({
  model: "openai/gpt-6-luna",
  working: { capacity: 7 },
  episodic: true,
  semantic: true,
});

const reader = generator({ uses: [mem] /* ... */ });

export const readerFlow = defineFlow({
  kind: "reader-flow",
  resources: { ...mem.sessionResources, ...mem.userResources },
  actions: { /* ... */ },
});
```

`createMemoryMixin` only reads. `system()` takes the same options and also records: its mixin, `mem.mixin`, has a `capture` preset, on by default, that runs after each answer. A block that lists it with `capture` on must place core's `answerCompleted` hook, as Workforce's agent flow does. On a generator, list `mem.mixin.with({ capture: false })`. The [memory reference](https://flow-state.dev/docs/reference/memory) shows the wiring for a flow of your own.

Reference: [the `memory` section of the Flow State API reference](https://flow-state.dev/docs/reference/api/memory).
