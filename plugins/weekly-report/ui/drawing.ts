/**
 * A report's body, drawn once for the page and for the file kept in Artifacts: `h` makes the elements, React's or
 * plain HTML's. Every figure is counted here from the pull requests in the report. None is a model's.
 */
import { areasOf, DAY, daysOf, isPartWeek, linkTo, type Merged, MOST, plainTitle, type Pull, type Report, SECTIONS, TONES, toneOf, unsaid } from "./rules";
import { day, dayName, GROUPS, HEADINGS, inParts, many, openWords, pulls as pullCount, restWords, TONE_NAMES } from "./words";

type Props = Readonly<Record<string, string | number | Readonly<Record<string, string | number>> | undefined>>;
export type Make<T> = (tag: string, props: Props | null, ...inside: (T | string)[]) => T;
export interface Drawn {
  readonly report: Report;
  /** Whether a number leads to its pull request. A sample's leads nowhere. */
  readonly links: boolean;
  /** Whether there is a button to write it again. */
  readonly again: boolean;
}

const HINT = "Point at one, at an area or at a line below to see what belongs together.";
/** How many squares wide a day is, so that the busiest one stays under about 140 pixels. */
const across = (most: number): { wide: number; size: number } => [{ wide: 2, size: 14 }, { wide: 4, size: 12 }, { wide: 5, size: 10 }, { wide: 7, size: 6 }].find(({ wide, size }) => Math.ceil(most / wide) * (size + 2) <= 140) ?? { wide: 10, size: 4 };
const numbers = (pulls: readonly { readonly n: number }[]) => pulls.map((pull) => pull.n).join(" ");

export function drawBody<T>(h: Make<T>, { report, links, again }: Drawn): T[] {
  const of = new Map(report.merged.map((pull) => [pull.n, pull]));
  const words = (text: string) => inParts(text).map((part) => (part.code ? h("code", null, part.text) : part.text));
  const link = (n: number, title = of.get(n)?.title) =>
    links ? h("a", { href: linkTo(report.repository, n), target: "_blank", rel: "noreferrer", title, "aria-label": `Pull request ${n}${title === undefined ? "" : `, ${title}`}` }, `#${n}`) : h("span", { title }, `#${n}`);
  const refs = (pulls: readonly { readonly n: number; readonly title?: string }[]) => h("span", { className: "wk-refs" }, ...pulls.flatMap((pull) => [link(pull.n, pull.title), " "]));
  /** The numbers beside it are the links for a keyboard or a screen reader. A square is one more way in for a pointer. */
  const square = (pull: Merged) => {
    const props = { className: "wk-sq", "data-tone": toneOf(pull.kind), "data-n": pull.n, "data-title": `#${pull.n} ${plainTitle(pull.title)}` };
    return links ? h("a", { ...props, href: linkTo(report.repository, pull.n), target: "_blank", rel: "noreferrer", tabIndex: -1 }) : h("span", props);
  };
  const list = (pulls: readonly Pull[]) => h("ul", { className: "wk-titles" }, ...pulls.map((pull) => h("li", { "data-pulls": pull.n }, ...words(plainTitle(pull.title)), " ", refs([pull]))));
  const part = (title: string, ...inside: (T | string)[]) => h("section", null, h("h3", null, title), ...inside);

  const rest = unsaid(report);
  const count = rest.reduce((sum, group) => sum + group.pulls.length, 0);
  const groups = [
    ...rest.map((group) => h("section", null, h("h4", null, `${GROUPS[group.kind]} `, h("small", null, `${group.pulls.length}`)), list(group.pulls))),
    ...(report.total > report.merged.length ? [h("p", { className: "wk-meta" }, `These are the newest ${report.merged.length}. There are ${report.total.toLocaleString()} in all.`)] : []),
  ];
  const drawn: T[] = [];
  if (report.partial) drawn.push(h("p", { className: "wk-meta" }, "GitHub said its answer may be incomplete, so a pull request could be missing here."));
  if (report.wording === "titles") drawn.push(h("p", { className: "wk-meta" }, `No summary this time: the team’s model didn’t answer with lines that match the pull requests. These are their titles.${again ? " Write it again to try once more." : ""}`));
  drawn.push(...figures());
  for (const section of SECTIONS) {
    const lines = report.lines.filter((line) => line.section === section);
    if (lines.length === 0) continue;
    drawn.push(
      part(
        HEADINGS[section],
        h("ul", { className: "wk-lines" }, ...lines.map((line) => h("li", { "data-pulls": line.pulls.join(" ") }, h("span", { className: "wk-mark", "aria-hidden": "true" }, ...line.pulls.map(() => h("i", null))), h("span", null, ...words(line.text), " ", refs(line.pulls.map((n) => ({ n }))))))),
      ),
    );
  }
  if (count > 0 && report.lines.length === 0) drawn.push(h("div", { className: "wk-rest" }, ...groups));
  if (report.open !== null && report.open.total > 0) drawn.push(part(`Not moving${isPartWeek(report) ? "" : `, on ${day(report.at)}`}`, h("p", null, openWords(report.open)), ...quiet(report.open)));
  if (count > 0 && report.lines.length > 0) drawn.push(h("details", { className: "wk-rest" }, h("summary", null, `${many(count, "more pull request")} `, h("small", null, restWords(report))), ...groups));
  if (report.asideTotal > 0)
    drawn.push(
      h(
        "details",
        { className: "wk-rest" },
        h("summary", null, `${report.asideTotal.toLocaleString()} merged into other branches `, h("small", null, `not in ${report.branch} yet, so not counted above`)),
        list(report.aside),
        ...(report.asideTotal > report.aside.length ? [h("p", { className: "wk-meta" }, `These are ${report.aside.length} of them.`)] : []),
      ),
    );
  return drawn;

  /** The week by day, and where the work went. */
  function figures(): T[] {
    const days = daysOf(report);
    if (days === undefined) return [];
    const { wide, size } = across(Math.max(...days.map((pulls) => pulls.length)));
    const areas = areasOf(report);
    const most = Math.max(...areas.map((area) => area.pulls.length));
    const toned = (pulls: readonly Merged[]) => TONES.map((tone) => ({ tone, pulls: pulls.filter((pull) => toneOf(pull.kind) === tone) })).filter((group) => group.pulls.length > 0);
    const kinds = toned(report.merged);
    return [
      h(
        "figure",
        { className: "wk-figure", "aria-label": "The week in pull requests" },
        h("div", { className: "wk-key" }, ...kinds.map(({ tone, pulls }) => h("span", { "data-pulls": numbers(pulls) }, h("i", { className: "wk-sq", "data-tone": tone }), `${TONE_NAMES[tone]} `, h("b", null, `${pulls.length}`)))),
        h(
          "div",
          { className: "wk-pair" },
          h(
            "div",
            { className: "wk-days", style: { "--wide": wide, "--size": `${size}px` } },
            ...days.map((pulls, at) =>
              h("div", { className: "wk-day" }, h("div", { className: "wk-stack", "aria-hidden": "true" }, ...pulls.map(square)), h("span", null, dayName(report.week, at), " ", h("b", null, `${pulls.length}`))),
            ),
          ),
          ...(areas.length === 0
            ? []
            : [
                h(
                  "ul",
                  { className: "wk-areas", "aria-label": "Where most of each pull request is" },
                  ...areas.map((area) =>
                    h(
                      "li",
                      { "data-pulls": numbers(area.pulls), "data-title": `${area.name}: ${toned(area.pulls).map((group) => `${group.pulls.length} ${TONE_NAMES[group.tone].toLowerCase()}`).join(" · ")}` },
                      h("span", { className: "wk-area" }, area.name),
                      h("span", { className: "wk-bars", "aria-hidden": "true" }, h("span", { style: { width: `${(100 * area.pulls.length) / most}%` } }, ...toned(area.pulls).map((group) => h("i", { "data-tone": group.tone, style: { flexGrow: group.pulls.length } })))),
                      h("b", null, `${area.pulls.length}`),
                    ),
                  ),
                ),
              ]),
        ),
        h("figcaption", null, "Each square is a pull request. ", h("span", { "data-hint": HINT }, HINT)),
      ),
      ...(report.total > report.merged.length ? [h("p", { className: "wk-meta" }, `The figure shows the newest ${pullCount(report.merged.length)} of ${report.total.toLocaleString()}.`)] : []),
    ];
  }
  /** The ones that wait the longest, each as long as it has waited. */
  function quiet({ still, stillTotal }: NonNullable<Report["open"]>): T[] {
    if (still.length === 0) return [];
    const waited = still.map((pull) => Math.floor((report.at - pull.since) / DAY));
    const most = Math.max(...waited);
    return [
      h("ul", { className: "wk-quiet" }, ...still.map((pull, at) => h("li", null, h("span", null, ...words(plainTitle(pull.title)), " ", refs([pull])), h("span", { className: "wk-wait", title: `Quiet since ${day(pull.since)}` }, h("i", { "aria-hidden": "true", style: { width: `${(100 * waited[at]!) / most}%` } }), h("small", null, many(waited[at]!, "day")))))),
      ...(stillTotal > still.length ? [h("p", { className: "wk-meta" }, `These are the ${MOST.still} that have been quiet the longest.`)] : []),
    ];
  }
}

/**
 * Light up everything about the pull requests under the pointer, and say which they are. It answers how to stop.
 * It also runs inside the kept file, from its own source, so it uses nothing from outside itself.
 */
export function followPointer(root: HTMLElement): () => void {
  const light = (event: Event) => {
    const at = (event.target as Element).closest<HTMLElement>("[data-n], [data-pulls]");
    const lit = new Set((at?.dataset["n"] ?? at?.dataset["pulls"] ?? "").split(" ").filter((n) => n !== ""));
    root.toggleAttribute("data-lit", lit.size > 0);
    for (const one of root.querySelectorAll<HTMLElement>("[data-n]")) one.toggleAttribute("data-on", lit.has(one.dataset["n"]!));
    for (const one of root.querySelectorAll<HTMLElement>(".wk-lines [data-pulls]")) one.toggleAttribute("data-on", at?.dataset["n"] !== undefined && one.dataset["pulls"]!.split(" ").includes(at.dataset["n"]));
    const caption = root.querySelector<HTMLElement>("[data-hint]");
    if (caption !== null) caption.textContent = at?.dataset["title"] ?? caption.dataset["hint"]!;
  };
  const events = ["pointerover", "pointerleave", "focusin", "focusout"];
  for (const name of events) root.addEventListener(name, light);
  return () => {
    for (const name of events) root.removeEventListener(name, light);
  };
}
