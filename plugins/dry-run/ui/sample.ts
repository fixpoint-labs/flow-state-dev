/** The sample on the first screen. It is made up, lives in the page only, and is never stored. The rules decide where it stops, as with a real plan. */
import { apply, cast, type Edit, NO_PLAN, type Plan, type Reading, type Reply, type Ruling, settle } from "./rules";

const step = (who: string, text: string, tells: readonly (readonly [string, string])[] = []): Reading["steps"][number] => ({ who, text, tells: tells.map(([name, words]) => ({ who: name, words })) });
const reading: Reading = {
  title: "New prices",
  roles: [
    { name: "Product", prop: "clipboard" },
    { name: "Design", prop: "brush" },
    { name: "Marketing", prop: "megaphone" },
    { name: "Billing", prop: "coin" },
    { name: "Engineering", prop: "wrench" },
    { name: "Support", prop: "headset" },
  ],
  steps: [
    step("Product", "Product sets the new prices and writes the new terms"),
    step("Product", "Product hands both to Marketing", [["Marketing", "to Marketing"]]),
    step("Design", "Design makes the price page and sends it to Engineering", [["Engineering", "to Engineering"]]),
    step("Billing", "Billing loads the new prices"),
    step("Marketing", "Marketing writes the email and shows it to Support", [["Support", "to Support"]]),
    step("Support", "Support prepares answers"),
    step("Marketing", "Marketing emails the new terms to every customer"),
    step("Engineering", "Engineering puts the price page live"),
    step("Support", "Support answers the first questions"),
  ],
};
const SAID: Readonly<Record<string, string>> = {
  s1: "Three plans, round numbers, terms on one page. Done.",
  s2: "Here you go, Marketing. Be gentle with it.",
  s3: "The page is ready. I moved one thing a pixel, twice.",
  s4: "New prices are in. The old ones didn't put up a fight.",
  s5: "The email is written. Support, have a look before it's too late.",
  s6: "Read it. I have eleven answers ready and one deep breath.",
  s7: "Off it goes, to every customer, with terms I can stand behind.",
  s8: "The price page is live. Nothing is on fire.",
  s9: "First question of the day: “Is this real?” Yes. Yes, it is.",
  "for-s7": "I read all of it. Two commas moved. Approved.",
};
const WAITING = "I can't send this. I'm waiting on Legal, and nobody asked them.";
const RULING: Ruling = { how: "breaks", who: "Legal", what: "the new terms approved", task: "approve the new terms", step: 0, after: 1 };

/** How step `id` goes: only the email, and only until the plan has Legal in it, is short of anything. */
function played(plan: Plan, id: string): Edit {
  const index = plan.steps.findIndex((one) => one.id === id);
  const asked = plan.steps.some((one) => one.id === "for-s7");
  const reply: Reply = { doing: SAID[id]!, needs: id === "s7" && !asked ? [{ what: RULING.what, from: RULING.who, have: false, waiting: WAITING }] : [] };
  return { do: "scene", run: plan.run, step: id, ...settle(plan, index, reply, reply.needs.map(() => RULING)) };
}
/** Every step of the sample that hasn't been played. */
export const playSample = (plan: Plan): Plan => plan.scenes.filter((scene) => scene.state === "waiting").reduce((now, scene) => apply(now, played(now, scene.step), now.since), plan);

const TEXT = reading.steps.map((one) => one.text).join("\n");
const put = apply(NO_PLAN, { do: "start", id: "sample", over: "", text: TEXT, model: "", run: "sample" }, 0);
export const SAMPLE: Plan = playSample({ ...put, ...cast(TEXT, reading), phase: "acting", scenes: reading.steps.map((_, i) => ({ step: `s${i + 1}`, state: "waiting", said: "", stop: null, note: "", page: "" })) });
