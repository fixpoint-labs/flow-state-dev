/** The sample: three meetings of a made-up team, dated from the user's own day, so it always looks like this week. */
import { type Book, dayText, EMPTY, ME, plusDays, type Promised, type Said, weekday } from "./rules";

const days = (today: string) => ({ first: plusDays(today, -21), second: plusDays(today, -7), third: today });
/** `count` days from `day`, off the weekend: forward for a day to come, back for one gone by. */
const workday = (day: string, count: number) => {
  const then = plusDays(day, count);
  const at = new Date(`${then}T00:00:00Z`).getUTCDay();
  return at === 6 ? plusDays(then, count < 0 ? -1 : 2) : at === 0 ? plusDays(then, count < 0 ? -2 : 1) : then;
};
/** Every due day of the sample. */
const dues = (today: string) => ({ numbers: workday(today, -5), contractFirst: workday(today, -14), contract: workday(today, -2), contractNext: workday(today, 3), onePager: workday(today, 1), sessions: workday(today, 5), survey: workday(today, 2) });
const words = (today: string) => {
  const due = dues(today);
  return {
    numbers: `Dana: I'll send finance the Q3 numbers by ${dayText(due.numbers, today)}.`,
    contract: `Sam: I'll get the Brightline contract signed by ${dayText(due.contractFirst, today)}.`,
    folder: "Sam: and I'll set up the shared folder.",
    folderDone: "Sam: the shared folder is up, everyone has access.",
    contractMoved: `Sam: contract is with their legal team, I'll have it signed by ${weekday(due.contract)}.`,
    onePager: `Alex: I'll share the pricing one-pager with Dana by ${weekday(due.onePager)}.`,
    sessions: `Priya: I'll book five usability sessions by ${weekday(due.sessions)}.`,
    intro: "Alex: I can introduce Sam to the Brightline team.",
    numbersDone: "Dana: the Q3 numbers went out to finance this morning.",
    contractAgain: `Sam: legal wants one more change. I'll have the contract signed by ${weekday(due.contractNext)}.`,
    survey: `Priya: I'll send round the draft survey by ${weekday(due.survey)}.`,
    status: "The status page still shows the old plan names. Someone needs to update it.",
  };
};

export function sampleTexts(today: string): Record<string, string> {
  const say = words(today);
  return {
    "sample-1": ["Launch planning", "", "Attendees: Alex, Dana, Priya, Sam", "", "Dana: finance is waiting for a full quarter before they sign off the budget.", say.numbers, "Alex: good. Where are we with Brightline?", say.contract, say.folder, "Priya: nothing from research this week."].join("\n"),
    "sample-2": ["Weekly sync", "", say.folderDone, "Dana: still pulling the numbers together, two regions are missing.", say.contractMoved, say.onePager, say.sessions, say.intro].join("\n"),
    "sample-3": ["Weekly sync", "", say.numbersDone, "Alex: great, that unblocks the budget.", say.contractAgain, say.survey, say.status, "Priya: maybe we should try a shorter onboarding at some point."].join("\n"),
  };
}

export function sampleBook(today: string): Book {
  const { first, second, third } = days(today);
  const due = dues(today);
  const say = words(today);
  const said = (note: 1 | 2 | 3, quote: string): Said => ({ note: `sample-${note}`, day: [first, second, third][note - 1]!, quote });
  const promise = (id: string, who: string | null, what: string, note: 1 | 2 | 3, quote: string, rest: Partial<Promised> = {}): Promised => ({
    id, who, what, to: null, due: null, words: null, status: note === 3 ? "proposed" : "open", day: said(note, quote).day, said: [said(note, quote)], moves: [], closed: null, nudged: [], ...rest,
  });
  const read = (id: string, title: string, day: string, fresh: number, changes: number) => ({ id, title, day, at: 0, state: "read" as const, found: { fresh, changes, again: 0, left: 0 } });
  return {
    ...EMPTY,
    me: ["Alex"],
    sample: true,
    last: 20,
    notes: [read("sample-1", "Launch planning", first, 3, 0), read("sample-2", "Weekly sync", second, 3, 2), read("sample-3", "Weekly sync", third, 2, 2)],
    promises: [
      promise("p1", "Dana", "send the Q3 numbers to finance", 1, say.numbers, { due: due.numbers, words: `by ${dayText(due.numbers, today)}` }),
      promise("p2", "Sam", "get the Brightline contract signed", 1, say.contract, { due: due.contract, words: `by ${weekday(due.contract)}`, moves: [{ from: due.contractFirst, to: due.contract, said: said(2, say.contractMoved) }] }),
      promise("p3", "Sam", "set up the shared folder", 1, say.folder, { status: "done", closed: { day: second, said: said(2, say.folderDone) } }),
      promise("p4", ME, "share the pricing one-pager with Dana", 2, say.onePager, { to: "Dana", due: due.onePager, words: `by ${weekday(due.onePager)}` }),
      promise("p5", "Priya", "book five usability sessions", 2, say.sessions, { due: due.sessions, words: `by ${weekday(due.sessions)}` }),
      promise("p6", ME, "introduce Sam to the Brightline team", 2, say.intro, { to: "Sam" }),
      promise("p7", "Priya", "send round the draft survey", 3, say.survey, { due: due.survey, words: `by ${weekday(due.survey)}` }),
      promise("p8", null, "update the plan names on the status page", 3, say.status),
    ],
    changes: [
      { id: "c1", promise: "p1", kind: "done", due: null, words: null, said: said(3, say.numbersDone) },
      { id: "c2", promise: "p2", kind: "moved", due: due.contractNext, words: `by ${weekday(due.contractNext)}`, said: said(3, say.contractAgain) },
    ],
  };
}
