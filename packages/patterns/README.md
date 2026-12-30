# @flow-state-dev/patterns

Composition patterns for agent flows: parallel tasks, plan and execute, supervisor, routed specialists, debate and more.

```bash
pnpm add @flow-state-dev/patterns
```

```ts
import { parallelTasks } from "@flow-state-dev/patterns";

const research = parallelTasks({
  name: "research",
  worker: researchWorker, // receives TaskWorkerInput { taskId, goal, input, ... }
  maxConcurrency: 5,
});
```

Its input is `{ goal: string }`, which `parallelTasksInputSchema` describes.

Reference: [the `patterns` section of the Flow State API reference](https://flow-state.dev/docs/reference/api/patterns).
