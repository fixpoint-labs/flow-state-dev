/** What the UX Studio teammate can do: start a brainstorm for whoever asked, and take on a build the user asked for on the page. A coding agent does both. */
import { defineMixin, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { MOST, Refused, STAYS_HERE } from "../ui/rules";
import { running } from "./running";
import { readOne, resources } from "./store";
import { ask, begin, buildToFile } from "./studio";

const startUxBrainstorm = handler({
  name: "startUxBrainstorm",
  description: "Start a UX Studio brainstorm: photograph the app running on this computer, or take a screen that doesn't exist yet from the user's words, and write the brief for a set of UI ideas. Answers the task to file for a coder, who draws them.",
  inputSchema: z.object({
    wish: z.string().max(MOST.wish).describe("What the user wants to be better about the UI, in their own words. Empty when they said nothing in particular."),
    address: z.string().max(2_000).describe("The address of the running app or page, such as localhost:3000/orders, when it was named. Empty to use the one app that is running."),
    phone: z.boolean().describe("True to see it as on a phone."),
    fresh: z.boolean().describe("True when the screen they want doesn't exist yet, so there is nothing to photograph. The wish then says all that it must do."),
    works: z.boolean().describe("True when they want to try the ideas, not only see them: a prototype, a mock-up that can be clicked. Each one is then a page that works."),
  }),
  outputSchema: z.object({ said: z.string(), file: z.object({ title: z.string(), goal: z.string(), input: z.object({ landOn: z.string() }) }).optional() }),
  resources,
  execute: async (input, ctx) => {
    try {
      let address = input.address.trim();
      if (address === "" && !input.fresh) {
        const apps = await running();
        if (apps.length !== 1) {
          const which = apps.map((one) => `${one.url} (${one.title || "no title"})`).join(", ");
          return { said: apps.length === 0 ? "Not started. No app is running on this computer. The user can start it, or open UX Studio and give an image." : `Not started. Several apps are running: ${which}. Ask which one.` };
        }
        address = apps[0]!.url;
      }
      const size = input.phone ? "phone" : "desktop";
      const one = await begin(ctx, { wish: input.wish, by: "teammate", source: input.fresh ? { from: "new", size } : { from: "app", address, size } });
      const { file } = await ask(ctx, one.id, { note: "", from: null, works: input.works, coder: null });
      return { said: `"${one.title}" is open in UX Studio${input.fresh ? "" : `, with a picture of ${one.screens[0]!.label}`}. Now file this task for a coder, with the goal and input copied exactly.`, file: { title: file.title, goal: file.goal, input: STAYS_HERE } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { said: `Not started. ${error.message}` };
    }
  },
});

const readUxBuild = handler({
  name: "readUxBuild",
  description: "Read a build the user asked for on the UX Studio page. Answers the task to file for the coder they picked.",
  inputSchema: z.object({ key: z.string().max(120).describe("The part after ux-studio: in the square brackets of the user's message, such as b-1a2b_d-3c4d.") }),
  outputSchema: z.object({ said: z.string(), file: z.object({ title: z.string(), goal: z.string(), assignee: z.string(), input: z.object({ landOn: z.string() }) }).optional() }),
  resources,
  execute: async ({ key }, ctx) => {
    try {
      const [id, name] = key.replace(/^ux-studio:/, "").split("_");
      const one = await readOne(ctx, id ?? "");
      const build = one?.builds.find((each) => each.id === name);
      if (one === undefined || build === undefined) return { said: "There is no such build. The user can choose ideas and press Build on the UX Studio page." };
      return { said: "Now file this task, with the title, goal, assignee and input copied exactly.", file: { ...(await buildToFile(ctx, one, build)), assignee: build.coder, input: STAYS_HERE } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { said: `Nothing to file. ${error.message}` };
    }
  },
});

export const mixin = defineMixin({ name: "uxStudio", resources, presets: { tools: { tools: [startUxBrainstorm, readUxBuild] }, default: ["tools"] } });
