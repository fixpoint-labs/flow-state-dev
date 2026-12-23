/** The report: built once as blocks, drawn on the screen and written as Markdown from the same ones. */
import type { Project } from "./api";
import { CHECKS, checkOf, type Finding, type Register, type Seen, type Severity, SEVERITIES, sorted, type Standing, type State, STATE_WORDS } from "./rules";
import { count, day, entryWords, modelName, SEVERITY_WORDS, SPANS } from "./words";

export type Block =
  | { readonly is: "h1" | "h2" | "h3" | "p"; readonly text: string }
  | { readonly is: "list"; readonly items: readonly string[] }
  | { readonly is: "code"; readonly text: string }
  | { readonly is: "table"; readonly head: readonly string[]; readonly lines: readonly (readonly string[])[] };

const OPEN: readonly State[] = ["confirmed", "unconfirmed", "looksFixed"];
/** What no review here covers, said on the coverage page and in every report. */
export const NOT_COVERED = [
  "Known holes in the packages the project uses. Run your package manager’s audit for those.",
  "Hosting, servers, databases and network settings.",
  "Anything that shows only when signed in, or takes more than one GET request.",
  "Tests, generated files, and the project’s .env and key files, which are never opened.",
];
/** What the reviews so far have to say about each check. */
export function perCheck(register: Register, standing: ReadonlyMap<string, Standing>, read: number) {
  return CHECKS.map((check) => {
    const mine = register.findings.filter((finding) => finding.check === check.id).map((finding) => standing.get(finding.id)!.state);
    const open = mine.filter((state) => OPEN.includes(state)).length;
    const fixed = mine.filter((state) => state === "fixed").length;
    const other = mine.length - open - fixed;
    const parts = [open > 0 ? `${open} open` : "", fixed > 0 ? `${fixed} fixed` : "", other > 0 ? `${other} set aside or closed` : ""].filter(Boolean);
    return { check, open, words: parts.length > 0 ? parts.join(", ") : read === 0 ? "Not read yet" : `Nothing found in ${count(read, "file")}` };
  });
}

export function report(register: Register, standing: ReadonlyMap<string, Standing>, seen: Readonly<Record<string, Seen>>, project: Project, now: number): Block[] {
  const all = sorted(register.findings, standing);
  const of = (...states: State[]) => all.filter((finding) => states.includes(standing.get(finding.id)!.state));
  const read = project.files - project.changedCount - project.unreadCount;
  const [confirmed, unconfirmed, fixed, accepted] = [of("confirmed", "looksFixed"), of("unconfirmed"), of("fixed"), of("accepted")];
  const due = all.filter((finding) => standing.get(finding.id)!.again !== null).length;
  const each = (finding: Finding): Block[] => {
    const { state, because, again } = standing.get(finding.id)!;
    const line = seen[finding.id]?.line;
    return [
      { is: "h3", text: `SR-${finding.n}: ${finding.title}` },
      { is: "p", text: `${SEVERITY_WORDS[finding.severity]} severity. ${STATE_WORDS[state]}. ${checkOf(finding.check).name} (CWE-${checkOf(finding.check).cwe}), in ${finding.path}${line ? `, line ${line}` : ""}.` },
      { is: "p", text: finding.why },
      ...(state === "fixed" ? [] : [{ is: "code", text: finding.quote } as const, { is: "p", text: `Suggested fix: ${finding.fix}` } as const]),
      { is: "p", text: `Basis: ${because}${again === null ? "" : ` To test again: ${again}`}` },
      ...(finding.log.length === 0 ? [] : [{ is: "list", items: [`${day(finding.at)}: found`, ...finding.log.map((entry) => `${day(entry.at)}: ${entryWords(entry).what}${entry.do === "tested" && entry.sent !== null ? ` (${entry.sent.request} → ${entry.sent.answer})` : ""}`)] } as const]),
    ];
  };
  const part = (title: string, says: string, findings: readonly Finding[]): Block[] => (findings.length === 0 ? [] : [{ is: "h2", text: title }, ...(says === "" ? [] : [{ is: "p", text: says } as const]), ...findings.flatMap(each)]);
  const tally = (findings: readonly Finding[], severity: Severity) => String(findings.filter((finding) => finding.severity === severity).length);
  const models = register.review === null ? "" : ` Read by ${modelName(register.review.reader)}${register.review.second === register.review.reader ? "" : `, checked by ${modelName(register.review.second)}`}.`;
  return [
    { is: "h1", text: `Security review of ${project.folder}` },
    { is: "p", text: `${day(now)}. ${count(read, "file")} of ${project.files.toLocaleString("en-US")} read as they are now.${models}` },
    {
      is: "p",
      text: `${count(confirmed.length, "confirmed hole")} still open, ${unconfirmed.length} unconfirmed, ${fixed.length} fixed, ${accepted.length} accepted as a risk.${due === 0 ? "" : ` ${count(due, "finding")} should be tested again because the code changed.`} A review finds some holes, not all: nothing found doesn’t mean nothing is there.`,
    },
    { is: "table", head: ["Severity", "Confirmed", "Unconfirmed", "Fixed", "Accepted"], lines: SEVERITIES.map((severity) => [SEVERITY_WORDS[severity], tally(confirmed, severity), tally(unconfirmed, severity), tally(fixed, severity), tally(accepted, severity)]) },
    ...part("Confirmed", "", confirmed),
    ...part("Unconfirmed", "Found by a model. Nothing has shown yet that these are real.", unconfirmed),
    ...part("Accepted risks", "", accepted),
    ...part("Fixed", "", fixed),
    { is: "h2", text: "What was checked" },
    { is: "table", head: ["Check", "CWE", "Result"], lines: perCheck(register, standing, read).map(({ check, words }) => [check.name, String(check.cwe), words]) },
    { is: "h2", text: "What wasn’t" },
    { is: "list", items: [...(project.files > read ? [`${count(project.files - read, "source file")} not read as they are now.`] : []), ...(project.skipped.length > 0 ? [`${count(project.skipped.length, "file")} that couldn’t be read: ${project.skipped.slice(0, 5).map((one) => one.path).join(", ")}${project.skipped.length > 5 ? " and more" : ""}.`] : []), ...NOT_COVERED] },
  ];
}

/** Words as Markdown shows them, whatever they hold: a title written by a model can't add a link, a picture or a tag. */
const plain = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .split(SPANS)
    .map((part, at) => (at % 2 === 1 ? `\`${part}\`` : part.replace(/[\\`*_[\]<>|#!]/g, "\\$&")))
    .join("");
export function markdown(blocks: readonly Block[]): string {
  return `${blocks
    .map((block) => {
      switch (block.is) {
        case "h1":
          return `# ${plain(block.text)}`;
        case "h2":
          return `## ${plain(block.text)}`;
        case "h3":
          return `### ${plain(block.text)}`;
        case "p":
          return plain(block.text);
        case "list":
          return block.items.map((item) => `- ${plain(item)}`).join("\n");
        case "code": {
          // A fence longer than any the code holds, so the code can't end it.
          const fence = "`".repeat(Math.max(3, ...[...block.text.matchAll(/`+/g)].map((match) => match[0].length + 1)));
          return `${fence}\n${block.text}\n${fence}`;
        }
        case "table":
          return [block.head, block.head.map(() => "---"), ...block.lines].map((cells) => `| ${cells.map((cell) => (cell === "---" ? cell : plain(cell))).join(" | ")} |`).join("\n");
      }
    })
    .join("\n\n")}\n`;
}
