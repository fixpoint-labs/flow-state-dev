/** Small wordings the screens and the report share. */
import type { Entry, Finding, Past, Severity } from "./rules";

export const SEVERITY_WORDS: Record<Severity, string> = { high: "High", medium: "Medium", low: "Low" };
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** `openai/gpt-6-sol` as `GPT-6 Sol`. */
export function modelName(id: string): string {
  const name = id.split("/").at(-1)!.replace(/(\d)-(?=\d)/g, "$1.");
  return name
    .split("-")
    .map((part) => (part === "gpt" ? "GPT" : `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`))
    .join(" ")
    .replace(/^GPT /, "GPT-");
}
/** Splits words at `code`: every second part is code. One that holds a tag stays plain, so no reader of the report can take it for one. */
export const SPANS = /`([^`\n<>|]+)`/;
export const day = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
export const moment = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** When a review started, short enough for a list: `Today, 14:02`. */
export function since(at: number, now: number): string {
  const midnight = (back: number) => new Date(now).setHours(0, 0, 0, 0) - back * 86_400_000;
  const time = new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (at >= midnight(0)) return `Today, ${time}`;
  if (at >= midnight(1)) return `Yesterday, ${time}`;
  return new Date(at).getFullYear() === new Date(now).getFullYear() ? moment(at) : day(at);
}
/** How far a review got: `34 files`, or where it stopped. */
export const readWords = ({ files, done }: Past) => (done < files ? `${done.toLocaleString("en-US")} of ${count(files, "file")}` : count(files, "file"));
/** Who read the code in a review: `GPT-6 Sol`, or both that were compared. */
export const readersOf = ({ reader, second, compare }: Pick<Past, "reader" | "second" | "compare">) => (compare === null ? modelName(reader) : `${modelName(reader)} and ${modelName(second)}`);

const DECIDED = { real: "You confirmed it", not: "You said it isn’t a problem", accepted: "You accepted the risk", fixed: "You marked it fixed", open: "You opened it again" } as const;
/** A line of a finding's history. */
export function entryWords(entry: Entry): { what: string; more: string } {
  switch (entry.do) {
    case "decided":
      return { what: DECIDED[entry.is], more: entry.why };
    case "again":
      return { what: "A later review found it again", more: "" };
    case "handed":
      return { what: "You gave it to a coder", more: "" };
    case "tested":
      if (entry.sent !== null) return { what: { yes: entry.sent.chosen === false ? "The request got through" : "A request to an address you chose got through", no: "The request didn’t get through", unclear: "The request showed nothing either way" }[entry.sent.result], more: `${entry.sent.request} → ${entry.sent.answer}. ${entry.sent.says}` };
      return { what: { open: "Read again: still there", fixed: "Read again: looks fixed", unsure: "Read again: can’t tell" }[entry.read?.result ?? "unsure"], more: entry.read?.says ?? "" };
  }
}
export const foundWords = (finding: Finding) => (finding.quote === "" ? "Found by its name" : finding.by === "" ? "Found by an exact rule" : `Found by ${modelName(finding.by)}`);
