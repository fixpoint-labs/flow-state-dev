/** Small wordings the screens share, and a review as Markdown. */
import { compared, type Finding, type Kind, leading, lineLink, linkTo, type Pull, type Reviewed, type Run, type Severity, severityOf, type State, type Summary, type Topic, type Vote, type Whose } from "./rules";

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const STATE_WORDS: Record<State, string> = { ready: "Ready to merge", needs: "Outstanding", waiting: "Waiting", draft: "Drafts" };
export const STATE_ONE: Record<State, string> = { ready: "Ready to merge", needs: "Something is outstanding", waiting: "Waiting", draft: "Draft" };
export const KIND_WORDS: Record<Kind | "security", readonly [one: string, many: string]> = {
  spec: ["Spec", "Specs"],
  fix: ["Fix", "Fixes"],
  feature: ["Feature", "Features"],
  docs: ["Docs", "Docs"],
  tests: ["Tests", "Tests"],
  upkeep: ["Upkeep", "Upkeep"],
  other: ["Not sorted", "Not sorted"],
  security: ["Security", "Security"],
};
export const WHOSE_WORDS: Record<Whose, string> = { ours: "Ours", outside: "Outside", bot: "Bots" };
export const SEVERITY_WORDS: Record<Severity, string> = { must: "Must fix", should: "Should fix", minor: "Minor" };
export const TOPIC_WORDS: Record<Topic, string> = { bug: "Bug", security: "Security", tests: "Tests", design: "Design", docs: "Docs" };
export const VOTE_WORDS: Record<Vote["says"], string> = { agrees: "agrees", disagrees: "disagrees", unsure: "can’t tell" };

/** `openai/gpt-6-sol` as `GPT-6 Sol`. */
export function modelName(id: string): string {
  const name = id.split(/[/:]/).at(-1)!.replace(/(\d)-(?=\d)/g, "$1.");
  return name
    .split("-")
    .map((part) => (part === "gpt" ? "GPT" : `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`))
    .join(" ")
    .replace(/^GPT /, "GPT-");
}
export const modelNames = (ids: readonly string[]): string => {
  const all = ids.map(modelName);
  return all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
};
export function ago(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${count(minutes, "minute")} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${count(hours, "hour")} ago`;
  const days = Math.floor(hours / 24);
  return days < 14 ? `${count(days, "day")} ago` : days < 60 ? `${count(Math.floor(days / 7), "week")} ago` : `${count(Math.floor(days / 30), "month")} ago`;
}
export const moment = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const sizeOf = (pull: Pick<Pull, "added" | "removed" | "files">) => `+${pull.added.toLocaleString("en-US")} −${pull.removed.toLocaleString("en-US")} in ${count(pull.files, "file")}`;
export const whoWrote = (pull: Pull) => (pull.whose === "bot" ? `${pull.author}, a bot` : pull.whose === "ours" ? pull.author : `${pull.author}, ${pull.first ? "first contribution" : "outside contributor"}`);

/** What the reviews here say of a pull request, in a few words. `head`: its newest version, when that is known. */
export function reviewWords(review: Summary, head: string | undefined): string {
  if (review.state === "reading" || review.state === "checking") return "Being reviewed";
  if (review.state === "failed") return "The review failed";
  if (review.state === "stopped") return "The review was stopped";
  const left = [review.must > 0 ? `${review.must} must fix` : "", review.should > 0 ? `${review.should} should fix` : "", review.minor > 0 ? `${review.minor} minor` : ""].filter(Boolean).join(", ");
  return `${left === "" ? "Reviewed, nothing open" : left}${head === undefined || review.head === head ? "" : ", on an older version"}`;
}
/** Over a group of findings. */
export const foundBy = (models: readonly string[], all: readonly string[]) =>
  all.length === 1 ? "Findings" : models.length === all.length ? (all.length === 2 ? "Both found" : `All ${all.length} found`) : models.length === 1 ? `Only ${modelName(models[0]!)} found` : `${modelNames(models)} found`;

// --- Markdown -------------------------------------------------------------------------------------

/** A model's words, for a page that others read: no tags, and nobody is called by an `@`. */
const quiet = (text: string) => text.replace(/@(?=[\w-])/g, "@\u200b");
const bare = (text: string) => quiet(text).replace(/\\/g, "\\\\").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/([[\]])/g, "\\$1");
/** Words and code in turn, words first. Only where it is plain which backticks are pairs. */
export const codeIn = (text: string): readonly string[] => (/``|\\`/.test(text) || text.split("`").length % 2 === 0 ? [text] : text.split("`"));
/** Code is shown as it is, so nothing in it is written out. */
const safe = (text: string) => codeIn(text).map((part, at) => (at % 2 === 0 ? bare(part) : quiet(part))).join("`");
const fence = (text: string) => {
  const ticks = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((one) => one[0].length + 1)));
  return `${ticks}\n${text}\n${ticks}`;
};
export function findingMarkdown(finding: Finding, repository: string, head: string): string {
  const { title, why, fix, topic } = leading(finding);
  return [`**${SEVERITY_WORDS[severityOf(finding)]}: ${safe(title)}** (${TOPIC_WORDS[topic].toLowerCase()})`, `[${bare(finding.path)}, line ${finding.line}](${lineLink(repository, head, finding.path, finding.line)})`, fence(finding.quote), safe(why), fix === "" ? "" : `Suggested: ${safe(fix)}`].filter(Boolean).join("\n\n");
}
const doubts = (finding: Finding) => finding.votes.filter((vote) => vote.says === "disagrees").map((vote) => `${modelName(vote.model)} disagrees: ${safe(vote.why)}`);

/** What others on GitHub know a review from here by. */
const MARK = "Flow State Station review";
/** A finding as a comment on its line. */
export function commentMarkdown(finding: Finding): string {
  const { title, why, fix, topic } = leading(finding);
  const by = finding.said.map((one) => one.model);
  return [`**${MARK}** · ${SEVERITY_WORDS[severityOf(finding)]} · ${TOPIC_WORDS[topic]}`, `**${safe(title)}**`, safe(why), fix === "" ? "" : `Suggested: ${safe(fix)}`, `Found by ${modelNames(by)}, ${by.length === 1 ? "an AI model" : "AI models"}.`, ...doubts(finding)].filter(Boolean).join("\n\n");
}
/** The review's own text. `loose`: the findings no line of the change can carry. */
export function postMarkdown(run: Run, repository: string, chosen: number, loose: readonly Finding[], changed: boolean): string {
  return [
    `## ${MARK}`,
    `${count(chosen, "finding")} by ${modelNames(run.models)}, ${run.models.length === 1 ? "an AI model" : "AI models"}, from reading ${run.head.slice(0, 7)}.${changed ? " The pull request has changed since." : ""}`,
    ...loose.map((one) => [findingMarkdown(one, repository, run.head), ...doubts(one)].join("\n\n")),
  ].join("\n\n");
}
/** The findings still open, for a comment on the pull request. */
export function reviewMarkdown({ repository, n, title }: Pick<Reviewed, "repository" | "n" | "title">, run: Run): string {
  const parts = compared(run).map((group) => ({ ...group, findings: group.findings.filter((one) => one.settled === null) })).filter((group) => group.findings.length > 0);
  return [
    `## Review of [#${n}](${linkTo(repository, n)}): ${safe(title)}`,
    `Read by ${modelNames(run.models)} at ${run.head.slice(0, 7)}. ${count(run.read, "file")} read${run.unread.length === 0 ? "" : `, ${run.unread.length} not read`}.`,
    ...(parts.length === 0 ? ["Nothing open."] : parts.flatMap((group) => [...(run.models.length > 1 ? [`### ${foundBy(group.models, run.models)}`] : []), ...group.findings.map((one) => [findingMarkdown(one, repository, run.head), ...doubts(one)].join("\n\n"))])),
  ].join("\n\n");
}
