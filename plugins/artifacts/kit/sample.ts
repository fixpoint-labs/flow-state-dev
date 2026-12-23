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

const SCREENS = (later: boolean) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Booking screens</title>
<style>
  :root { --ink: #22211c; --soft: #6b675b; --line: #dcd7c8; --paper: #f6f4ee; --card: #fffdf8; --go: #2f6f73; --mist: #cfe3e1; }
  * { box-sizing: border-box; margin: 0; }
  [data-screen] { min-height: 100vh; display: flex; flex-direction: column; background: var(--paper); color: var(--ink); font: 16px/1.45 system-ui, sans-serif; }
  .bar { display: flex; align-items: center; justify-content: space-between; padding: 18px 24px; border-bottom: 1px solid var(--line); background: var(--card); }
  .bar b { font-size: 18px; letter-spacing: -.01em; }
  .bar span { color: var(--soft); font-size: 14px; }
  .page { flex: 1; width: 100%; max-width: 1040px; margin: 0 auto; padding: 48px 24px; display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 48px; align-content: start; }
  h1 { grid-column: 1 / -1; font-size: 32px; line-height: 1.15; letter-spacing: -.02em; }
  h2 { font-size: 17px; }
  .soft { color: var(--soft); font-size: 14px; }
  .month { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; margin-top: 16px; text-align: center; }
  .month i { font-style: normal; color: var(--soft); font-size: 13px; padding-bottom: 6px; }
  .month span { padding: 12px 0; border-radius: 10px; background: var(--card); font-variant-numeric: tabular-nums; }
  .month .full { background: none; color: #b5af9f; text-decoration: line-through; }
  .month .in { background: var(--mist); }
  .month .end { background: var(--go); color: #fff; font-weight: 600; }
  .card { align-self: start; padding: 24px; border: 1px solid var(--line); border-radius: 16px; background: var(--card); display: grid; gap: 14px; }
  .sum { display: flex; justify-content: space-between; font-variant-numeric: tabular-nums; }
  .sum.all { padding-top: 14px; border-top: 1px solid var(--line); font-size: 19px; font-weight: 650; }
  .go { display: block; width: 100%; padding: 15px; border: 0; border-radius: 12px; background: var(--go); color: #fff; font: inherit; font-weight: 600; }
  .form { display: grid; align-content: start; gap: 18px; }
  .form label { display: grid; gap: 6px; font-size: 14px; font-weight: 600; }
  .form input { padding: 13px 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); font: inherit; color: inherit; }
  .count { display: flex; align-items: center; justify-content: space-between; margin-top: 20px; padding: 12px 16px; border-radius: 12px; background: var(--card); }
  .count div { display: flex; align-items: center; gap: 16px; font-weight: 600; }
  .count button { width: 40px; height: 40px; border: 1px solid var(--line); border-radius: 50%; background: none; color: inherit; font: 20px/1 system-ui; }
  .done { flex: 1; display: grid; place-content: center; justify-items: center; gap: 14px; padding: 48px 24px; text-align: center; }
  .done svg { width: 72px; height: 72px; }
  .done h1 { font-size: 30px; }
  .done p { max-width: 38ch; }
  .done .card { width: min(100%, 380px); margin-top: 12px; text-align: left; }
  @media (max-width: 700px) {
    .page { grid-template-columns: minmax(0, 1fr); gap: 24px; padding: 24px 20px; align-content: stretch; grid-template-rows: auto 1fr auto; }
    h1 { font-size: 26px; }
    .card { align-self: end; }
    .page .card { margin: 0 -20px -24px; border-width: 1px 0 0; border-radius: 20px 20px 0 0; }
  }
</style>
</head>
<body>
<section data-screen="Choose dates" data-size="390x844 1280x800">
  <header class="bar"><b>Harbour House</b><span>Step 1 of 2</span></header>
  <main class="page">
    <h1>When would you like to stay?</h1>
    <div>
      <h2>May</h2>
      <div class="month">
        <i>Mo</i><i>Tu</i><i>We</i><i>Th</i><i>Fr</i><i>Sa</i><i>Su</i>
        <span class="full">4</span><span class="full">5</span><span>6</span><span>7</span><span>8</span><span class="full">9</span><span class="full">10</span>
        <span>11</span><span>12</span><span>13</span><span class="end">14</span><span class="in">15</span><span class="in">16</span><span class="end">17</span>
        <span>18</span><span>19</span><span>20</span><span>21</span><span class="full">22</span><span class="full">23</span><span class="full">24</span>
      </div>${later ? `
      <div class="count"><span>Guests</span><div><button aria-label="One fewer">−</button>2<button aria-label="One more">+</button></div></div>` : ""}
    </div>
    <aside class="card">
      <div><h2>14 to 17 May</h2><p class="soft">3 nights${later ? ", 2 guests" : ""}</p></div>
      <div class="sum"><span>3 × $140</span><span>$420</span></div>
      <div class="sum"><span>Cleaning</span><span>$35</span></div>
      <div class="sum all"><span>In all</span><span>$455</span></div>
      <button class="go">Continue</button>
    </aside>
  </main>
</section>
<section data-screen="Your details" data-size="390x844 1280x800">
  <header class="bar"><b>Harbour House</b><span>Step 2 of 2</span></header>
  <main class="page">
    <h1>Who is coming?</h1>
    <div class="form">
      <label>Name <input value="Robin Vale"></label>
      <label>Email <input value="robin@example.com"></label>
      <label>Card number <input value="4242 4242 4242 4242"></label>
      <p class="soft">No account needed. We send the booking to your email.</p>
    </div>
    <aside class="card">
      <div><h2>14 to 17 May</h2><p class="soft">3 nights${later ? ", 2 guests" : ""}</p></div>
      <div class="sum all"><span>In all</span><span>$455</span></div>
      <button class="go">Pay $455</button>
    </aside>
  </main>
</section>
<section data-screen="Booked" data-size="390x844 1280x800">
  <header class="bar"><b>Harbour House</b><span>Booking HH-2041</span></header>
  <main class="done">
    <svg viewBox="0 0 72 72" fill="none"><circle cx="36" cy="36" r="36" fill="#cfe3e1"/><path d="M22 37l10 10 19-21" stroke="#2f6f73" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <h1>See you on 14 May</h1>
    <p class="soft">The address and the door code are in your email. You can cancel for free until 7 May.</p>
    <div class="card"><div class="sum"><span>Arrive</span><span>Thu 14 May, from 15:00</span></div><div class="sum"><span>Leave</span><span>Sun 17 May, by 11:00</span></div></div>
  </main>
</section>
</body>
</html>`;

const HOUR = 3_600_000;
const make = (now: number, id: string, kind: string, title: string, versions: readonly { ago: number; by: string; note: string; content: string }[]) => ({
  contents: versions.map((one) => one.content),
  artifact: {
    id: `sample-${id}`,
    title,
    kind,
    sample: true,
    versions: versions.map(({ ago, by, note, content }, at) => ({ n: at + 1, key: `sample-${id}-${at + 1}`, at: now - ago * HOUR, by, note, size: content.length, session: "", reply: "" })),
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
  make(now, "screens", "design", "Booking screens", [
    { ago: 29, by: "teammates.artifacts-maker", note: "", content: SCREENS(false) },
    { ago: 28, by: "teammates.artifacts-maker", note: "Added the number of guests to choosing dates", content: SCREENS(true) },
  ]),
  make(now, "drawing", "drawing", "How a booking moves", [{ ago: 74, by: "teammates.artifacts-maker", note: "", content: DRAWING }]),
];
