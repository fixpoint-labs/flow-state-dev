/** When things were said, and where a chat says so: at the start of a day, and where a minute or more passed since the line before. */

const MINUTE = 60_000;

/** What stands at a line: the day it starts, and whether its time is in sight. */
export interface When {
  readonly day?: string;
  readonly timed: boolean;
}

/** *Today*, *Yesterday*, else the date, as in every conversation in Workstation. */
function dayOf(at: number, now: number): string {
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const day = new Date(at).toDateString();
  return day === new Date(now).toDateString() ? "Today" : day === yesterday.toDateString() ? "Yesterday" : new Date(at).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

/** For each line in order, by when it was said. */
export function whens(times: readonly number[], now: number = Date.now()): readonly When[] {
  return times.map((at, i) => {
    const before = times[i - 1];
    const starts = before === undefined || new Date(before).toDateString() !== new Date(at).toDateString();
    return { ...(starts ? { day: dayOf(at, now) } : {}), timed: starts || at - before >= MINUTE };
  });
}
