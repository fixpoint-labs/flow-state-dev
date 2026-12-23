/** War Room's flow: `show` is what the screens read, `act` the one way they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { actSchema, change, readRooms, resources, roomsSchema } from "./store";

const actInput = z.object({ room: z.string().min(1).max(160), act: actSchema });

const act = handler({
  name: "act",
  inputSchema: actInput,
  // The rooms after the act, so the window that did it needn't wait for its next read.
  outputSchema: z.object({ rooms: roomsSchema, refused: z.string().optional() }),
  resources,
  execute: async (input, ctx) => (await change(ctx, "You", () => [input])) as never,
});

const show = defineView({
  scope: "user",
  description: "The war rooms: what is broken, the theories, the timeline.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: roomsSchema, resources, execute: (_input, ctx) => readRooms(ctx) as never }),
});

export const createFlow = () => defineFlow({ kind: "war-room", actions: { act: { inputSchema: actInput, block: act } }, views: { show } })({ id: "war-room" });
