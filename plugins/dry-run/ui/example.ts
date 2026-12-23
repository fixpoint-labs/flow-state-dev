/** The example on the first screen. It is made up, lives in the page only, and is never stored. The rules place its fixes, as with a real plan. */
import { apply, NO_PLAN, type Plan, type Reading } from "./rules";

const LINES: readonly (readonly [who: string, text: string])[] = [
  ["Product", "Product sets the new prices and writes the new customer terms"],
  ["Design", "Design makes the new price page"],
  ["Billing", "Billing sets up the new prices"],
  ["Marketing", "Marketing emails the new terms to every customer"],
  ["Engineering", "Engineering puts the price page live and removes the old plans"],
  ["", "Move existing customers to the new plans"],
  ["Support", "Support gets the answers to common questions"],
];
const reading: Reading = { title: "New prices", deadline: "1 March", background: ["The budget is approved"], steps: LINES.map(([who, text]) => ({ who, text })) };
const TEXT = LINES.map(([, text], i) => `${i + 1}. ${text}`).join("\n");

const run = "example";
const read = apply(apply(NO_PLAN, { do: "start", id: run, over: "", text: TEXT, keep: false, model: "", run }, 0), { do: "read", run, reading }, 0);
export const EXAMPLE: Plan = apply(
  read,
  {
    do: "review",
    run,
    findings: [
      { step: 4, how: "stops", given: 0, who: "Legal", what: "the new terms approved", task: "approve the new customer terms", after: 1, why: "Every customer gets binding terms that no lawyer has checked, and they can't be taken back." },
      { step: 4, how: "stops", given: 7, who: "Support", what: "the answers to common questions", task: "prepare answers before the email goes out", after: 1, why: "Customers write in as soon as the email lands, and Support only gets its answers three steps later." },
      { step: 5, how: "confirm", given: 0, who: "Billing", what: "a way back to the old plans", task: "confirm that the old plans can be restored", after: 3, why: "Once the old plans are removed, a billing mistake can't be undone quickly." },
    ],
  },
  0,
);
