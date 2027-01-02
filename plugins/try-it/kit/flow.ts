/** What the section reads, `now`, and its three presses: `save` how the project starts, `start` a branch, `stop` it. No teammate has a tool for them. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { checked, Refused } from "../ui/rules";
import { commitOf, guessFor, projectFolder } from "./project";
import { currentRun, start, stop } from "./runner";
import { keepSetup, readSetup, resources, setupSchema } from "./store";

const commit = z.object({ sha: z.string(), subject: z.string() });
const run = commit.extend({
  taskId: z.string(),
  branch: z.string(),
  step: z.enum(["copying", "installing", "starting", "running", "failed"]),
  log: z.string(),
  pages: z.array(z.object({ port: z.number(), on: z.array(z.string()) })),
  problem: z.string().nullable(),
  at: z.number(),
});
const branch = z.string().min(1).max(300);
const answer = z.object({ refused: z.string().optional() });

/** Do `work`; a refusal comes back in words. */
const inWords = async (work: () => Promise<unknown>): Promise<{ refused?: string }> => {
  try {
    await work();
    return {};
  } catch (error) {
    if (error instanceof Refused) return { refused: error.message };
    throw error;
  }
};

/** Who asks, as the server knows them: the key their setup is kept under, one for each user in each organization. */
const userOf = (ctx: BlockContext): string => ctx.user.identity.id;

const now = defineView({
  scope: "user",
  description: "How the open project starts, the newest commit of a branch, and the app being tried, if one is.",
  block: handler({
    name: "try-it-now",
    inputSchema: z.object({ branch }),
    outputSchema: z.object({ refused: z.string().optional(), setup: setupSchema.nullable(), guess: setupSchema, commit: commit.nullable(), run: run.nullable() }),
    resources,
    execute: async (input, ctx) => {
      const none = { install: "", start: "", files: [] };
      try {
        const folder = await projectFolder(ctx);
        const setup = readSetup(ctx, folder);
        const current = currentRun(userOf(ctx), folder);
        return {
          setup,
          guess: setup === null ? await guessFor(folder) : none,
          commit: await commitOf(folder, input.branch),
          run: current && { ...current, pages: current.pages.map(({ port, on }) => ({ port, on: [...on] })) },
        };
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { refused: error.message, setup: null, guess: none, commit: null, run: null };
      }
    },
  }),
});

const save = handler({
  name: "try-it-save",
  inputSchema: setupSchema,
  outputSchema: answer,
  resources,
  execute: (input, ctx) => inWords(async () => keepSetup(ctx, await projectFolder(ctx), checked(input))),
});

/** One press at a time: two at once would each find nothing running and start an app nobody can stop. */
let last: Promise<unknown> = Promise.resolve();
const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
  const next = last.then(work);
  last = next.catch(() => undefined);
  return next;
};

const startInput = z.object({ taskId: z.string().min(1).max(200), branch, /** The commit the user saw. */ sha: z.string().max(64) });
const startIt = handler({
  name: "try-it-start",
  inputSchema: startInput,
  outputSchema: answer,
  resources,
  execute: (input, ctx) =>
    inWords(() =>
      inTurn(async () => {
        const folder = await projectFolder(ctx);
        const setup = readSetup(ctx, folder);
        if (setup === null) throw new Refused("Say how this project starts first.");
        const found = await commitOf(folder, input.branch);
        if (found === null) throw new Refused("That branch isn’t in your project any more.");
        if (found.sha !== input.sha) throw new Refused("The branch has a newer commit now. Have a look, and press again.");
        await start(userOf(ctx), { folder, taskId: input.taskId, branch: input.branch }, found, setup);
      }),
    ),
});
const stopIt = handler({ name: "try-it-stop", inputSchema: z.object({}), outputSchema: answer, execute: (_input, ctx) => inWords(() => inTurn(() => stop(userOf(ctx)))) });

export const createFlow = () =>
  defineFlow({
    kind: "try-it",
    actions: { save: { inputSchema: setupSchema, block: save }, start: { inputSchema: startInput, block: startIt }, stop: { inputSchema: z.object({}), block: stopIt } },
    views: { now },
  })({ id: "try-it" });
