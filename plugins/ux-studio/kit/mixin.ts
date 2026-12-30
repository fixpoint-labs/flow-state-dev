/** What the UX Studio teammate can do: start a brainstorm for whoever asked. A coding agent does the drawing. */
import { defineMixin, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { MOST, Refused, STAYS_HERE } from "../ui/rules";
import { running } from "./running";
import { resources } from "./store";
import { ask, begin } from "./studio";

const startUxBrainstorm = handler({
  name: "startUxBrainstorm",
  description: "Start a UX Studio brainstorm: photograph the app running on this computer, and write the brief for a set of UI ideas. Answers the task to file for a coder, who draws them.",
  inputSchema: z.object({
    wish: z.string().max(MOST.wish).describe("What the user wants to be better about the UI, in their own words. Empty when they said nothing in particular."),
    address: z.string().max(2_000).describe("The address of the running app or page, such as localhost:3000/orders, when it was named. Empty to use the one app that is running."),
    phone: z.boolean().describe("True to see it as on a phone."),
  }),
  outputSchema: z.object({ said: z.string(), file: z.object({ title: z.string(), goal: z.string(), input: z.object({ landOn: z.string() }) }).optional() }),
  resources,
  execute: async (input, ctx) => {
    try {
      let address = input.address.trim();
      if (address === "") {
        const apps = await running();
        if (apps.length !== 1) {
          const which = apps.map((one) => `${one.url} (${one.title || "no title"})`).join(", ");
          return { said: apps.length === 0 ? "Not started. No app is running on this computer. The user can start it, or open UX Studio and give an image." : `Not started. Several apps are running: ${which}. Ask which one.` };
        }
        address = apps[0]!.url;
      }
      const one = await begin(ctx, { wish: input.wish, by: "teammate", source: { from: "app", address, size: input.phone ? "phone" : "desktop" } });
      const { file } = await ask(ctx, one.id, { note: "", from: null, coder: null });
      return { said: `"${one.title}" is open in UX Studio, with a picture of ${one.screens[0]!.label}. Now file this task for a coder, with the goal and input copied exactly.`, file: { title: file.title, goal: file.goal, input: STAYS_HERE } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { said: `Not started. ${error.message}` };
    }
  },
});

export const mixin = defineMixin({ name: "uxStudio", resources, presets: { tools: { tools: [startUxBrainstorm] }, default: ["tools"] } });
