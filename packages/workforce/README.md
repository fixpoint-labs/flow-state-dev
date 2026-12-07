# @flow-state-dev/workforce

Workers: describe each in a `WORKER.md` under your app's `workforce/` folder, and the `workforce` kit serves their flows.

```bash
pnpm add @flow-state-dev/workforce
```

```ts
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";

// Reads the `workforce/` folder beside the app at start-up, then serves the
// worker flows and the roster flow. Node only: import it from a server entry.
export const flowstate = createFlowState({
  kits: [workforce({ agent: { model: "openai/gpt-6-luna" } })],
  stores: { default: { primary: inMemoryStores() } },
});
```

Reference: [the `workforce` section of the Flow State API reference](https://flow-state.dev/docs/reference/api/workforce).
