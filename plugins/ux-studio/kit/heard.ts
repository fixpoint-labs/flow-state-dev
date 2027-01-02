/** Hears a set's task end on the server, so its pictures are ready with no window open. */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { keyIn } from "../ui/rules";
import { resources } from "./store";
import { type Ending, settle } from "./studio";

const settled = z.object({
  notice: z.object({ ending: z.string(), output: z.unknown().optional(), error: z.string().optional() }).passthrough(),
  task: z.object({ goal: z.string().default("") }).passthrough(),
}).passthrough();

/** Where a coding run worked: it says so in its output. A teammate's answer has none. */
const worked = z.object({ path: z.string().min(1) }).passthrough();

export const endingOf = (how: string, output: unknown, error: string | undefined): Ending => {
  if (how === "cancelled") return { failed: "It was stopped." };
  const at = worked.safeParse(output);
  if (how === "completed") return at.success ? { checkout: at.data.path } : { failed: "Whoever took the task isn't a coding agent, so nothing was drawn." };
  return { failed: error ?? "The coding agent failed." };
};

export const hearEnding = handler({
  name: "ux-studio-hear-ending",
  inputSchema: settled,
  outputSchema: z.void(),
  resources,
  execute: async ({ notice, task }, ctx) => {
    const key = keyIn(task.goal);
    // Anybody else's task, or one that is about to run again.
    if (key === undefined || !["completed", "errored", "cancelled"].includes(notice.ending)) return;
    await settle(ctx, key, endingOf(notice.ending, notice.output, notice.error));
  },
});
