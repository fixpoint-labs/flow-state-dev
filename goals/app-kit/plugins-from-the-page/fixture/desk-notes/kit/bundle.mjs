// desk-notes/kit/index.ts
import { z } from "zod";
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";
var index_default = defineKit({
  name: "desk-notes",
  install: () => ({
    flows: [
      defineFlow({
        kind: "desk-notes",
        actions: {
          ask: handler({ name: "ask", inputSchema: z.object({}).passthrough(), execute: () => ({ answer: "desk notes are served" }) })
        }
      })()
    ]
  })
});
export {
  index_default as default
};
