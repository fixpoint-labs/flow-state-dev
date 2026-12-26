/** The sample: a small spec with a line of every color, and two that go grey together. Its files don't exist, and it is never stored. */
import { type Check, type Line, type Seen, type Spec, type Tasks } from "./rules";

const HOUR = 3_600_000;
const now = Date.now();
const TEXT = {
  who: "Anyone can export their own orders as a CSV file.",
  limit: "An export holds at most 10,000 rows.",
  speed: "A full export finishes in under 10 seconds.",
  zone: "Dates are shown in the reader’s own time zone.",
  excel: "The file opens in Excel without a warning.",
  delete: "Exports are deleted after 7 days.",
};
type Id = keyof typeof TEXT;
const check = (line: Id, hours: number, path: string, quote: string, note: string, leaned: Check["leaned"] = {}): Check => ({
  id: `sample-${line}`, says: "yes", by: path === "" ? "You" : "Spec Checker", at: now - hours * HOUR, note, path, quote, words: TEXT[line], leaned, whileGone: false,
});
const line = (id: Id, checks: Check[], more: Partial<Line> = {}): Line => ({ id, text: TEXT[id], leans: [], checks, job: null, ...more });

const spec: Spec = {
  title: "Exporting orders",
  version: 1,
  removed: [],
  lines: [
    line("who", [check("who", 50, "src/export/route.ts", "orders.where({ owner: reader.id })", "The export only reads orders that belong to whoever is signed in.")]),
    line("limit", [check("limit", 49, "src/export/limits.ts", "MAX_ROWS = 10_000", "Every export stops at this number.")]),
    line("speed", [check("speed", 49, "bench/export.txt", "10,000 rows in 8.2 s", "The last timed run of a full export.", { limit: TEXT.limit })], { leans: ["limit"] }),
    line("zone", [check("zone", 48, "src/export/dates.ts", "timeZone: reader.timeZone", "Dates are written with the reader’s zone.")]),
    line("excel", [check("excel", 26, "", "", "Opened a real export in Excel on a Mac and on Windows.")]),
    line("delete", [], { job: { task: "sample-task", part: "change", words: TEXT.delete, at: now - 5 * HOUR, asked: true } }),
  ],
};
const seen: Seen = { checks: { "sample-zone": { holds: false, missing: "text", changed: now - 3 * HOUR } } };
const tasks: Tasks = { "sample-task": { status: "done" } };

export const SAMPLE = { spec, seen, tasks };
/** The change the sample invites: the line, and its new words. */
export const TRY = { line: "limit", from: TEXT.limit, text: "An export holds at most 50,000 rows." } as const;
