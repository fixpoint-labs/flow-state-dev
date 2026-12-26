/** Dates and records in the words a user reads. */
import { type Fact, type Kept, type Report, shift, startOf } from "./rules";

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, options);
const DAY = format({ weekday: "short", day: "numeric", month: "short" });
const LONG = format({ day: "numeric", month: "long" });
const CLOCK = format({ hour: "numeric", minute: "2-digit" });
export const day = (at: number): string => DAY.format(at);
export const moment = (at: number): string => `${day(at)}, ${CLOCK.format(at)}`;

/** "This week", "Last week", or the week's Monday. */
export function weekName(week: string, current: string): string {
  if (week === current) return "This week";
  if (week === shift(current, -1)) return "Last week";
  return `Week of ${LONG.format(startOf(week))}`;
}
/** "15 December to 19 December": the working days, whatever else the report covers. */
export function weekDates(week: string): string {
  const friday = new Date(startOf(week));
  friday.setDate(friday.getDate() + 4);
  return `${LONG.format(startOf(week))} to ${LONG.format(friday)}`;
}
export const titleOf = (report: Pick<Report, "week">): string => `Weekly report, ${weekDates(report.week)}`;

const VERB: Readonly<Record<Fact["kind"], string>> = { done: "Finished", failed: "Failed", decided: "You answered", waiting: "Open since", reply: "You kept this" };
export const happened = (fact: Fact): string => `${VERB[fact.kind]} ${day(fact.at)}${fact.times > 1 ? `, ${fact.times} times` : ""}`;

export const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;
/** What is on record, counted: "8 finished tasks, 1 failed, 2 open questions". */
export function counted(facts: readonly Fact[]): string {
  const n = (kind: Fact["kind"]) => facts.filter((fact) => fact.kind === kind).length;
  const parts = [
    n("done") === 0 ? "" : many(n("done"), "finished task"),
    n("failed") === 0 ? "" : many(n("failed"), "failed task"),
    n("decided") === 0 ? "" : many(n("decided"), "answer you gave", "answers you gave"),
    n("waiting") === 0 ? "" : many(n("waiting"), "open question"),
    n("reply") === 0 ? "" : many(n("reply"), "reply you kept", "replies you kept"),
  ].filter((part) => part !== "");
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;
}

/** The sidebar's second line. */
export function standing(kept: readonly Kept[], week: string, now: number): string {
  const report = kept.find((one) => one.week === week);
  if (report?.status === "approved") return "Approved";
  const due = new Date(now).getDay() === 5;
  if (report?.status === "draft") return due ? "Due today, in draft" : `Draft, ${many(report.lines, "line")}`;
  return due ? "Due today" : "Not started";
}
