/** War Room's flow: `show` is what the screens read, `act` the one way they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { actSchema, changeByUser, readPastedText, readRooms, resources, roomsSchema } from "./store";
import { waitsOnUser } from "../ui/rules";

const actInput = z.object({ room: z.string().min(1).max(160), act: actSchema });

const act = handler({
  name: "act",
  inputSchema: actInput,
  // The rooms after the act, so the window that did it needn't wait for its next read.
  outputSchema: z.object({ rooms: roomsSchema, refused: z.string().optional() }),
  resources,
  execute: async (input, ctx) => (await changeByUser(ctx, input.room, input.act)) as never,
});

const show = defineView({
  scope: "user",
  description: "The war rooms: what is broken, the theories, the timeline.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: roomsSchema, resources, execute: (_input, ctx) => readRooms(ctx) as never }),
});

const pasted = defineView({
  scope: "user",
  description: "One text the user pasted into a war room.",
  block: handler({
    name: "pasted",
    inputSchema: z.object({ entry: z.string().min(1).max(160) }),
    outputSchema: z.object({ text: z.string().nullable() }),
    resources,
    execute: async ({ entry }, ctx) => ({ text: (await readPastedText(ctx, entry)) ?? null }),
  }),
});

const waiting = defineView({
  scope: "user",
  description: "How many open rooms wait for the user: every theory is settled or its teammate is done, and nobody called the cause. A teammate's question is counted by the Inbox.",
  block: handler({ name: "waiting", inputSchema: z.object({}), outputSchema: z.number(), resources, execute: (_input, ctx) => readRooms(ctx).rooms.filter(waitsOnUser).length }),
});

export const createFlow = () => defineFlow({ kind: "war-room", actions: { act: { inputSchema: actInput, block: act } }, views: { show, pasted, waiting } })({ id: "war-room" });
