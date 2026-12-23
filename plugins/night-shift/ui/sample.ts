/** Finished jobs to look at before there are any. They live on the screen only: nothing is stored and nobody is asked. */
import type { Job, JobList, Verdict } from "./rules";

const START = new Date(2026, 0, 5, 17, 40).getTime();
const MINUTE = 60_000;
const job = (id: string, toName: string, text: string, as: Verdict, line: string, quote: string, after: number, said: string): Job => ({ id, text, to: id, toName, codeWith: null, turn: 1, next: "", handedAt: null, taskId: id, refused: null, ending: { how: "completed", said, at: START + after * MINUTE }, signed: { as, line, quote }, settled: false, before: null });

export const SAMPLE: JobList = {
  startedAt: START,
  version: 0,
  jobs: [
    job("s1", "Writer", "Draft the note to customers about the new prices", "needs", "Should customers from before May keep the old price?", "I left the second paragraph open, because the plan doesn't say what happens to existing customers.", 6, "The note is drafted. I left the second paragraph open, because the plan doesn't say what happens to existing customers."),
    job("s2", "Researcher", "List the complaints in last week's support export", "blocked", "The export file isn't in the folder.", "I looked for support-export.csv and there is no file by that name.", 2, "I couldn't do this. I looked for support-export.csv and there is no file by that name."),
    job("s3", "Researcher", "Compare the three hosting options for the new site", "done", "Option B fits best: same speed, about half the price.", "Option B loads as fast as A in all three regions and costs about half as much per month.", 14, "Take option B. Option B loads as fast as A in all three regions and costs about half as much per month. Option C is cheaper still, but slower outside Europe."),
  ],
};
