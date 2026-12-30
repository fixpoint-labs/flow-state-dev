/** What Moderator can do: read the record. What goes into it, and what counts as shipped, is the user's. */
import { defineMixin, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { deskInWords } from "./flow";
import { readDesk, resources } from "./store";

const readFocusGroup = handler({
  name: "readFocusGroup",
  description: "Read what the user's customers asked for: each open request, how many customers want it and since when, their exact words, and how many releases went by without it.",
  inputSchema: z.object({}),
  outputSchema: z.object({ said: z.string() }),
  resources,
  execute: (_input, ctx) => ({ said: deskInWords(readDesk(ctx)) }),
});

export const mixin = defineMixin({ name: "focusGroup", resources, presets: { tools: { tools: [readFocusGroup] }, default: ["tools"] } });
