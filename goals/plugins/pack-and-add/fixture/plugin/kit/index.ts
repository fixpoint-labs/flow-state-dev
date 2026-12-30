/**
 * The fixture plugin's kit: one flow that answers, so the goal can tell its
 * bundle loaded and ran. It imports React and zod, which the bundle must take
 * from the host rather than carry a copy of.
 */
import { createElement } from "react";
import { z } from "zod";
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";
import { answer } from "./answer";

export default defineKit({
  name: "release-notes",
  config: z.object({ model: z.string().optional() }),
  install: () => ({
    flows: [
      defineFlow({
        kind: "release-notes",
        actions: {
          ask: handler({
            name: "ask",
            inputSchema: z.object({}).passthrough(),
            execute: () => ({ answer, element: typeof createElement(answer) }),
          }),
        },
      } as never)(),
    ],
  }),
});
