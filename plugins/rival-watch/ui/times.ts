/** Times as a person says them. */
const start = (at: number) => new Date(at).setHours(0, 0, 0, 0);
/** Whole days between the day of `at` and today. */
const daysAgo = (at: number, now: number) => Math.round((start(now) - start(at)) / 86_400_000);
const format = (at: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, options).format(at);

export const clockTime = (at: number): string => format(at, { hour: "2-digit", minute: "2-digit" });
/** "this morning", "yesterday", "on Tuesday", "on 3 October". */
export function whenOf(at: number, now = Date.now()): string {
  const days = daysAgo(at, now);
  const hour = new Date(at).getHours();
  if (days <= 0) return hour < 12 && new Date(now).getHours() >= 5 ? "this morning" : "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `on ${format(at, { weekday: "long" })}`;
  return `on ${dateOf(at, now)}`;
}
export const dateOf = (at: number, now = Date.now()): string => format(at, { day: "numeric", month: "short", ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
/** A stamp in the middle of a sentence. */
export const inLine = (stamp: string): string => stamp.replace(/^[TY](?=oday|esterday)/, (letter) => letter.toLowerCase());
/** "Today, 08:00", for a label. */
export function stampOf(at: number, now = Date.now()): string {
  const days = daysAgo(at, now);
  return `${days <= 0 ? "Today" : days === 1 ? "Yesterday" : dateOf(at, now)}, ${clockTime(at)}`;
}
