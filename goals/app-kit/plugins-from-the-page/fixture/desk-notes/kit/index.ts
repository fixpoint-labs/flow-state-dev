/**
 * The goal's good plugin kit: one flow that answers, so the goal can tell from the served app that
 * the kit Apply enabled loaded after the restart.
 */
import { z } from "zod";
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";

export default defineKit({
  name: "desk-notes",
  install: () => ({
    flows: [
      defineFlow({
        kind: "desk-notes",
        actions: {
          ask: handler({ name: "ask", inputSchema: z.object({}).passthrough(), execute: () => ({ answer: "desk notes are served" }) }),
        },
      } as never)(),
    ],
  }),
});
