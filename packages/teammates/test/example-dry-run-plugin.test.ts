/**
 * The `dry-run` example plugin in the real Teammates host: what is packed, the rules that decide
 * where a plan stops and how it is put right, and the model calls that act it out. Its screens:
 * `example-dry-run-ui.test.tsx`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { apply, asText, cast, type Edit, falls, fixed, fromTheDark, judge, known, looksLikePlan, LONGEST, MOST, NO_PLAN, onStage, type Plan, reason, Refused, type Ruling, running, sceneOf, settle, TOO_LONG, unanswered, type Verdict, unmarked } from "../../../plugins/dry-run/ui/rules";
import { SAMPLE } from "../../../plugins/dry-run/ui/sample";
import { callTool, closePlugins, openPlugin, packExample, say, scriptedModel } from "./example-plugin-host";
import { MODEL, NEED, players, READING, RULING, send, start, stored, TEXT } from "./example-dry-run-model";

const SLUG = "dry-run";
afterEach(async () => {
  vi.unstubAllEnvs();
  await closePlugins();
});

const FINE: Verdict = { stop: null, note: "", role: null };
type Line = readonly [who: string, text: string, tells?: string];
/** A plan that has been read, with nothing played yet. */
const plan = (...lines: Line[]): Plan => {
  const text = lines.map(([, words]) => words).join("\n");
  const put = apply(NO_PLAN, { do: "start", id: "p", over: "", text, model: "m", run: "r" }, 0);
  const reading = { title: "T", roles: [], steps: lines.map(([who, words, tells]) => ({ who, text: words, tells: tells === undefined ? [] : [{ who: tells, words: tells }] })) };
  return apply(put, { do: "read", run: "r", reading }, 0);
};
const ruling = (over: Partial<Ruling> = {}): Ruling => ({ how: "breaks", who: "Legal", what: "the terms approved", task: "approve the terms", step: 0, after: 0, ...over });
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
    const crowd = plan(...Array.from({ length: MOST.roles + 1 }, (_, i): Line => [`Doer${i}`, `Thing ${i}`]));
    expect(crowd.problem).toContain(`${MOST.roles + 1} people do something in that plan: Doer0`);
    expect(plan(["Ana", "Ana does it"]).problem).toContain("aren't enough steps");
    // Nothing out of a real plan is the model's refusal, and the words say so.
    const read = (text: string) => () => cast(text, { title: "", roles: [], steps: [] });
    expect(read("Ana does it\nBen does it")).toThrow("The model wouldn't act this plan out.");
    expect(read("hello")).toThrow("There are no steps in that.");
    // Somebody who only hears of things isn't one of them.
    const told = plan(...Array.from({ length: MOST.roles + 1 }, (_, i): Line => ["Ana", `Ana tells Doer${i}`, `Doer${i}`]));
    expect(told.phase).toBe("acting");
    expect(onStage(told).map((role) => role.name)).toEqual(["Ana"]);
  });
  it("keeps the plan's own words: long names and steps whole, a time that isn't a number of a step", () => {
    const long = `Ana leaves the keys ${"and so on ".repeat(20)}on the hook`;
    const now = plan(["Interdepartmental Marketing and Communications", "9.30 the doors open"], ["Interdepartmental Marketing and Communications", "2) Hang the banner"], ["Ana", long]);
    expect(now.roles.map((role) => role.name)).toEqual(["Interdepartmental Marketing and Communications", "Ana"]);
    expect(now.steps.map((step) => step.text)).toEqual(["9.30 the doors open", "Hang the banner", long]);
  });
});

describe("what stops a plan", () => {
  const now = plan(...LAUNCH);
  it("is something the plan never asks for", () => {
    const verdict = judge(now, 3, ruling({ after: 1 }));
    expect(verdict).toMatchObject({ stop: { kind: "never", what: "the terms approved", after: "s1" }, role: { name: "Legal", prop: "scales" } });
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
    expect(judge(now, 3, ruling({ how: "fine" }))).toEqual(FINE);
    expect(judge(now, 3, ruling({ who: "Marketing" }))).toEqual(FINE);
    // What anybody would sort out on the way is worth a word, not a stop.
    expect(judge(now, 3, ruling({ how: "check", what: "the customer list" }))).toEqual({ ...FINE, note: "Worth a check: the customer list." });
  });
  it("counts even when the model points at the very step that is stuck", () => {
    expect(judge(now, 3, ruling({ step: 4 })).stop?.kind).toBe("never");
  });
  it("has the role say it is waiting on whom the stop names", () => {
    const reply = (waiting: string) => ({ doing: "Sent.", needs: [{ ...NEED, have: true }, { ...NEED, waiting }] });
    expect(settle(now, 3, reply("I'm waiting on Legal."), [ruling()]).said).toBe("I'm waiting on Legal.");
    expect(settle(now, 3, reply("I'm waiting on the boss."), [ruling()]).said).toBe("I can't do this yet. I'm waiting on Legal.");
    expect(settle(now, 3, reply("I'm waiting on Legal."), [ruling({ how: "fine" })])).toEqual({ said: "Sent.", verdict: FINE });
    // And the other way round: nobody says they are stuck when they aren't.
    expect(settle(now, 3, { doing: "I can't send it yet. I'm waiting on Billing.", needs: [] }, []).said).toBe("Done. On we go.");
    expect(settle(now, 3, { doing: "I can't wait to send it.", needs: [] }, []).said).toBe("I can't wait to send it.");
  });
});

describe("a reply turned into a plan", () => {
  it("loses its Markdown marks and keeps its words, numbers and bullets", () => {
    expect(unmarked("## The plan\n1. **Pick** three *cold* teas\n   1. See [the list](https://a.b/c)\n- [ ] Run `build_all`\n> __Then__ rest\n---\n* 2 * 3 is snake_case_name\n")).toBe("The plan\n1. Pick three cold teas\n   1. See the list\n- Run build_all\nThen rest\n* 2 * 3 is snake_case_name");
    expect(unmarked("| Step | Who |\n|---|:--|\n| Write it | Ana |\n| Send it | Ben |")).toBe("Step, Who\nWrite it, Ana\nSend it, Ben");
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
    expect(end.before).toBe("s4");
  });
  it("answers two stops on the same thing with one step, before both, and two things with two", () => {
    const now = plan(["Ana", "Ana mails it"], ["Ben", "Ben prints it"]);
    const one = played(now, { 1: ruling(), 2: ruling({ what: "the approved terms" }) });
    expect(texts(one)).toEqual(["Legal: approve the terms, then tell Ana and Ben", "Ana mails it", "Ben prints it"]);
    expect(fixed(one).changes).toEqual([{ step: "for-s1", kind: "added", forSteps: ["s1", "s2"] }]);
    const two = played(now, { 1: ruling({ who: "Supplier", what: "the tiles", task: "deliver the tiles" }), 2: ruling({ who: "Supplier", what: "the cabinets", task: "deliver the cabinets" }) });
    expect(fixed(two).changes).toHaveLength(2);
    const papers = played(now, { 1: ruling({ what: "the signed lease", task: "sign the lease" }), 2: ruling({ what: "the signed contract", task: "sign the contract" }) });
    expect(fixed(papers).changes).toHaveLength(2);
  });
  it("moves a late step up, unless it builds on something in between: then the stuck one waits", () => {
    const late = (between: Line) => played(plan(["Builder", "Builder closes the walls"], between, ["Inspector", "Inspector checks the wiring"]), { 1: ruling({ who: "Inspector", step: 3 }) });
    expect(texts(late(["Painter", "Painter paints"]))).toEqual(["Inspector checks the wiring", "Builder closes the walls", "Painter paints"]);
    const waits = late(["Electrician", "Electrician hands the papers to Inspector", "Inspector"]);
    expect(texts(waits)).toEqual(["Electrician hands the papers to Inspector", "Inspector checks the wiring", "Builder closes the walls"]);
    expect(fixed(waits).changes).toEqual([{ step: "s1", kind: "moved", forSteps: ["s1"] }]);
  });
  it("keeps a doer's steps in their order when they have to wait", () => {
    const now = plan(["Builder", "Builder closes the walls"], ["Builder", "Builder paints the walls"], ["Electrician", "Electrician hands the papers to Inspector", "Inspector"], ["Inspector", "Inspector checks the wiring"]);
    const order = ["Electrician hands the papers to Inspector", "Inspector checks the wiring", "Builder closes the walls", "Builder paints the walls"];
    expect(texts(played(now, { 1: ruling({ who: "Inspector", step: 4 }) }))).toEqual(order);
    expect(texts(played(now, { 1: ruling({ who: "Inspector", step: 4 }), 2: ruling({ who: "Inspector", step: 4 }) }))).toEqual(order);
  });
  it("keeps what one move put in order when it makes the next, and over more runs", () => {
    const wiring = plan(["Builder", "Builder closes the walls"], ["Electrician", "Electrician installs the wiring"], ["Inspector", "Inspector checks the wiring"], ["Electrician", "Electrician tests the wiring"]);
    const inspection = ruling({ who: "Inspector", what: "the inspection", step: 3 });
    const order = ["Electrician installs the wiring", "Electrician tests the wiring", "Inspector checks the wiring", "Builder closes the walls"];
    // Both stops at once.
    expect(texts(played(wiring, { 1: inspection, 3: ruling({ who: "Electrician", what: "the test", step: 4 }) }))).toEqual(order);
    // The second one shows only after the first was fixed.
    const first = played(wiring, { 1: inspection });
    const again = apply(first, { do: "rerun", run: "r2", seen: first.version }, 0);
    expect(again.steps[0]!.text).toBe("Inspector checks the wiring");
    const second = { ...again, scenes: again.scenes.map((scene) => (scene.step === "s3" ? { ...scene, state: "done" as const, stop: judge(again, 0, ruling({ who: "Electrician", what: "the test", step: 4 })).stop } : { ...scene, state: "done" as const })) };
    expect(texts(second)).toEqual(order);
    // Two steps that wait for each other can't both go first: the second need is a note, or the fixes would never end.
    const circle = judge(again, 0, ruling({ who: "Builder", what: "the closed walls", step: 2 }));
    expect(circle).toMatchObject({ stop: null, note: "Needs the closed walls. Step 2 may come too late for it." });
  });
  it("plays a step with a note again, since the note names a step by its number", () => {
    const now = plan(["Ana", "Ana writes the menu"], ["Ben", "Ben prints the menu"], ["Cleo", "Cleo opens"]);
    const stopped = played(now, { 2: ruling({ who: "Ana", what: "the menu", step: 1 }), 3: ruling({ who: "City", what: "the permit", task: "issue the permit" }) });
    expect(sceneOf(stopped, "s2")!.note).toBe("The plan doesn't say how step 1 reaches Ben.");
    const again = apply(stopped, { do: "rerun", run: "r2", seen: stopped.version }, 0);
    expect(sceneOf(again, "s2")!.state).toBe("waiting");
  });
  it("leaves alone what the user says is covered, tells the role, and can take that back", () => {
    const stopped = played(plan(...LAUNCH), { 4: ruling() });
    const covered = apply(stopped, { do: "cover", step: "s4", on: true }, 0);
    expect(falls(covered)).toEqual([]);
    expect(known(covered, covered.steps[3]!.who, 3).at(-1)).toEqual({ number: null, how: "covered", text: "the terms approved" });
    expect(falls(apply(covered, { do: "cover", step: "s4", on: false }, 0))).toHaveLength(1);
  });
  it("covers only what the user said is covered, not the next thing that step stops at", () => {
    const now = plan(["Ana", "Ana mails it"], ["Ana", "Ana prints it"]);
    const stopped = played(now, { 1: ruling(), 2: ruling({ who: "Printer", what: "the paper", task: "deliver the paper" }) });
    const covered = apply(stopped, { do: "cover", step: "s1", on: true }, 0);
    // The covered step keeps its answer over the rerun, so it can still be taken back.
    const again = apply(covered, { do: "rerun", run: "r2", seen: covered.version }, 0);
    expect(again.scenes.filter((scene) => scene.state === "waiting").map((scene) => scene.step)).toEqual(["for-s2", "s2"]);
    expect(falls(apply(played(again), { do: "cover", step: "s1", on: false }, 0))).toHaveLength(1);
    const other = { ...covered, scenes: covered.scenes.map((scene) => (scene.step === "s1" ? { ...scene, stop: { ...scene.stop!, what: "the mailing list" } } : scene)) };
    expect(falls(other).map((fall) => fall.stop.what)).toEqual(["the mailing list", "the paper"]);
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
    // Every answer shows the run is alive.
    expect(running(apply(now, { ...late, run: "r" }, TOO_LONG - 1), TOO_LONG + 1)).toBe(true);
  });
  it("refuses in words: nothing to act out, too long, or a plan that changed in another window", () => {
    const put = (over: Partial<Extract<Edit, { do: "start" }>>): Edit => ({ do: "start", id: "q", over: "", text: "x", model: "m", run: "q", ...over });
    expect(() => apply(NO_PLAN, put({ text: "  " }), 0)).toThrow(Refused);
    expect(() => apply(NO_PLAN, put({ text: "x".repeat(LONGEST.text + 1) }), 0)).toThrow("too long");
    const stopped = played(plan(...LAUNCH), { 4: ruling() });
    expect(() => apply(stopped, put({}), 0)).toThrow("Another plan went on stage");
    expect(apply(stopped, put({ over: "p" }), 0)).toMatchObject({ id: "q", phase: "reading", scenes: [], facts: [] });
    expect(() => apply(stopped, { do: "rerun", run: "x", seen: stopped.version - 1 }, 0)).toThrow("another window");
    expect(() => apply(stopped, { do: "clear", id: "older" }, 0)).toThrow("Another plan went on stage");
    expect(() => apply(plan(...LAUNCH), { do: "clear", id: "p" }, 0)).toThrow("Wait for it to finish");
    expect(apply(stopped, { do: "clear", id: "p" }, 0).phase).toBe("none");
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
    // No words of the plan are among a model's rules, or a step could be written to change them.
    for (const { system } of calls) for (const word of ["Marketing emails", "New prices", "hands the terms", "Legal: "]) expect(system).not.toContain(word);
    expect(calls.filter((call) => call.kind === "rule")).toHaveLength(1);
    expect(new Set(calls.map((call) => call.model))).toEqual(new Set([MODEL]));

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

  it("runs only a model it allows, whatever a request names", async () => {
    const { resolver, calls } = players();
    const app = await openPlugin(SLUG, { model: resolver });
    const ask = async (model: string) => send(app, "start", { id: `for-${model}`, over: (await stored(app)).id, text: TEXT, model });
    for (const key of ["AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "OPENAI_API_KEY", "TEAMMATES_MODEL", "TEAMMATES_MODELS"]) vi.stubEnv(key, undefined);
    expect((await ask("anthropic/claude-opus-5-6")).refused).toContain("Dry Run can't use anthropic/claude-opus-5-6");
    expect(calls).toEqual([]);
    vi.stubEnv("OPENAI_API_KEY", "k");
    expect((await ask("anthropic/claude-opus-5-6")).plan.model).toBe("openai/gpt-6-luna");
    // From the same maker, when there is a key for one.
    vi.stubEnv("ANTHROPIC_API_KEY", "k");
    expect((await ask("anthropic/claude-opus-5-6")).plan.model).toBe("anthropic/claude-haiku-5-5");
    expect(new Set(calls.map((call) => call.model))).toEqual(new Set(["openai/gpt-6-luna", "anthropic/claude-haiku-5-5"]));
    // Unless whoever runs the server chose it.
    vi.stubEnv("TEAMMATES_MODELS", "openai/gpt-6-luna, anthropic/claude-opus-5-6");
    expect((await ask("anthropic/claude-opus-5-6")).plan.model).toBe("anthropic/claude-opus-5-6");
  }, 20_000);

  it("gives no teammate a tool, and none can touch the plan by asking for one", async () => {
    const { resolver: plays } = players();
    const script = scriptedModel([callTool("rerun", {}), say("Hello.")]);
    const app = await openPlugin(SLUG, { model: Object.assign((id: string) => (id === MODEL ? plays : script.resolver)(id), { resolveId: (id: string) => id }) as typeof plays });
    const { plan: before } = await start(app);
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: "teammates.writer" });
    const { requestId } = await workforce.send(session.id, "Hi");
    await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
    const offered = script.calls.flatMap((call) => call.tools);
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.filter((tool) => /dry|plan$|^(start|rerun|again|edit)$/i.test(tool))).toEqual([]);
    expect(await stored(app)).toEqual(before);
  });
});
