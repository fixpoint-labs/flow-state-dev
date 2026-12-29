# @flow-state-dev/workstreams

Work that runs in milestones. Each milestone has a block that does it and a block that judges it, and anyone in the organization can read where it stands.

```bash
pnpm add @flow-state-dev/workstreams
```

```ts
import { handler } from "@flow-state-dev/core";
import { defineWorkstream, judgementSchema, milestoneInputSchema, workstreams } from "@flow-state-dev/workstreams";
import { z } from "zod";

const judgeParcel = handler({
  name: "judge-parcel",
  inputSchema: milestoneInputSchema,
  outputSchema: judgementSchema.extend({ verdict: z.enum(["arrived", "wait"]) }),
  execute: ({ event }) => ({ verdict: event?.kind === "arrived" ? ("arrived" as const) : ("wait" as const), reason: "from the event" }),
});
const parcel = defineWorkstream({ name: "return", milestones: { received: { judge: judgeParcel, verdicts: { arrived: "done" } } } });

// Add to createFlowState, then open one from your own flow with openWorkstream.
export const kit = workstreams({ workstreams: [parcel] });
```

Reference: [the `workstreams` section of the Flow State API reference](https://flow-state.dev/docs/reference/api/workstreams/).
