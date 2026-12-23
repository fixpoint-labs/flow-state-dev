/** What Moderator can do: read the group. What the six are shown, and what counts as settled, is the user's. */
import { defineMixin, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { groupInWords } from "./flow";
import { readGroup, resources } from "./store";

const readFocusGroup = handler({
  name: "readFocusGroup",
  description: "Read the focus group: six invented customers of the user's product, what each is waiting for and since when, who walked out, and what they said about the last releases.",
  inputSchema: z.object({}),
  outputSchema: z.object({ said: z.string() }),
  resources,
  execute: (_input, ctx) => ({ said: groupInWords(readGroup(ctx)) }),
});

export const mixin = defineMixin({ name: "focusGroup", resources, presets: { tools: { tools: [readFocusGroup] }, default: ["tools"] } });
