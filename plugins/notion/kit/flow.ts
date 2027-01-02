/** The plugin's flow: what its panels read (`show`), the user's pins, and what the panels ask Notion for. None of it changes Notion. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { Connector } from "@flow-state-dev/tools/connectors";
import { z } from "zod";
import { listOf, pageOf, SOURCES } from "./notion";
import { MOST_PINS, pageSchema, stateSchema } from "./schema";
import { change, read } from "./store";

export function createFlow({ serverOf, connect, look, resources }: Connector) {
  const list = handler({
    name: "list",
    inputSchema: z.object({ source: z.enum(SOURCES) }),
    resources,
    execute: async ({ source }, ctx) => {
      const problem = await connect(ctx);
      if (problem !== undefined) throw new Error(problem);
      return listOf(serverOf(ctx)!, source, ctx.signal);
    },
  });
  const page = handler({
    name: "page",
    inputSchema: z.object({ id: pageSchema.shape.id }),
    resources,
    execute: async ({ id }, ctx) => {
      const problem = await connect(ctx);
      if (problem !== undefined) throw new Error(problem);
      const found = await pageOf(serverOf(ctx)!, id, ctx.signal);
      // A pin is listed by the name it had; this is its name now.
      const { title, icon, database } = found;
      if (read(ctx).pins.some((one) => one.id === id && (one.title !== title || one.icon !== icon))) await change(ctx, (now) => ({ state: { ...now, pins: now.pins.map((one) => (one.id === id ? { id, title, icon, database } : one)) }, result: undefined }));
      return found;
    },
  });
  const pin = handler({
    name: "pin",
    inputSchema: pageSchema.extend({ on: z.boolean() }),
    resources,
    execute: ({ on, ...page }, ctx) =>
      change(ctx, (now) => {
        const others = now.pins.filter((one) => one.id !== page.id);
        if (on && others.length >= MOST_PINS) throw new Error(`${MOST_PINS} pages are pinned already. Unpin one first.`);
        return { state: { ...now, pins: on ? [page, ...others] : others }, result: { pinned: on } };
      }),
  });
  const show = defineView({
    scope: "user",
    description: "Whether the user is signed in to Notion, the changes made there, and the pages the user pinned.",
    block: handler({
      name: "show",
      inputSchema: z.object({}),
      outputSchema: stateSchema.extend({ signedIn: z.boolean() }),
      resources,
      execute: (_input, ctx) => ({ ...read(ctx), signedIn: look(ctx).status !== "signed-out" }),
    }),
  });
  return defineFlow({
    kind: "notion",
    actions: { list: { inputSchema: list.inputSchema, block: list }, page: { inputSchema: page.inputSchema, block: page }, pin: { inputSchema: pin.inputSchema, block: pin } },
    views: { show },
  })({ id: "notion" });
}
