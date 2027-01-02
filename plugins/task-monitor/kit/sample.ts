/** A made-up fortnight, so the page can be judged before there is anything real on it. */
import { type Case, DAY, EMPTY, type Filed, type Signal, type State } from "../ui/rules";

const HOUR = DAY / 24;
export function SAMPLE(now: number): State {
  const worker = "teammates.chief-of-staff";
  const spot = (ago: number, rule: Signal["rule"], area: Signal["area"], title: string, detail: string, n: number): Signal => ({ key: `sample:${n}`, rule, area, at: now - ago, sessionId: "sample", worker, turn: "", taskId: `sample-${n}`, title, detail });
  const signals = [
    spot(3 * HOUR, "repeat", "repeats", "The launch is on Thursday the 14th.", "A task ended, and it repeated the answer to your earlier message.", 1),
    spot(5 * HOUR, "reviewed", "unneeded", "Assess whether a changelog fits", "You asked what it thinks, and it had already answered in its reply.", 2),
    spot(DAY + HOUR, "question", "closing", "Which coding agent should make the README change?", "It still waits in your Inbox, 4 messages later. It isn't a task, so asking what is open doesn't show it.", 3),
    spot(2 * DAY, "slow", "late", "Compare three email providers", "It ended, and was mentioned 47 minutes later, after 6 messages from you.", 4),
    spot(3 * DAY, "duplicate", "unneeded", "Draft the pricing FAQ", 'Very close to "Write the FAQ for pricing", filed 2 hours before.', 5),
    spot(6 * DAY, "failed", "closing", "Check the staging logs", "It failed and nothing followed it up. A failed task can't be cancelled or marked done, so it stays listed.", 6),
    spot(9 * DAY, "repeat", "repeats", "Yes, both invoices went out.", "A task ended, and it repeated the answer to your earlier message.", 7),
    spot(11 * DAY, "slow", "late", "Summarize the partner call", "It ended, and was mentioned 2 hours later, after 3 messages from you.", 8),
  ];
  const task = (ago: number, n: number, title: string, after: string, status = "done"): Filed => ({ taskId: `sample-${n}`, sessionId: "sample", worker, at: now - ago, title, goal: "", after, said: "", status });
  const at = now - 5 * HOUR;
  const found: Case = {
    id: "sample-case", at, since: at, area: "unneeded", note: "I only wanted its opinion.", sessionId: "sample", worker, turn: "", taskId: "sample-2", title: "Assess whether a changelog fits", state: "found", problem: "", settled: false, by: "look", handed: [],
    finding: {
      summary: "You asked for an opinion, and it gave one. It also filed research nobody needed, because its instructions tell it to file a task for every fact.",
      steps: [
        { at: at - 60_000, who: "You", quote: "Is it a good idea to keep a changelog in this project? What do you think?", says: "A question about its opinion, not a request for work.", wrong: false },
        { at: at - 57_000, who: "Tool createTask", quote: "[Assess whether a changelog fits] Inspect the project for existing changelog, release notes and versioning.", says: "It filed research before it answered.", wrong: true },
        { at: at - 55_000, who: "Teammate", quote: "Yes, I'd keep one, focused on what changed for users. I've started a task to check the project.", says: "The answer didn't wait for the task or need it.", wrong: false },
      ],
      cause: "instructions",
      why: "Its instructions say that a fact or a lookup is always a teammate's work and so a task. Nothing says that an opinion can be answered directly.",
      sure: "high",
      rule: "When I ask what you think or for advice, answer from what you know. File a task only if I ask for research or a change, and offer it in one line if you think it would help.",
      change: "",
      files: [],
    },
  };
  return { ...EMPTY, sample: true, signals, cases: [found], filed: [task(5 * HOUR, 2, "Assess whether a changelog fits", "Is it a good idea to keep a changelog in this project? What do you think?"), task(2 * DAY, 4, "Compare three email providers", "Compare Postmark, Resend and SES for our volume."), task(3 * DAY, 5, "Draft the pricing FAQ", "We need that FAQ."), task(6 * DAY, 6, "Check the staging logs", "Something is off on staging, have a look.", "failed")], reviews: { "sample-2": { needed: "no", why: "You asked for an opinion, and the reply gave one." }, "sample-4": { needed: "yes", why: "You asked for the comparison." } }, lookedAt: 0, seenAt: 0 };
}
