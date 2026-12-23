/** What Owl can do: read tonight's jobs, and sign one off. It can't add, start or change a job: that is the user's. */
import { defineMixin, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { LONGEST, type Night } from "../ui/rules";
import { editNight, readNight, resources } from "./store";

const answer = z.object({ said: z.string() });

/** The night as Owl reads it. */
function nightInWords(night: Night): string {
  if (night.jobs.length === 0) return "The tray is empty.";
  return [
    night.startedAt === null ? "The night hasn't started." : "The night has started.",
    ...night.jobs.map((job) => {
      const state = job.signed !== null ? `signed off as ${job.signed.as}: ${job.signed.line}` : job.ending !== null ? `finished (${job.ending.how}), not signed off` : job.taskId !== null ? "still open" : "not handed over";
      return `- ${job.toName}, task ${job.taskId ?? "none"}, ${state}. The job: ${JSON.stringify(job.text)}`;
    }),
  ].join("\n");
}

const readNightJobs = handler({
  name: "readNightJobs",
  description: "Read tonight's jobs on the Night Shift card: what was wanted, who has it, its task's id and where it stands.",
  inputSchema: z.object({}),
  outputSchema: answer,
  resources,
  execute: (_input, ctx) => ({ said: nightInWords(readNight(ctx)) }),
});

const signOffNightJob = handler({
  name: "signOffNightJob",
  description: "Sign off one of tonight's jobs once its task has ended. Say whether the job the user asked for is done, blocked, or needs the user, with one line for the morning card.",
  inputSchema: z.object({
    task: z.string().describe("The id of the task that ended."),
    as: z.enum(["done", "blocked", "needs"]).describe("done: the answer holds what was asked for. blocked: it doesn't, and says why not. needs: the user has to answer one question before it can go on."),
    line: z.string().describe(`One plain line for the card, at most ${LONGEST.line} characters: the result, what stopped it, or the question to the user.`),
  }),
  outputSchema: answer,
  resources,
  execute: async (input, ctx) => {
    const { refused } = await editNight(ctx, { do: "sign", taskId: input.task, as: input.as, line: input.line });
    return { said: refused === undefined ? "It's on the card." : `Not signed. ${refused}` };
  },
});

export const mixin = defineMixin({
  name: "nightShift",
  resources,
  presets: { tools: { tools: [readNightJobs, signOffNightJob] }, default: ["tools"] },
});
