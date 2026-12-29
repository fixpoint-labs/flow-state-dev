/** The report: built once as blocks, drawn on the screen and written as Markdown from the same ones. */
import { areaName, CHECKS, checkOf, type Finding, leftOut, type Project, type Register, reviewsOf, type Seen, type Severity, SEVERITIES, sorted, type Standing, type State, STATE_WORDS } from "./rules";
import { count, day, entryWords, modelName, readersOf, SEVERITY_WORDS, SPANS } from "./words";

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
  "Tests, generated files, folders whose name starts with a dot, and the project’s .env and key files, which are never opened.",
];
/** Said wherever files count as read. */
export const narrowedWords = (files: number) => `${count(files, "file")} ${files === 1 ? "was" : "were"} last read with special instructions, which may have kept other holes in ${files === 1 ? "it" : "them"} out.`;
/** Closed once, by a fix, a test or a second model, on code that has changed since. It counts as neither. */
const undone = ({ state, again }: Standing): boolean => again !== null && (state === "fixed" || state === "looksFixed" || state === "aside");
/** What the reviews so far have to say about each check. */
export function perCheck(register: Register, standing: ReadonlyMap<string, Standing>, read: number) {
  return CHECKS.map((check) => {
    const mine = register.findings.filter((finding) => finding.check === check.id).map((finding) => standing.get(finding.id)!).filter((one) => !one.out);
    const due = mine.filter(undone).length;
    const open = mine.filter((one) => OPEN.includes(one.state) && !undone(one)).length;
    const fixed = mine.filter((one) => one.state === "fixed" && !undone(one)).length;
    const other = mine.length - open - fixed - due;
    const parts = [open > 0 ? `${open} open` : "", due > 0 ? `${due} to test again` : "", fixed > 0 ? `${fixed} fixed` : "", other > 0 ? `${other} set aside or closed` : ""].filter(Boolean);
    return { check, open, words: parts.length > 0 ? parts.join(", ") : read === 0 ? "Not read yet" : `Nothing found in ${count(read, "file")}` };
  });
}

export function report(register: Register, standing: ReadonlyMap<string, Standing>, seen: Readonly<Record<string, Seen>>, project: Project, now: number): Block[] {
  const all = sorted(register.findings.filter((finding) => !standing.get(finding.id)!.out), standing);
  const hidden = register.findings.length - all.length;
  const left = leftOut(project.areas, register.areas);
  const told = reviewsOf(register).filter((review) => review.note !== "");
  const of = (...states: State[]) => all.filter((finding) => states.includes(standing.get(finding.id)!.state) && !undone(standing.get(finding.id)!));
  const reopened = all.filter((finding) => undone(standing.get(finding.id)!));
  const read = project.files - project.changedCount - project.unreadCount;
  const [confirmed, unconfirmed, fixed, accepted] = [of("confirmed"), of("unconfirmed"), of("fixed"), of("accepted")];
  const [looks, dismissed] = [of("looksFixed"), of("not", "aside")];
  const due = all.filter((finding) => standing.get(finding.id)!.again !== null).length;
  const each = (finding: Finding): Block[] => {
    const { state, because, again } = standing.get(finding.id)!;
    const line = seen[finding.id]?.line;
    return [
      { is: "h3", text: `SR-${finding.n}: ${finding.title}` },
      { is: "p", text: `${SEVERITY_WORDS[finding.severity]} severity. ${STATE_WORDS[state]}. ${checkOf(finding.check).name} (CWE-${checkOf(finding.check).cwe}), in ${finding.path}${line ? `, line ${line}` : ""}.` },
      { is: "p", text: finding.why },
      ...(state === "fixed" ? [] : [...(finding.quote === "" ? [] : [{ is: "code", text: finding.quote } as const]), { is: "p", text: `Suggested fix: ${finding.fix}` } as const]),
      { is: "p", text: `Basis: ${because}${again === null ? "" : ` To test again: ${again}`}` },
      ...(finding.log.length === 0 ? [] : [{ is: "list", items: [`${day(finding.at)}: found`, ...finding.log.map((entry) => `${day(entry.at)}: ${entryWords(entry).what}${entry.do === "tested" && entry.sent !== null ? ` (${entry.sent.request} → ${entry.sent.answer})` : ""}`)] } as const]),
    ];
  };
  const part = (title: string, says: string, findings: readonly Finding[]): Block[] => (findings.length === 0 ? [] : [{ is: "h2", text: title }, ...(says === "" ? [] : [{ is: "p", text: says } as const]), ...findings.flatMap(each)]);
  const tally = (findings: readonly Finding[], severity: Severity) => String(findings.filter((finding) => finding.severity === severity).length);
  const models = register.review === null ? "" : ` Read by ${readersOf(register.review)}${register.review.compare !== null || register.review.second === register.review.reader ? "" : `, checked by ${modelName(register.review.second)}`}.`;
  return [
    { is: "h1", text: `Security review of ${project.folder}` },
    { is: "p", text: `${day(now)}. ${count(read, "file")} of ${project.files.toLocaleString("en-US")} read as they are now.${models}` },
    {
      is: "p",
      text: `${count(confirmed.length, "confirmed hole")} still open, ${unconfirmed.length} unconfirmed, ${looks.length === 0 ? "" : `${looks.length} that look fixed, `}${fixed.length} fixed, ${accepted.length} accepted as a risk, ${dismissed.length} dismissed.${due === 0 ? "" : ` ${count(due, "finding")} should be tested again because the code changed.`} A review finds some holes, not all: nothing found doesn’t mean nothing is there.`,
    },
    ...(told.length === 0 ? [] : [{ is: "h2", text: "Special instructions" } as const, { is: "p", text: "Given by the person who ran these reviews. They steer where a review looks." } as const, { is: "list", items: told.slice(0, 10).map((review) => `${day(review.at)}: “${review.note}”`) } as const]),
    { is: "table", head: ["Severity", "Confirmed", "Unconfirmed", "Closed, to test again", "Fixed", "Accepted"], lines: SEVERITIES.map((severity) => [SEVERITY_WORDS[severity], tally(confirmed, severity), tally(unconfirmed, severity), tally(reopened, severity), tally(fixed, severity), tally(accepted, severity)]) },
    ...part("Confirmed", "", confirmed),
    ...part("Unconfirmed", "Found by a model. Nothing has shown yet that these are real.", unconfirmed),
    ...part("Closed, to test again", "These were fixed, looked fixed or were set aside, and the code that decided it has changed since. Count them as open until they are looked at again.", reopened),
    ...part("Look fixed", "A request or a reading of the code no longer shows these. A test can miss other ways in, and nobody has confirmed that they are closed.", looks),
    ...part("Accepted risks", "", accepted),
    ...part("Fixed", "Marked fixed by the person who runs this review. What that rests on is with each one.", fixed),
    ...(dismissed.length === 0
      ? []
      : [
          { is: "h2", text: "Dismissed" } as const,
          {
            is: "list",
            items: dismissed.map((finding) => {
              const { state, because } = standing.get(finding.id)!;
              return `SR-${finding.n}: ${finding.title} (${finding.path}). ${state === "not" ? "Not a problem. " : "Set aside. "}${because}`;
            }),
          } as const,
        ]),
    { is: "h2", text: "What was checked" },
    { is: "table", head: ["Check", "CWE", "Result"], lines: perCheck(register, standing, read).map(({ check, words }) => [check.name, String(check.cwe), words]) },
    { is: "h2", text: "What wasn’t" },
    { is: "list", items: [...left.map((one) => `Left out by choice: ${areaName(one.path)}, ${count(one.files, "file")}.`), ...(hidden > 0 ? [`${count(hidden, "finding")} from earlier in those areas ${hidden === 1 ? "isn’t" : "aren’t"} in this report.`] : []), ...(project.narrowed > 0 ? [narrowedWords(project.narrowed)] : []), ...(project.files > read ? [`${count(project.files - read, "source file")} not read as they are now.`] : []), ...(project.skipped.length > 0 ? [`${count(project.skipped.length, "file")} that couldn’t be read: ${project.skipped.slice(0, 5).map((one) => one.path).join(", ")}${project.skipped.length > 5 ? " and more" : ""}.`] : []), ...NOT_COVERED] },
  ];
}

/** Words as Markdown shows them, whatever they hold: a title written by a model can't add a link, a picture, a tag or a list. */
const plain = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .split(SPANS)
    .map((part, at) => (at % 2 === 1 ? `\`${part}\`` : part.replace(/[\\`*_[\]<>|#!@~]/g, "\\$&").replace(/:\/\//g, "\\://").replace(/\bwww\./gi, "www\\.")))
    .join("")
    .replace(/^(\s*)([-+=])/, "$1\\$2")
    .replace(/^(\s*\d+)([.)])/, "$1\\$2");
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
