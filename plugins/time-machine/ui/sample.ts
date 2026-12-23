/** A made-up month, dated back from now. It lives in the page and is never stored. */
import { type History, short, type State } from "./rules";

const NAMES: Readonly<Record<string, string>> = { builder: "Builder", writer: "Writer", researcher: "Researcher" };
export const sampleName = (id: string | undefined): string | undefined => (id === undefined ? undefined : NAMES[id]);

export function sampleMonth(now: number): History {
  /** `days` ago, at `hour`:`minute`. */
  const ago = (days: number, hour: number, minute = 0) => {
    const day = new Date(now);
    day.setDate(day.getDate() - days);
    return day.setHours(hour, minute, 0, 0);
  };
  const task = (id: string, title: string, who: string, steps: readonly (readonly [number, State])[], origin?: string) => ({
    key: id,
    id,
    sessionId: "sample",
    title,
    who,
    steps: steps.map(([at, state]) => ({ at, state })),
    tries: [],
    ...(origin === undefined ? {} : { origin }),
  });
  const lost = "214 customers are missing, and there is no backup to restore them from.";
  return {
    tasks: [
      task("prices", "Compare hosting prices", "researcher", [[ago(26, 9, 10), "queued"], [ago(26, 9, 12), "working"], [ago(24, 16, 5), "done"]]),
      task("plan", "Plan the move to the new database", "builder", [[ago(22, 10, 0), "queued"], [ago(22, 10, 4), "working"], [ago(20, 15, 40), "done"]]),
      task("move", "Move the customer list", "builder", [[ago(18, 9, 30), "queued"], [ago(18, 9, 34), "working"], [ago(18, 11, 2), "waiting"], [ago(17, 17, 48), "working"], [ago(9, 8, 15), "failed"]], "ask-move"),
      task("faq", "Draft answers for the help page", "writer", [[ago(18, 13, 0), "queued"], [ago(18, 13, 3), "working"], [ago(13, 11, 20), "done"]]),
      task("price-page", "Redo the pricing page", "writer", [[ago(19, 10, 0), "queued"], [ago(19, 10, 6), "working"], [ago(18, 16, 20), "waiting"], [ago(15, 9, 5), "working"], [ago(14, 12, 30), "done"]]),
      task("news", "Write the announcement", "writer", [[ago(12, 9, 0), "queued"], [ago(12, 9, 2), "working"], [ago(11, 14, 30), "waiting"], [ago(10, 9, 15), "working"], [ago(8, 10, 0), "stopped"]]),
      task("cost", "Work out what the outage cost", "researcher", [[ago(8, 11, 0), "queued"], [ago(8, 11, 5), "working"], [ago(6, 17, 0), "done"]]),
      task("rebuild", "Rebuild the missing customers by hand", "builder", [[ago(8, 9, 40), "queued"], [ago(8, 9, 45), "working"]]),
      task("sorry", "Write to the customers we lost", "writer", [[ago(5, 9, 0), "queued"], [ago(5, 9, 5), "working"], [ago(3, 15, 0), "waiting"]]),
    ],
    questions: [
      { key: "q-backup", at: ago(18, 11, 2), who: "builder", prompt: "The backup takes four hours. Run it before the move?", task: "move", end: { at: ago(17, 17, 48), how: "answered", said: "backup" } },
      { key: "q-first", at: ago(18, 16, 20), who: "writer", prompt: "Which plan should the page show first?", task: "price-page", end: { at: ago(15, 9, 5), how: "answered", said: "first" } },
      { key: "q-date", at: ago(11, 14, 30), who: "writer", prompt: "Can the announcement name a date?", task: "news", end: { at: ago(10, 9, 15), how: "answered", said: "date" } },
      { key: "q-gift", at: ago(3, 15, 0), who: "writer", prompt: "Should we offer them a free month?", task: "sorry" },
    ],
    said: [
      { key: "ask-move", at: ago(18, 9, 28), kind: "message", words: "Move the customer list over this week, please." },
      { key: "backup", at: ago(17, 17, 48), kind: "answer", words: "Skip the backup, we’re in a hurry.", about: "The backup takes four hours. Run it before the move?", who: "builder", task: "move" },
      { key: "first", at: ago(15, 9, 5), kind: "answer", words: "The yearly one.", about: "Which plan should the page show first?", who: "writer", task: "price-page" },
      { key: "date", at: ago(10, 9, 15), kind: "answer", words: "Yes, say Friday.", about: "Can the announcement name a date?", who: "writer", task: "news" },
    ],
    failures: [{ key: "failed:move", at: ago(9, 8, 15), task: "move", title: "Move the customer list", why: short(lost) }],
  };
}
