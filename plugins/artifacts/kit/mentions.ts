/**
 * What a conversation may name after an `@`: the user's artifacts (`workstation.mentions`). A flow of its own, because
 * Workstation offers a flow's items only when everything the flow holds is marked `userVisible`.
 */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { find as artifactOf, latest, listed, Refused } from "../ui/rules";
import { contentResources, read as library, readContent, resources } from "./store";

const FLOW = "artifacts-mentions";
/** The most one search answers. */
const FOUND = 20;

const find = defineView({
  scope: "user",
  description: "The artifacts whose title holds the words, newest change first.",
  block: handler({
    name: "find",
    inputSchema: z.object({ words: z.string() }),
    outputSchema: z.array(z.object({ id: z.string(), title: z.string() })),
    resources,
    execute: ({ words }, ctx) =>
      library(ctx)
        .artifacts.map(listed)
        .filter(({ title }) => title.toLowerCase().includes(words.toLowerCase()))
        .sort((a, b) => b.at - a.at)
        .slice(0, FOUND)
        .map(({ id, title }) => ({ id, title })),
  }),
});
const read = defineView({
  scope: "user",
  description: "An artifact's title and its newest version, as it is written.",
  block: handler({
    name: "read",
    inputSchema: z.object({ id: z.string() }),
    outputSchema: z.object({ title: z.string(), text: z.string() }),
    resources: contentResources,
    execute: async ({ id }, ctx) => {
      const artifact = artifactOf(library(ctx), id);
      const text = await readContent(ctx, latest(artifact).key);
      if (text === undefined) throw new Refused("Its content isn't kept any more.");
      return { title: artifact.title, text };
    },
  }),
});

export const mentions = { title: "Artifacts", page: "artifacts", find: `${FLOW}/find`, read: `${FLOW}/read` };
export const mentionsFlow = defineFlow({ kind: FLOW, actions: {}, views: { find, read } })({ id: FLOW });
