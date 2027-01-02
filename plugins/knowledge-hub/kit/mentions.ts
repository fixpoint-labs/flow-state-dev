/**
 * What a conversation may name after an `@`: the user's notes (`workstation.mentions`). A flow of its own, because
 * Workstation offers a flow's items only when everything the flow holds is marked `userVisible`.
 */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { goesAlong, Refused } from "../ui/rules";
import { noteOf, notesOf, noteResources } from "./store";

const FLOW = "knowledge-hub-mentions";
/** The most one search answers. */
const FOUND = 20;

const find = defineView({
  scope: "user",
  description: "The notes whose title holds the words, newest change first.",
  block: handler({
    name: "find",
    inputSchema: z.object({ words: z.string() }),
    outputSchema: z.array(z.object({ id: z.string(), title: z.string() })),
    resources: noteResources,
    execute: async ({ words }, ctx) =>
      (await notesOf(ctx))
        .filter((one) => goesAlong(one) && one.title.toLowerCase().includes(words.toLowerCase()))
        .sort((a, b) => b.changed - a.changed)
        .slice(0, FOUND)
        .map(({ id, title }) => ({ id, title })),
  }),
});
const read = defineView({
  scope: "user",
  description: "A note's title and its text, as it stands.",
  block: handler({
    name: "read",
    inputSchema: z.object({ id: z.string() }),
    outputSchema: z.object({ title: z.string(), text: z.string() }),
    resources: noteResources,
    execute: async ({ id }, ctx) => {
      const note = await noteOf(ctx, id);
      if (note === undefined || !goesAlong(note)) throw new Refused("That note isn't here any more.");
      return { title: note.title, text: note.body };
    },
  }),
});

export const mentions = { title: "Notes", page: "knowledge-hub", find: `${FLOW}/find`, read: `${FLOW}/read` };
export const mentionsFlow = defineFlow({ kind: FLOW, actions: {}, views: { find, read } })({ id: FLOW });
