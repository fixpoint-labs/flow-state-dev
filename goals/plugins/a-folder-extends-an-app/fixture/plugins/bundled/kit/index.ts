/**
 * The `bundled` plugin's kit: one flow whose answer is parsed with zod, so it
 * runs only when the bundle's `zod` import resolves to the host's.
 */
import { z } from "zod";
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";

const answer = z.object({ answer: z.string() });

export default defineKit({
  name: "bundled",
  install: () => ({
    flows: [
      defineFlow({
        kind: "bundled-flow",
        actions: {
          ask: handler({
            name: "ask",
            inputSchema: z.object({}).passthrough(),
            execute: () => answer.parse({ answer: "the bundled kit answers with the host's zod" }),
          }),
        },
      } as never)(),
    ],
  }),
});
