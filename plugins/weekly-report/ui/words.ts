/** Dates, counts and the copied text, in the words a user reads. */
import { endOf, isPartWeek, type Kind, type Line, linkTo, plainTitle, type Report, type Section, shift, startOf, type Tone, unsaid } from "./rules";

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, options);
const DAY = format({ weekday: "short", day: "numeric", month: "short" });
const LONG = format({ day: "numeric", month: "long" });
const CLOCK = format({ hour: "numeric", minute: "2-digit" });
export const day = (at: number): string => DAY.format(at);
export const moment = (at: number): string => `${day(at)}, ${CLOCK.format(at)}`;

/** "This week so far", "Last week", or the week's Monday. */
export function weekName(week: string, current: string): string {
  if (week === current) return "This week so far";
  if (week === shift(current, -1)) return "Last week";
  return `Week of ${LONG.format(startOf(week))}`;
}
/** "21 December to 27 December". The hour less is for the night the clocks change. */
export const weekDates = (week: string): string => `${LONG.format(startOf(week))} to ${LONG.format(endOf(week) - 7_200_000)}`;

/** "Dec 14 – 20", and the year when it isn't this one. */
export const shortDates = (week: string, current: string): string =>
  format({ day: "numeric", month: "short", ...(week.slice(0, 4) === current.slice(0, 4) ? {} : { year: "numeric" }) }).formatRange(startOf(week), endOf(week) - 7_200_000);

export const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : more}`;
export const pulls = (n: number) => many(n, "pull request");

export const HEADINGS: Readonly<Record<Section, string>> = { can: "What you can do now", fixed: "What was broken and isn’t now", careful: "What may surprise you" };
export const GROUPS: Readonly<Record<Kind, string>> = { added: "Added", fixed: "Fixed", changed: "Other changes", plan: "Plans and specs", tests: "Tests", docs: "Documentation", upkeep: "Upkeep" };

export const TONE_NAMES: Readonly<Record<Tone, string>> = { new: "New", fixed: "Fixed", other: "Other changes", behind: "Plans, tests, docs and upkeep" };
const SHORT = format({ weekday: "short" });
/** "Mon", for the day `at` days after the week began. Noon, for the nights the clocks change. */
export const dayName = (week: string, at: number): string => SHORT.format(startOf(week) + at * 86_400_000 + 43_200_000);

/** `text` in its plain parts and the ones in code marks. */
export const inParts = (text: string): readonly { readonly text: string; readonly code: boolean }[] =>
  text.split(/`([^`]+)`/).map((part, at) => ({ text: part, code: at % 2 === 1 })).filter((part) => part.text !== "");

export const headline = (report: Report): string => (report.total === 0 ? `Nothing reached ${report.branch}` : `${pulls(report.total)} reached ${report.branch}`);
export const openWords = ({ total, drafts, stillTotal }: NonNullable<Report["open"]>): string =>
  total === 0 ? "No pull request is open." : `${pulls(total)} ${total === 1 ? "is" : "are"} open${drafts === 0 ? "" : `, ${drafts} of them ${drafts === 1 ? "a draft" : "drafts"}`}. ${stillTotal === 0 ? "None that is ready has been quiet for a week." : `${stillTotal} that ${stillTotal === 1 ? "isn’t a draft has" : "aren’t drafts have"} been quiet for a week or more.`}`;
/** "plans and specs (19), tests (9)": what no line speaks of. */
export const restWords = (report: Report): string =>
  unsaid(report)
    .map((group) => `${GROUPS[group.kind].toLowerCase()} (${group.pulls.length})`)
    .join(", ");

// --- Copied out -----------------------------------------------------------------------------------

/** `text`, then the pull requests it rests on. */
interface Item {
  readonly text: string;
  readonly pulls: readonly number[];
}
interface Outline {
  readonly title: string;
  readonly intro: string;
  readonly parts: readonly { readonly heading: string; readonly items: readonly Item[] }[];
}
export function outline(report: Report): Outline {
  const of = (section: Section): Item[] => report.lines.filter((line: Line) => line.section === section);
  const rest = unsaid(report);
  const count = rest.reduce((sum, group) => sum + group.pulls.length, 0);
  const parts = [
    ...(["can", "fixed", "careful"] as const).map((section) => ({ heading: HEADINGS[section], items: of(section) })),
    // Without a model's lines the titles are the report.
    ...(report.lines.length > 0 ? [] : rest.map((group) => ({ heading: GROUPS[group.kind], items: group.pulls.map((pull) => ({ text: plainTitle(pull.title), pulls: [pull.n] })) }))),
    { heading: `Not moving, on ${day(report.at)}`, items: report.open === null ? [] : [{ text: openWords(report.open), pulls: [] }, ...report.open.still.map((pull) => ({ text: `${plainTitle(pull.title)}, quiet since ${day(pull.since)}`, pulls: [pull.n] }))] },
  ].filter((part) => part.items.length > 0);
  const also = report.lines.length === 0 || count === 0 ? "" : ` Not described here: ${restWords(report)}.`;
  return { title: `${report.repository}, ${weekDates(report.week)}`, intro: `${headline(report)}${isPartWeek(report) ? ` up to ${moment(report.at)}` : ""}.${also}`, parts };
}
const inMarkdown = (words: string) => inParts(words).map(({ text, code }) => (code ? `\`${text}\`` : text.replace(/[\\`*_[\]<>#]/g, "\\$&"))).join("");
export const escaped = (words: string) => words.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inHtml = (words: string) => inParts(words).map(({ text, code }) => (code ? `<code>${escaped(text)}</code>` : escaped(text))).join("");
export function asMarkdown(report: Report): string {
  const { title, intro, parts } = outline(report);
  const item = ({ text, pulls }: Item) => `- ${inMarkdown(text)}${pulls.length === 0 ? "" : ` (${pulls.map((n) => `[#${n}](${linkTo(report.repository, n)})`).join(", ")})`}`;
  return `${[`# ${inMarkdown(title)}`, inMarkdown(intro), ...parts.map((part) => `## ${part.heading}\n\n${part.items.map(item).join("\n")}`)].join("\n\n")}\n`;
}
export function asHtml(report: Report): string {
  const { title, intro, parts } = outline(report);
  const item = ({ text, pulls }: Item) => `<li>${inHtml(text)}${pulls.length === 0 ? "" : ` (${pulls.map((n) => `<a href="${linkTo(report.repository, n)}">#${n}</a>`).join(", ")})`}</li>`;
  return `<h2>${inHtml(title)}</h2><p>${inHtml(intro)}</p>${parts.map((part) => `<h3>${inHtml(part.heading)}</h3><ul>${part.items.map(item).join("")}</ul>`).join("")}`;
}
