/** The list as something to take elsewhere: Markdown to paste, CSV for a spreadsheet. */
import { isMoving, readInPart, type Seen, STATUS } from "./rules";

const line = (text: string) => text.trim().replace(/\s+/g, " ");
/** Whose word the status is. Empty while nobody has judged the job. */
export const judge = ({ job, is, wait }: Seen): string => (wait !== null || job.ending === null || isMoving(is) ? "" : job.settled ? "You" : job.signed !== null && (is === "done" || is === "blocked" || is === "needs") ? "Job Checker" : "");

/** Every job with its whole answer, quoted, so an answer's own headings don't mix with the list's. */
export function asMarkdown(seen: readonly Seen[]): string {
  const part = (one: Seen) => {
    const by = judge(one);
    return [
      `## ${line(one.job.text)}`,
      "",
      `- Status: ${STATUS[one.is]}${by === "" ? "" : ` (${by === "You" ? "marked by you" : `checked by Job Checker${readInPart(one.job) ? ", which read only the start of the answer" : ""}`})`}`,
      `- For: ${one.job.toName}`,
      ...(one.line === "" ? [] : [`- Result: ${line(one.line)}`]),
      ...(one.job.ending === null || one.job.ending.said.trim() === "" ? [] : ["", ...one.job.ending.said.trim().split("\n").map((text) => `> ${text}`.trimEnd())]),
    ].join("\n");
  };
  return `# Job list\n\n${seen.map(part).join("\n\n")}\n`;
}

/** One cell. A spreadsheet runs a cell that starts like a formula, and an answer can hold anything, so that start is quoted. */
const cell = (text: string) => `"${(/^[\s]*[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
/** A spreadsheet cell holds 32,767 characters. */
const fits = (text: string) => (text.length > 32_000 ? `${text.slice(0, 32_000)}\n\n[Cut here: a spreadsheet cell holds no more. Copy the list as Markdown for the whole answer.]` : text);
export function asCsv(seen: readonly Seen[]): string {
  const rows = seen.map((one) => [one.job.text, one.job.toName, STATUS[one.is], judge(one) === "Job Checker" && readInPart(one.job) ? "Job Checker (start of the answer only)" : judge(one), one.line, one.job.signed?.quote ?? "", fits(one.job.ending?.said ?? ""), one.at === null ? "" : new Date(one.at).toISOString()]);
  return [["Job", "For", "Status", "Judged by", "Result", "Words from the answer", "Full answer", "Finished"], ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
}
