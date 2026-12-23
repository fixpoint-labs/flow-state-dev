/**
 * The `dry-run` example plugin in the real Teammates host: what is packed, the rules that decide
 * where a plan stops and how it is put right, and the model calls that act it out. Its screens:
 * `example-dry-run-ui.test.tsx`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { apply, asText, cast, type Edit, falls, fixed, fromTheDark, judge, known, looksLikePlan, LONGEST, MOST, NO_PLAN, type Plan, reason, Refused, type Ruling, running, sceneOf, settle, TOO_LONG, unanswered, type Verdict } from "../../../plugins/dry-run/ui/rules";
import { SAMPLE } from "../../../plugins/dry-run/ui/sample";
import { closePlugins, openPlugin, packExample } from "./example-plugin-host";
import { NEED, players, READING, RULING, send, start, stored, TEXT } from "./example-dry-run-model";

const SLUG = "dry-run";
afterEach(closePlugins);

const FINE: Verdict = { stop: null, note: "", role: null };
type Line = readonly [who: string, text: string, tells?: string];
/** A plan that has been read, with nothing played yet. */
const plan = (...lines: Line[]): Plan => {
  const text = lines.map(([, words]) => words).join("\n");
  const put = apply(NO_PLAN, { do: "start", id: "p", over: "", text, model: "m", run: "r" }, 0);
  const reading = { title: "T", roles: [], steps: lines.map(([who, words, tells]) => ({ who, text: words, tells: tells === undefined ? [] : [{ who: tells, words: tells }] })) };
  return apply(put, { do: "read", run: "r", reading }, 0);
};
const ruling = (over: Partial<Ruling> = {}): Ruling => ({ stops: true, who: "Legal", what: "the terms approved", task: "approve the terms", step: 0, after: 0, ...over });
/** `now` with every waiting step played: as `rulings` says for a step's number, else fine. */
const played = (now: Plan, rulings: Record<number, Ruling> = {}): Plan =>
  now.steps.reduce((held, step, i) => {
    if (sceneOf(held, step.id)?.state !== "waiting") return held;
    const index = held.steps.findIndex((one) => one.id === step.id);
    return apply(held, { do: "scene", run: held.run, step: step.id, said: "Ok.", verdict: rulings[i + 1] === undefined ? FINE : judge(held, index, rulings[i + 1]!) }, 0);
  }, now);
const texts = (now: Plan) => fixed(now).steps.map((step) => step.text);

const LAUNCH: Line[] = [
  ["Product", "Product writes the terms"],
  ["Product", "Product hands them to Marketing", "Marketing"],
  ["Billing", "Billing loads the prices"],
  ["Marketing", "Marketing sends the email"],
];

describe("what a role knows", () => {
  it("is what it did and what the plan's own words told it, and nothing else", () => {
    const now = plan(...LAUNCH);
    const marketing = now.roles.find((role) => role.name === "Marketing")!.id;
    expect(known(now, marketing, 3)).toEqual([{ number: 2, how: "heard", text: "Product hands them to Marketing" }]);
    expect(known(now, marketing, 1)).toEqual([]);
  });
  it("drops a hand-over whose words aren't in the plan", () => {
    const { steps } = cast("Ana writes it\nBen reads it", { title: "", roles: [], steps: [{ who: "Ana", text: "Ana writes it", tells: [{ who: "Ben", words: "tells Ben" }] }, { who: "Ben", text: "Ben reads it", tells: [] }] });
    expect(steps[0]!.tells).toEqual([]);
  });
  it("gives a step nobody is named for to the user, and says so only when the words don't", () => {
    const now = plan(["You", "Book the hall"], ["", "I bring the cake"], ["the Design team", "Draw a poster"], ["Design", "Hang it"]);
    expect(now.roles.map((role) => role.name)).toEqual(["You", "Design team"]);
    expect(now.steps.map((step) => step.named)).toEqual([false, true, true, true]);
  });
  it("says how much too long a plan is, and leaves nothing out quietly", () => {
    const many = plan(...Array.from({ length: MOST.steps + 2 }, (_, i): Line => ["Ana", `Ana does thing ${i}`]));
    expect(many).toMatchObject({ phase: "unread", problem: expect.stringContaining(`has ${MOST.steps + 2} steps`) });
    const crowd = plan(...Array.from({ length: MOST.roles + 1 }, (_, i): Line => [`Person${i}`, `Thing ${i}`]));
    expect(crowd.problem).toContain(`has ${MOST.roles + 1} roles`);
    expect(plan(["Ana", "Ana does it"]).problem).toContain("aren't enough steps");
  });
});

describe("what stops a plan", () => {
  const now = plan(...LAUNCH);
  it("is something the plan never asks for", () => {
    const verdict = judge(now, 3, ruling({ after: 1 }));
    expect(verdict).toMatchObject({ stop: { kind: "never", what: "the terms approved", after: "s1" }, role: { name: "Legal", prop: "scales", planned: false } });
    const [fall] = falls(played(now, { 4: ruling() }));
    expect(reason(played(now, { 4: ruling() }), fall!)).toBe("The plan never asks Legal.");
  });
  it("names the thing when the plan has the role, but not for that", () => {
    const stopped = played(now, { 4: ruling({ who: "billing team", what: "the customer list", task: "export the customer list" }) });
    expect(reason(stopped, falls(stopped)[0]!)).toBe("The plan never asks Billing for the customer list.");
    expect(fromTheDark(stopped, falls(stopped)[0]!)).toBe("Not one step asks me for that.");
    expect(stopped.roles).toHaveLength(3);
  });
  it("is something that comes too late", () => {
    const late = plan(["Builder", "Builder closes the walls"], ["Painter", "Painter paints"], ["Inspector", "Inspector checks the wiring"]);
    const stopped = played(late, { 1: ruling({ who: "inspector", what: "the wiring checked", step: 3 }) });
    expect(reason(stopped, falls(stopped)[0]!)).toBe("The plan only gets to that in step 3, from the inspector.");
  });
  it("is never something the plan already covers, or may cover", () => {
    expect(judge(now, 3, ruling({ who: "Product", step: 2 }))).toEqual(FINE);
    expect(judge(now, 3, ruling({ who: "Billing", what: "the prices", step: 3 }))).toEqual({ ...FINE, note: "The plan doesn't say how step 3 reaches Marketing." });
    // The model overlooked step 3; the words don't.
    expect(judge(now, 3, ruling({ who: "Billing", what: "the loaded prices" }))).toEqual({ ...FINE, note: "Needs the loaded prices. Check that step 3 covers it." });
    // Another role's later step isn't sure enough.
    expect(judge(now, 1, ruling({ step: 4 })).stop).toBeNull();
    expect(judge(now, 3, ruling({ stops: false }))).toEqual(FINE);
    expect(judge(now, 3, ruling({ who: "Marketing" }))).toEqual(FINE);
  });
  it("counts even when the model points at the very step that is stuck", () => {
    expect(judge(now, 3, ruling({ step: 4 })).stop?.kind).toBe("never");
  });
  it("has the role say it is waiting on whom the stop names", () => {
    const reply = (waiting: string) => ({ doing: "Sent.", needs: [{ ...NEED, have: true }, { ...NEED, waiting }] });
    expect(settle(now, 3, reply("I'm waiting on Legal."), [ruling()]).said).toBe("I'm waiting on Legal.");
    expect(settle(now, 3, reply("I'm waiting on the boss."), [ruling()]).said).toBe("I can't do this yet. I'm waiting on Legal.");
    expect(settle(now, 3, reply("I'm waiting on Legal."), [ruling({ stops: false })])).toEqual({ said: "Sent.", verdict: FINE });
  });
});

describe("the fixed plan", () => {
  it("adds the missing step as early as it can be done, and runs to the end with it", () => {
    const stopped = played(plan(...LAUNCH), { 4: ruling({ after: 1 }) });
    expect(texts(stopped)[1]).toBe("Legal: approve the terms, then tell Marketing");
    const again = apply(stopped, { do: "rerun", run: "r2", seen: stopped.version }, 0);
    // Only the new step and the one that stopped are played again: the others know nothing new.
    expect(again.scenes.filter((scene) => scene.state === "waiting").map((scene) => scene.step)).toEqual(["for-s4", "s4"]);
    expect(known(again, again.steps[4]!.who, 4).map((one) => one.text)).toContain("Legal: approve the terms, then tell Marketing");
    const end = played(again);
    expect(falls(end)).toEqual([]);
    expect(end.before).toEqual({ step: "s4", number: 4 });
  });
  it("answers two stops on the same thing with one step, before both, and two things with two", () => {
    const now = plan(["Ana", "Ana mails it"], ["Ben", "Ben prints it"]);
    const one = played(now, { 1: ruling(), 2: ruling({ what: "the approved terms" }) });
    expect(texts(one)).toEqual(["Legal: approve the terms, then tell Ana and Ben", "Ana mails it", "Ben prints it"]);
    expect(fixed(one).changes).toEqual([{ step: "for-s1", kind: "added", forSteps: ["s1", "s2"] }]);
    const two = played(now, { 1: ruling({ who: "Supplier", what: "the tiles", task: "deliver the tiles" }), 2: ruling({ who: "Supplier", what: "the cabinets", task: "deliver the cabinets" }) });
    expect(fixed(two).changes).toHaveLength(2);
  });
  it("moves a late step up, unless it builds on something in between: then the stuck one waits", () => {
    const late = (between: Line) => played(plan(["Builder", "Builder closes the walls"], between, ["Inspector", "Inspector checks the wiring"]), { 1: ruling({ who: "Inspector", step: 3 }) });
    expect(texts(late(["Painter", "Painter paints"]))).toEqual(["Inspector checks the wiring", "Builder closes the walls", "Painter paints"]);
    const waits = late(["Electrician", "Electrician hands the papers to Inspector", "Inspector"]);
    expect(texts(waits)).toEqual(["Electrician hands the papers to Inspector", "Inspector checks the wiring", "Builder closes the walls"]);
    expect(fixed(waits).changes).toEqual([{ step: "s1", kind: "moved", forSteps: ["s1"] }]);
  });
  it("leaves alone what the user says is covered, tells the role, and can take that back", () => {
    const stopped = played(plan(...LAUNCH), { 4: ruling() });
    const covered = apply(stopped, { do: "cover", step: "s4", on: true }, 0);
    expect(falls(covered)).toEqual([]);
    expect(known(covered, covered.steps[3]!.who, 3).at(-1)).toEqual({ number: null, how: "covered", text: "the terms approved" });
    expect(falls(apply(covered, { do: "cover", step: "s4", on: false }, 0))).toHaveLength(1);
  });
  it("reads as text that can be acted out again", () => {
    const now = plan(["Ana", "Ana writes it"], ["Ben", "Print it"], ["You", "Hang it on the door"]);
    expect(asText(now)).toBe("1. Ana writes it\n2. Ben: Print it\n3. Hang it on the door");
    expect(looksLikePlan(asText(now))).toBe(true);
    expect(looksLikePlan("Two things:\n- the first thing\n- the second thing")).toBe(false);
    expect(looksLikePlan("```\n- const a = 1111\n- const b = 2222\n- const c = 3333\n```")).toBe(false);
  });
});

describe("a run", () => {
  it("drops answers from another run, and can be tried again when it died halfway", () => {
    const now = plan(...LAUNCH);
    const late: Edit = { do: "scene", run: "old", step: "s1", said: "Late.", verdict: FINE };
    expect(apply(now, late, 0)).toBe(now);
    expect(running(now, TOO_LONG - 1)).toBe(true);
    expect(() => apply(now, { do: "again", run: "r2" }, 0)).toThrow("Wait for it to finish");
    const half = apply(now, { ...late, run: "r" }, 0);
    expect(unanswered(half, TOO_LONG).map((step) => step.id)).toEqual(["s2", "s3", "s4"]);
    const again = apply(half, { do: "again", run: "r2" }, TOO_LONG);
    expect(sceneOf(again, "s1")!.state).toBe("done");
    expect(running(again, TOO_LONG)).toBe(true);
  });
  it("refuses in words: nothing to act out, too long, or a plan that changed in another window", () => {
    const put = (over: Partial<Extract<Edit, { do: "start" }>>): Edit => ({ do: "start", id: "q", over: "", text: "x", model: "m", run: "q", ...over });
    expect(() => apply(NO_PLAN, put({ text: "  " }), 0)).toThrow(Refused);
    expect(() => apply(NO_PLAN, put({ text: "x".repeat(LONGEST.text + 1) }), 0)).toThrow("too long");
    const stopped = played(plan(...LAUNCH), { 4: ruling() });
    expect(() => apply(stopped, put({}), 0)).toThrow("Another plan went on stage");
    expect(apply(stopped, put({ over: "p" }), 0)).toMatchObject({ id: "q", phase: "reading", scenes: [], facts: [] });
    expect(() => apply(stopped, { do: "rerun", run: "x", seen: stopped.version - 1 }, 0)).toThrow("another window");
  });
});

describe("the sample", () => {
  it("stops at step 7 on Legal by the rules, and nowhere else", () => {
    const [fall, ...rest] = falls(SAMPLE);
    expect(rest).toEqual([]);
    expect(fall!.index).toBe(6);
    expect(sceneOf(SAMPLE, fall!.step.id)!.said).toBe("I can't send this. I'm waiting on Legal, and nobody asked them.");
    expect(reason(SAMPLE, fall!)).toBe("The plan never asks Legal.");
    expect(known(SAMPLE, fall!.stop.role, SAMPLE.steps.length)).toEqual([]);
  });
});

describe("dry-run plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("acts a plan out, stops at step 7 on Legal, and runs to the end once Legal is in it", async () => {
    const { resolver, calls } = players();
    let app = await openPlugin(SLUG, { model: resolver });
    const { plan: stopped } = await start(app);
    expect(falls(stopped).map((fall) => fall.index + 1)).toEqual([7]);
    expect(sceneOf(stopped, "s7")!.said).toBe(NEED.waiting);
    expect(reason(stopped, falls(stopped)[0]!)).toBe("The plan never asks Legal.");

    // Marketing was given its own page, and nothing it wasn't told.
    const marketing = calls.find((call) => call.kind === "play" && call.prompt.includes("Your step now: Marketing emails"))!.prompt;
    expect(marketing).toContain("Product hands the terms to Marketing");
    for (const other of ["secret discount table", "draws the price page", "prepares answers", "Legal is"]) expect(marketing).not.toContain(other);
    expect(calls.filter((call) => call.kind === "rule")).toHaveLength(1);
    expect(new Set(calls.map((call) => call.model))).toEqual(new Set(["maker/one"]));

    // It is all still there after a restart, for this user only.
    app = await app.restart();
    expect(await stored(app)).toEqual(stopped);
    expect((await stored(app, "bob")).phase).toBe("none");

    calls.length = 0;
    const { plan: end } = await send(app, "rerun", { seen: stopped.version });
    expect(falls(end)).toEqual([]);
    expect(end.steps[1]).toMatchObject({ text: "Legal: approve the terms, then tell Marketing", change: "added" });
    // The new step, and Marketing's two: it hears from Legal now. Nobody else knows anything new.
    expect(calls.map((call) => call.kind)).toEqual(["play", "play", "play"]);
    expect(sceneOf(end, "s7")!.said).toMatch(/^Done: Marketing emails/);
  });

  it("says which steps got no answer, and plays only those again", async () => {
    const { resolver, calls, script } = players();
    script.broken.add("Design draws the price page");
    const app = await openPlugin(SLUG, { model: resolver });
    const { plan: half } = await start(app);
    expect(unanswered(half, Date.now()).map((step) => step.id)).toEqual(["s3"]);
    script.broken.clear();
    calls.length = 0;
    const { plan: whole } = await send(app, "again");
    expect(unanswered(whole, Date.now())).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("keeps the plan's text when it can't be read, and says why", async () => {
    const { resolver, script } = players();
    script.reading = "fails";
    const app = await openPlugin(SLUG, { model: resolver });
    const { plan: unread } = await start(app);
    expect(unread).toMatchObject({ phase: "unread", text: TEXT, problem: expect.stringContaining("couldn't be read") });
    script.reading = { ...READING, steps: READING.steps.slice(0, 1) };
    expect((await start(app, unread.id)).plan.problem).toContain("aren't enough steps");
  });

  it("answers a plan started over another window's in words, runs no model for it, and changes nothing", async () => {
    const { resolver, calls } = players();
    const app = await openPlugin(SLUG, { model: resolver });
    const { plan: first } = await start(app);
    calls.length = 0;
    const second = await start(app, "");
    expect(second.refused).toContain("Another plan went on stage");
    expect(second.plan).toEqual(first);
    expect(calls).toEqual([]);
  });

  it("stores no stop the rules refuse, whatever the model says", async () => {
    const { resolver, script } = players();
    script.ruling = { ...RULING, who: "Product", step: 2 };
    const app = await openPlugin(SLUG, { model: resolver });
    expect(falls((await start(app)).plan)).toEqual([]);
  });
});
