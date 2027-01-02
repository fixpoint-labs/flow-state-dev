/** A made-up month, dated back from now. It lives in the page and is never stored. */
import type { History, State, Task } from "./rules";

const NAMES: Readonly<Record<string, string>> = { builder: "Builder", writer: "Writer", researcher: "Researcher" };
export const sampleName = (id: string | undefined): string | undefined => (id === undefined ? undefined : NAMES[id]);

export function sampleMonth(now: number): History {
  /** `days` ago, at `hour`:`minute`. */
  const ago = (days: number, hour: number, minute = 0) => {
    const day = new Date(now);
    day.setDate(day.getDate() - days);
    return day.setHours(hour, minute, 0, 0);
  };
  const task = (id: string, title: string, who: string, steps: readonly (readonly [number, State])[], more: Pick<Task, "origin" | "cancels"> = {}) => ({
    key: id,
    id,
    sessionId: "sample",
    title,
    who,
    steps: steps.map(([at, state]) => ({ at, state })),
    tries: [],
    ...more,
  });
  return {
    tasks: [
      task("hosting", "Compare database hosting prices", "researcher", [[ago(26, 9, 10), "queued"], [ago(26, 9, 12), "working"], [ago(25, 14, 0), "waiting"], [ago(25, 16, 30), "working"], [ago(24, 16, 5), "done"]]),
      task("plan", "Plan the move to the new database", "builder", [[ago(20, 10, 0), "queued"], [ago(20, 10, 4), "working"], [ago(18, 15, 40), "done"]]),
      task("move", "Move the customer list", "builder", [[ago(12, 9, 30), "queued"], [ago(12, 9, 34), "working"], [ago(12, 11, 2), "waiting"], [ago(11, 17, 48), "working"], [ago(3, 8, 15), "failed"]], { origin: "ask-move" }),
      task("pricing", "Rewrite the pricing page", "writer", [[ago(9, 10, 0), "queued"], [ago(9, 10, 6), "working"], [ago(6, 16, 20), "waiting"], [ago(5, 9, 5), "working"], [ago(4, 12, 30), "done"]]),
      task("faq", "Draft the billing help article", "writer", [[ago(8, 13, 0), "queued"], [ago(8, 13, 3), "working"], [ago(5, 11, 20), "done"]]),
      task("churn", "Find out why trials don’t convert", "researcher", [[ago(7, 9, 0), "queued"], [ago(7, 9, 4), "working"], [ago(1, 16, 10), "done"]]),
      task("news", "Announce the new database", "writer", [[ago(6, 9, 0), "queued"], [ago(6, 9, 2), "working"], [ago(3, 10, 0), "stopped"]], { cancels: [{ at: ago(3, 10, 0), by: "you", why: "Not until the customer list is right." }] }),
      task("rebuild", "Restore the missing customers", "builder", [[ago(3, 9, 40), "queued"], [ago(3, 9, 45), "working"], [ago(2, 11, 30), "waiting"], [ago(2, 13, 5), "working"]]),
      task("sorry", "Write to the affected customers", "writer", [[ago(2, 9, 0), "queued"], [ago(2, 9, 5), "working"], [ago(1, 15, 0), "waiting"]]),
      task("onboarding", "Shorten the sign-up form", "builder", [[ago(1, 16, 40), "queued"], [ago(1, 16, 44), "working"]]),
    ],
    questions: [
      { key: "q-host", at: ago(25, 14, 0), who: "researcher", prompt: "Is a single region enough for now?", task: "hosting", end: { at: ago(25, 16, 30), how: "answered", said: "region" } },
      { key: "q-backup", at: ago(12, 11, 2), who: "builder", prompt: "The backup takes four hours. Run it before the move?", task: "move", end: { at: ago(11, 17, 48), how: "answered", said: "backup" } },
      { key: "q-first", at: ago(6, 16, 20), who: "writer", prompt: "Which plan should the page show first?", task: "pricing", end: { at: ago(5, 9, 5), how: "answered", said: "first" } },
      { key: "q-source", at: ago(2, 11, 30), who: "builder", prompt: "Rebuild the missing customers from invoices or from the email list?", task: "rebuild", end: { at: ago(2, 13, 5), how: "answered", said: "source" } },
      { key: "q-gift", at: ago(1, 15, 0), who: "writer", prompt: "Should we offer them a free month?", task: "sorry" },
    ],
    said: [
      { key: "region", at: ago(25, 16, 30), kind: "answer", words: "Yes, one region until we pass 10,000 customers.", about: "Is a single region enough for now?", who: "researcher", task: "hosting" },
      { key: "ask-move", at: ago(12, 9, 28), kind: "message", words: "Move the customer list over this week, please." },
      { key: "backup", at: ago(11, 17, 48), kind: "answer", words: "Skip the backup, we’re in a hurry.", about: "The backup takes four hours. Run it before the move?", who: "builder", task: "move" },
      { key: "first", at: ago(5, 9, 5), kind: "answer", words: "The yearly plan.", about: "Which plan should the page show first?", who: "writer", task: "pricing" },
      { key: "source", at: ago(2, 13, 5), kind: "answer", words: "From invoices. The email list is out of date.", about: "Rebuild the missing customers from invoices or from the email list?", who: "builder", task: "rebuild" },
    ],
    failures: [{ key: "failed:move", at: ago(3, 8, 15), task: "move", title: "Move the customer list", why: "214 customers are missing, and there is no backup to restore them from." }],
  };
}
