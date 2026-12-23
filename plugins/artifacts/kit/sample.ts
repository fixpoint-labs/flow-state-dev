/** The sample: made-up work that shows what the plugin is for. One press removes it, and the first real artifact replaces it. */
import type { Artifact } from "../ui/rules";

const BRIEF_1 = `# Spring launch brief

We are moving the booking page to the new design on 14 April. The brief covers what changes, who does what and how we will know it worked.

## What changes

- One page instead of three steps
- Prices shown before the calendar
- Guests can book without an account

## Who does what

| Work | Who | Due |
| --- | --- | --- |
| New page live behind a switch | Engineering | 28 March |
| Help articles rewritten | Support | 4 April |
| Email to existing customers | Marketing | 11 April |

## How we will know

Fewer people should leave between the calendar and payment. Today it is 41 in 100.

## Risks

The payment provider has a planned outage on 13 April. If it slips, so do we.
`;
const BRIEF_2 = BRIEF_1.replace(
  "Fewer people should leave between the calendar and payment. Today it is 41 in 100.",
  "Fewer people should leave between the calendar and payment. Today it is 41 in 100, and we want 30 or fewer within four weeks.",
).replace("- Guests can book without an account\n", "- Guests can book without an account\n- The page works on a phone held in one hand\n");
const BRIEF_3 = BRIEF_2.replace("on 14 April", "on 21 April")
  .replace("| 11 April |", "| 18 April |")
  .replace("The payment provider has a planned outage on 13 April. If it slips, so do we.", "The help articles are the tightest part: Support has one writer until 7 April. If they are late, we launch with the old articles and a note on top.")
  .replace("The brief covers what changes", "This brief covers what changes");

const calculator = (yearly: boolean) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Plan calculator</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 28px 24px; font: 16px/1.45 system-ui, sans-serif; background: #f6f4ee; color: #22211c; }
  main { max-width: 620px; margin: 0 auto; display: grid; gap: 22px; }
  h1 { margin: 0; font-size: 24px; letter-spacing: -.01em; }
  label { display: grid; gap: 8px; font-weight: 600; }
  label span { display: flex; justify-content: space-between; }
  output { font-variant-numeric: tabular-nums; }
  input[type=range] { width: 100%; accent-color: #2f6f73; height: 28px; margin: 0; }
  .plans { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
  .plan { padding: 16px; border: 1px solid #dcd7c8; border-radius: 12px; background: #fffdf8; }
  .plan.best { border-color: #2f6f73; box-shadow: inset 0 0 0 1px #2f6f73; }
  .plan h2 { margin: 0; font-size: 15px; }
  .plan strong { display: block; margin: 6px 0 2px; font-size: 26px; font-variant-numeric: tabular-nums; }
  .plan small { color: #6b675b; }
  .switch { display: inline-flex; border: 1px solid #dcd7c8; border-radius: 10px; overflow: hidden; justify-self: start; }
  .switch button { min-height: 40px; padding: 0 16px; border: 0; background: #fffdf8; color: inherit; font: inherit; cursor: pointer; }
  .switch button[aria-pressed=true] { background: #2f6f73; color: #fff; }
</style>
</head>
<body>
<main>
  <h1>Which plan costs least?</h1>
  <label><span>People <output id="people-out"></output></span><input id="people" type="range" min="1" max="60" value="12"></label>
  <label><span>Projects each <output id="projects-out"></output></span><input id="projects" type="range" min="1" max="20" value="4"></label>
${yearly ? `  <div class="switch" role="group" aria-label="How you pay"><button type="button" data-pay="1" aria-pressed="true">Monthly</button><button type="button" data-pay="0.8" aria-pressed="false">Yearly, 20% off</button></div>\n` : ""}  <div class="plans" id="plans" aria-live="polite"></div>
</main>
<script>
  var plans = [
    { name: "Solo", cost: function (people, projects) { return people * 9 + people * projects * 2; } },
    { name: "Team", cost: function (people) { return 60 + people * 14; } },
    { name: "Company", cost: function (people) { return 390 + Math.max(0, people - 25) * 8; } }
  ];
  var pay = 1;
  var get = function (id) { return document.getElementById(id); };
  function draw() {
    var people = Number(get("people").value), projects = Number(get("projects").value);
    get("people-out").textContent = people;
    get("projects-out").textContent = projects;
    var costs = plans.map(function (plan) { return Math.round(plan.cost(people, projects) * pay); });
    var least = Math.min.apply(null, costs);
    get("plans").innerHTML = plans.map(function (plan, i) {
      return '<section class="plan' + (costs[i] === least ? " best" : "") + '"><h2>' + plan.name + "</h2><strong>$" + costs[i] + "</strong><small>" + (costs[i] === least ? "Costs least" : "$" + (costs[i] - least) + " more") + " a month</small></section>";
    }).join("");
  }
  ["people", "projects"].forEach(function (id) { get(id).addEventListener("input", draw); });
${yearly ? `  document.querySelectorAll("[data-pay]").forEach(function (button) {
    button.addEventListener("click", function () {
      pay = Number(button.dataset.pay);
      document.querySelectorAll("[data-pay]").forEach(function (one) { one.setAttribute("aria-pressed", String(one === button)); });
      draw();
    });
  });\n` : ""}  draw();
</script>
</body>
</html>`;

const box = (x: number, y: number, name: string, line: string, fill: string) =>
  `  <g transform="translate(${x} ${y})"><rect width="170" height="76" rx="12" fill="${fill}"/><text x="85" y="34" font-weight="600">${name}</text><text x="85" y="56" font-size="14" fill="#5b574b">${line}</text></g>`;
const DRAWING = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 380" font-family="system-ui, sans-serif" font-size="17" text-anchor="middle" fill="#22211c">
  <title>How a booking moves</title>
  <defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L10 5L0 10z" fill="#2f6f73"/></marker></defs>
  <rect width="800" height="380" fill="#f6f4ee"/>
  <g fill="none" stroke="#2f6f73" stroke-width="2.5" marker-end="url(#tip)">
    <path d="M210 118H310"/><path d="M485 118H585"/><path d="M400 158V240"/><path d="M485 282H585"/><path d="M675 240V160"/>
  </g>
${box(40, 80, "Booking page", "dates and guests", "#cfe3e1")}
${box(315, 80, "Prices", "checks what is free", "#fbe3b6")}
${box(590, 80, "Confirmation", "email and calendar", "#cfe3e1")}
${box(315, 244, "Hold", "kept for 10 minutes", "#fffdf8")}
${box(590, 244, "Payment", "card or invoice", "#fbe3b6")}
</svg>`;

const HOUR = 3_600_000;
const make = (now: number, id: string, kind: string, title: string, versions: readonly { ago: number; by: string; note: string; content: string }[]) => ({
  contents: versions.map((one) => one.content),
  artifact: {
    id: `sample-${id}`,
    title,
    kind,
    session: "",
    sample: true,
    versions: versions.map(({ ago, by, note, content }, at) => ({ n: at + 1, key: `sample-${id}-${at + 1}`, at: now - ago * HOUR, by, note, size: content.length, reply: "" })),
  } satisfies Artifact,
});

export const sample = (now: number) => [
  make(now, "brief", "document", "Spring launch brief", [
    { ago: 50, by: "teammates.writer", note: "", content: BRIEF_1 },
    { ago: 27, by: "teammates.artifacts-maker", note: "Added a target for drop-off and the phone requirement", content: BRIEF_2 },
    { ago: 2, by: "teammates.artifacts-maker", note: "Moved the launch a week to 21 April and replaced the main risk", content: BRIEF_3 },
  ]),
  make(now, "calculator", "app", "Plan calculator", [
    { ago: 30, by: "teammates.artifacts-maker", note: "", content: calculator(false) },
    { ago: 26, by: "teammates.artifacts-maker", note: "Added a switch for paying yearly", content: calculator(true) },
  ]),
  make(now, "drawing", "drawing", "How a booking moves", [{ ago: 74, by: "teammates.artifacts-maker", note: "", content: DRAWING }]),
];
