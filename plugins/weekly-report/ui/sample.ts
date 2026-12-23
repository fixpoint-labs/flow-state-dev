/** A made-up week, dated from now. It lives in the page and is never stored. */
import type { History, State } from "./history";
import { begin, factsOf, type Report, type Said, shift, startOf } from "./rules";

const NAMES: Readonly<Record<string, string>> = { builder: "Builder", writer: "Writer", researcher: "Researcher" };
export const sampleName = (id: string | null): string | undefined => (id === null ? undefined : NAMES[id]);

export interface Sample {
  readonly history: History;
  readonly report: Report;
  /** The Friday afternoon it plays on. */
  readonly now: number;
}

export function sampleWeek(week: string): Sample {
  /** `day` 0 is that week's Monday. */
  const on = (day: number, hour: number, minute = 0) => {
    const at = new Date(startOf(week));
    at.setDate(at.getDate() + day);
    return at.setHours(hour, minute, 0, 0);
  };
  const task = (id: string, title: string, who: string, result: string | undefined, ...steps: readonly (readonly [number, State])[]) => ({ key: id, id, sessionId: "sample", title, who, steps: steps.map(([at, state]) => ({ at, state })), tries: [], ...(result === undefined ? {} : { result }) });
  const why = "The export stops at 10,000 rows, and there are 14,200 customers.";
  const history: History = {
    tasks: [
      task("pricing", "Publish the new pricing page", "writer", "The page is live. The yearly plan comes first, as you decided.", [on(-5, 10), "working"], [on(1, 15, 20), "done"]),
      task("move", "Move the customer list to the new database", "builder", undefined, [on(-18, 9), "working"], [on(2, 11, 5), "failed"]),
      task("hosting", "Compare hosting prices", "researcher", "Three plans fit. The smallest covers this year’s traffic and costs $40 a month, against $95 today.", [on(0, 9), "working"], [on(0, 16, 40), "done"]),
      task("faq", "Write answers for the ten most common support questions", "writer", "All ten are drafted. Number 7, on refunds, needs the policy, which I couldn’t find.", [on(1, 9), "working"], [on(3, 12, 10), "done"]),
      task("signup", "Fix the sign-up form on small phones", "builder", "Fixed. The button was hidden under the keyboard on screens under 360 pixels.", [on(2, 13), "working"], [on(3, 17, 30), "done"]),
      task("folder", "List the files in the assets folder", "builder", "There are 48 files.", [on(3, 9), "working"], [on(3, 9, 1), "done"]),
      task("news", "Write the launch announcement", "writer", undefined, [on(4, 9), "working"], [on(4, 11), "waiting"]),
    ],
    questions: [{ key: "q-date", at: on(4, 11), who: "writer", prompt: "Can the announcement name the 14th as the launch day?", task: "news" }],
    said: [{ key: "a-export", at: on(2, 14), kind: "answer", words: "Move them in two halves, and tell support first.", about: "The export has a limit. Split the move or wait for a fix?", who: "builder", task: "move" }],
    failures: [{ key: "f-move", at: on(2, 11, 5), task: "move", title: "Move the customer list to the new database", why }],
  };
  const said: readonly Said[] = [
    { key: "task:hosting", text: "Compared hosting prices; the smallest plan that fits costs $40 a month against $95 today", quote: "The smallest covers this year’s traffic and costs $40 a month, against $95 today", doubt: false, worth: true },
    { key: "task:faq", text: "Drafted answers to the ten most common support questions", quote: "Number 7, on refunds, needs the policy, which I couldn’t find", doubt: true, worth: true },
    { key: "task:signup", text: "Fixed the sign-up form on small phones", quote: "The button was hidden under the keyboard", doubt: false, worth: true },
    { key: "task:folder", text: "Listed the asset files", quote: "There are 48 files", doubt: false, worth: false },
    { key: "said:a-export", text: "Customers move to the new database in two halves, with support told first", quote: "Move them in two halves, and tell support first", doubt: false, worth: true },
    { key: "ask:q-date", text: "Can the launch announcement name the 14th?", quote: "Can the announcement name the 14th as the launch day", doubt: false, worth: true },
  ];
  const last: Report = {
    week: shift(week, -1),
    status: "approved",
    from: on(-7, 0),
    until: on(-3, 16),
    lines: [],
    past: [],
    next: [
      { id: "p-pricing", text: "Publish the new pricing page", task: { sessionId: "sample", taskId: "pricing", title: "Publish the new pricing page" }, first: shift(week, -1) },
      { id: "p-move", text: "Move all customers to the new database", task: { sessionId: "sample", taskId: "move", title: "Move the customer list to the new database" }, first: shift(week, -3) },
      { id: "p-hire", text: "Agree a start date with the support contractor", task: null, first: shift(week, -1) },
    ],
    checks: [],
    wording: "model",
    version: 1,
  };
  const now = on(4, 16);
  const facts = factsOf(history, last.until, now);
  return { history, now, report: begin({ week, from: last.until, until: now, facts, said, last, old: null }, now) };
}
