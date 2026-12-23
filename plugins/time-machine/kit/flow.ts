/** The plugin's flow: `show` reads the links, `link` ties a failure to what led to it, or unties it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { editLink, linkSchema, linksSchema, readLinks, resources } from "./store";

const link = handler({
  name: "link",
  inputSchema: linkSchema,
  // The links after the change, so the window that made it needn't wait for its next read.
  outputSchema: linksSchema,
  resources,
  execute: async (input, ctx) => (await editLink(ctx, input)) as never,
});

const show = defineView({
  scope: "user",
  description: "What the user tied each failure to.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: linksSchema, resources, execute: (_input, ctx) => readLinks(ctx) as never }),
});

export const createFlow = () => defineFlow({ kind: "time-machine", actions: { link: { inputSchema: linkSchema, block: link } }, views: { show } })({ id: "time-machine" });
