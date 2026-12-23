# @flow-state-dev/workforce

Workers: describe each in a `WORKER.md` under your app's `workforce/` folder, and the `workforce` kit serves their flows.

```bash
pnpm add @flow-state-dev/workforce
```

```ts
import { fileURLToPath } from "node:url";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { workforce } from "@flow-state-dev/workforce/kit";

const appRoot = fileURLToPath(new URL(".", import.meta.url));

// Reads `workforce/` in the folders named here, then serves the worker flows
// and the roster flow. Node only: import it from a server entry.
export const flowstate = createFlowState({
  folders: {
    scopes: [{ path: appRoot, scope: "folder" }],
    trusted: (root) => root === appRoot,
  },
  kits: [workforce({ agent: { model: "openai/gpt-6-luna" } })],
  stores: { default: { primary: inMemoryStores() } },
});
```

With no `folders`, the kit reads no files.

In a worker flow of your own, build the `onMessageReceived` internal action with `messageReceivedEntry`, or the hire refuses the flow; `promptedMessageTurn` adapts a turn that takes `{ message }`, and `hears: "task-sessions"` (type `MessageHearing`) limits the worker to hearing messages in its task sessions.

To read a row of the message log, parse it with `workerMessageResourceStateSchema` (type `WorkerMessageResourceState`).

Reference: [the `workforce` section of the Flow State API reference](https://flow-state.dev/docs/reference/api/workforce).
