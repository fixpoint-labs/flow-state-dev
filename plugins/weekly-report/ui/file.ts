/** The report as one HTML file that needs nothing else: what Artifacts keeps and exports. */
import { drawBody, followPointer, type Make } from "./drawing";
import { LOOK } from "./look";
import { isPartWeek, type Report } from "./rules";
import { escaped, headline, moment, weekDates } from "./words";

/** HTML that is already safe to put in a page. */
class Html {
  constructor(readonly text: string) {}
}
const NAMES: Readonly<Record<string, string>> = { className: "class", tabIndex: "tabindex" };
/** Makes an element as text. Everything that isn't made here is escaped, titles from GitHub and a model's lines too. */
const make: Make<Html> = (tag, props, ...inside) => {
  const written = Object.entries(props ?? {}).flatMap(([name, value]) => {
    if (value === undefined) return [];
    const text = typeof value === "object" ? Object.entries(value).map(([key, one]) => `${key === "flexGrow" ? "flex-grow" : key}:${one}`).join(";") : String(value);
    return [` ${NAMES[name] ?? name}="${escaped(text)}"`];
  });
  return new Html(`<${tag}${written.join("")}>${inside.map((one) => (one instanceof Html ? one.text : escaped(one))).join("")}</${tag}>`);
};

/** Workstation's day colours and spaces, and a page around the report. */
const PAGE = `:root { --bg: #f7f5ef; --card: #fffdf8; --ink: #1b1a15; --ink2: #3d3a32; --ink3: #5f5b50; --ink4: #6e6a5e; --line: #1b1a151a; --line2: #1b1a1529; --line3: #1b1a1547; --wash2: #1b1a1512; --radius-sm: 4px; --radius-lg: 12px; --s1: 4px; --s2: 8px; --s3: 12px; --s4: 16px; --s5: 24px; color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; padding: 32px 20px 48px; background: var(--bg); color: var(--ink); font: 15px/1.5 "Space Grotesk", system-ui, sans-serif; }
main { max-width: 800px; margin: 0 auto; }
h1, h2, h3, h4, p { margin: 0; }
h1 { font-size: 24px; line-height: 1.2; }
.wk-intro { margin: 4px 0 24px; color: var(--ink3); }
.wk-doc { display: flex; flex-direction: column; gap: 28px; padding: 24px; border: 1px solid var(--line2); border-radius: 12px; background: var(--card); }
.wk-meta, .wk-root small { font-size: 12.5px; color: var(--ink3); }
@media (max-width: 520px) { body { padding: 20px 12px; } .wk-doc { padding: 16px; } }
@media print { * { print-color-adjust: exact; -webkit-print-color-adjust: exact; } body { padding: 0; background: none; } .wk-doc { padding: 0; border: 0; } figcaption span { display: none; } li, figure { break-inside: avoid; } }`;

export function asFile(report: Report): string {
  const title = `${report.repository}, ${weekDates(report.week)}`;
  const intro = `${headline(report)}${isPartWeek(report) ? ` up to ${moment(report.at)}` : ""}.`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(title)}</title>
<style>
${PAGE}
${LOOK}</style>
</head>
<body>
<main class="wk-root">
<h1>${escaped(title)}</h1>
<p class="wk-intro">${escaped(intro)}</p>
<article class="wk-doc">
${drawBody(make, { report, links: true, again: false }).map((one) => one.text).join("\n")}
</article>
</main>
<script>(${followPointer.toString()})(document.querySelector(".wk-doc"));</script>
</body>
</html>
`;
}
