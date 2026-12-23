/** A morning to look at before there is one. It lives on the screen only: nothing is stored and nobody is asked. */
import type { Job, Night, Verdict } from "./rules";

const START = new Date(2026, 0, 5, 18, 4).getTime();
const HOUR = 3_600_000;
const job = (id: string, toName: string, text: string, as: Verdict, line: string, after: number, said: string): Job => ({ id, text, to: id, toName, codeWith: null, turn: 1, next: "", handedAt: null, taskId: id, refused: null, ending: { how: "completed", said, at: START + after * HOUR }, signed: { as, line } });

export const SAMPLE: Night = {
  startedAt: START,
  version: 0,
  jobs: [
    job("s1", "Writer", "Draft the note to customers about the new prices", "needs", "Should customers from before May keep the old price?", 1.2, ""),
    job("s2", "Coder (Codex)", "Update the test tools to the latest version", "blocked", "The new version needs a newer Node than this project uses.", 4.6, ""),
    job("s3", "Researcher", "Compare the three hosting options for the new site", "done", "The middle option fits best: same speed, about half the price.", 11.6, ""),
  ],
};
