/** What the checker can do: read the jobs on the list, and sign one off. It can't add, start or change a job: that is the user's. */
import { defineMixin, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { LONGEST, type JobList, wordCount } from "../ui/rules";
import { editList, readList, resources } from "./store";

const answer = z.object({ said: z.string() });

/** The list as the checker reads it. */
function listInWords(list: JobList): string {
  if (list.jobs.length === 0) return "There are no jobs on the list.";
  return [
    list.startedAt === null ? "The jobs haven't been started." : "The jobs have been started.",
    ...list.jobs.map((job) => {
      const state = job.settled ? "marked done by the user" : job.signed !== null ? `signed off as ${job.signed.as}: ${job.signed.line}` : job.ending !== null ? `finished (${job.ending.how}, ${wordCount(job.ending.said)} words), not signed off` : job.taskId !== null ? "still open" : "not handed over";
      return `- ${job.toName}, task ${job.taskId ?? "none"}, ${state}. The job: ${JSON.stringify(job.text)}`;
    }),
  ].join("\n");
}

const readJobList = handler({
  name: "readJobList",
  description: "Read the jobs on the user's job list: what was wanted, who has it, its task's id, where it stands and how many words the answer has.",
  inputSchema: z.object({}),
  outputSchema: answer,
  resources,
  execute: (_input, ctx) => ({ said: listInWords(readList(ctx)) }),
});

const signOffJob = handler({
  name: "signOffJob",
  description: "Sign off one job on the list once its task has ended. Say whether the job the user asked for is done, blocked, or needs the user, with one line for the list and the words of the answer that show it.",
  inputSchema: z.object({
    task: z.string().describe("The id of the task that ended."),
    as: z.enum(["done", "blocked", "needs"]).describe("done: the answer holds what was asked for. blocked: it doesn't, and says why not. needs: the user has to answer one question before it can go on."),
    line: z.string().describe(`One plain line for the list, at most ${LONGEST.line} characters: the result, what stopped it, or the question to the user.`),
    quote: z.string().describe(`The words of the answer that show it, copied exactly from the teammate's answer: one passage of at most ${LONGEST.quote} characters. Empty when the task failed.`),
  }),
  outputSchema: answer,
  resources,
  execute: async (input, ctx) => {
    const { refused } = await editList(ctx, { do: "sign", taskId: input.task, as: input.as, line: input.line, quote: input.quote });
    return { said: refused === undefined ? "It's on the list." : `Not signed. ${refused}` };
  },
});

export const mixin = defineMixin({
  name: "nightShift",
  resources,
  presets: { tools: { tools: [readJobList, signOffJob] }, default: ["tools"] },
});
