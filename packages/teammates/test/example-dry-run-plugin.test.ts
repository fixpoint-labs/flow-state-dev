/**
 * The `dry-run` example plugin: its rules, which decide what a gap does to a plan, and the packed
 * plugin in the real host with a scripted model. Its screens: `example-dry-run-ui.test.tsx`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { apply, asDraft, asText, type Finding, handover, headline, LONGEST, looksLikePlan, MOST, NO_PLAN, openGaps, people, placeOf, type Plan, Refused, request, running, TOO_LONG, unmarked, unowned } from "../../../plugins/dry-run/ui/rules";
import { EXAMPLE } from "../../../plugins/dry-run/ui/example";
import { callTool, closePlugins, openPlugin, packExample, say, scriptedModel } from "./example-plugin-host";
import { checker, LEGAL, MODEL, READING, send, start, stored, TEXT } from "./example-dry-run-model";

const SLUG = "dry-run";
const KEYS = ["AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "OPENAI_API_KEY", "TEAMMATES_MODEL", "TEAMMATES_MODELS"];
beforeEach(() => {
  for (const key of KEYS) vi.stubEnv(key, undefined);
  // No model is called with it: the scripted one answers.
  vi.stubEnv("OPENAI_API_KEY", "test");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await closePlugins();
});

// --- The rules --------------------------------------------------------------------------------

const STEPS = ["Builder tears out the kitchen", "Electrician lays the wiring", "Builder closes the walls", "Tiler tiles the floor", "Inspector checks the wiring", "Painter paints"];
const finding = (over: Partial<Finding> = {}): Finding => ({ step: 3, how: "stops", given: 0, who: "Building office", what: "the building permit", task: "issue the permit", after: 0, why: "Work without a permit is stopped.", ...over });
const reading = (steps = STEPS) => ({ title: "New kitchen", deadline: "", background: [], steps: steps.map((text) => ({ who: text.split(" ")[0]!, text })) });
const putOn = (steps = STEPS): Plan => apply(apply(NO_PLAN, { do: "start", id: "p", over: "", text: steps.join("\n"), keep: false, model: "m", run: "r" }, 0), { do: "read", run: "r", reading: reading(steps) }, 0);
const checked = (...findings: Finding[]): Plan => apply(putOn(), { do: "review", run: "r", findings }, 0);
const settle = (plan: Plan, as: "open" | "planned" | "settled" | "dismissed", at = 0) => apply(plan, { do: "settle", gap: plan.gaps[at]!.id, as }, 0);
const words = (plan: Plan) => plan.steps.map((step) => step.text);

describe("what a plan lacks", () => {
  it("raises what no step gives, and nothing that an earlier step already does", () => {
    expect(checked(finding()).gaps).toMatchObject([{ kind: "stops", state: "open", step: "s3", later: null }]);
    expect(checked(finding({ given: 2 })).gaps).toEqual([]);
    expect(checked(finding({ given: 3 })).gaps).toEqual([]);
  });
  it("leaves out what names no step, nobody or nothing", () => {
    expect(checked(finding({ step: 0 }), finding({ step: 7 }), finding({ step: 1.5 }), finding({ who: " " }), finding({ what: "" }), finding({ task: "." })).gaps).toEqual([]);
  });
  it("raises the same thing once, the gravest first, and a readable number of them", () => {
    const plan = checked(finding({ how: "confirm", who: "Supplier", what: "the tiles", task: "deliver the tiles", step: 4 }), finding(), finding({ step: 6, what: "a building permit" }));
    expect(plan.gaps.map((gap) => gap.who)).toEqual(["Building office", "Supplier"]);
    const many = checked(...Array.from({ length: 20 }, (_, i) => finding({ who: `Office ${i}` })));
    expect(many.gaps).toHaveLength(MOST.gaps);
  });
  it("says who needs to do what", () => {
    expect(headline(checked(finding()).gaps[0]!)).toBe("The building office needs to issue the permit");
    expect(headline(checked(finding({ who: "Legal", task: "Approve the terms." })).gaps[0]!)).toBe("Legal needs to approve the terms");
    expect(headline(checked(finding({ who: "Dana Office" })).gaps[0]!)).toBe("Dana Office needs to issue the permit");
  });
});

describe("putting a gap into the plan", () => {
  it("adds the missing step as early as it can be done", () => {
    const early = checked(finding({ step: 4, after: 1 }));
    expect(placeOf(early, early.gaps[0]!)).toMatchObject({ kind: "add", number: 2 });
    const next = settle(early, "planned");
    expect(next.steps[1]).toMatchObject({ text: "Issue the permit", who: "Building office", change: "added" });
    // Nothing says when it can start, so it goes right before the step that needs it.
    const late = checked(finding());
    expect(placeOf(late, late.gaps[0]!).number).toBe(3);
  });
  it("moves a late step up when what it waits for is done by then", () => {
    const plan = checked(finding({ who: "Inspector", what: "the wiring checked", task: "check the wiring", given: 5, after: 2 }));
    expect(placeOf(plan, plan.gaps[0]!)).toMatchObject({ kind: "move", number: 3 });
    expect(words(settle(plan, "planned"))).toEqual([STEPS[0], STEPS[1], STEPS[4], STEPS[2], STEPS[3], STEPS[5]]);
  });
  it("otherwise makes the step that needs it wait", () => {
    const plan = checked(finding({ who: "Inspector", what: "the wiring checked", task: "check the wiring", given: 5, after: 4 }));
    expect(placeOf(plan, plan.gaps[0]!)).toMatchObject({ kind: "delay", number: 5 });
    expect(words(settle(plan, "planned"))).toEqual([STEPS[0], STEPS[1], STEPS[3], STEPS[4], STEPS[2], STEPS[5]]);
  });
  it("puts a missing step after the one it builds on, and makes the step that needs it wait for both", () => {
    const plan = checked(finding({ step: 1, after: 3 }));
    expect(placeOf(plan, plan.gaps[0]!)).toMatchObject({ kind: "add", number: 3 });
    const next = settle(plan, "planned");
    expect(words(next)).toEqual([STEPS[1], STEPS[2], "Issue the permit", STEPS[0], STEPS[3], STEPS[4], STEPS[5]]);
    expect(next.steps[3]!.change).toBe("moved");
    expect(words(settle(next, "open"))).toEqual(STEPS);
  });
  it("leaves the plan as it was written once every fix is taken back, whatever the order", () => {
    // Each names two steps by number, so that fixes move steps other gaps are about.
    const pairs = [[1, 3], [2, 3], [3, 5], [4, 6], [2, 0], [5, 0]] as const;
    const findings = pairs.map(([step, given], i) => finding({ step, given, who: `Office ${i}`, after: (i * 5) % 7 }));
    let at = 7;
    const pick = (most: number) => (at = (at * 48271) % 2147483647) % most;
    for (let round = 0; round < 200; round += 1) {
      let plan = checked(...findings);
      const ids = plan.gaps.map((gap) => gap.id);
      const to = (id: string, as: "open" | "planned") => plan.gaps.some((gap) => gap.id === id) && (plan = apply(plan, { do: "settle", gap: id, as }, 0));
      for (let i = 0; i < 8; i += 1) {
        to(ids[pick(ids.length)]!, pick(3) === 0 ? "open" : "planned");
        expect(new Set(plan.steps.map((step) => step.id)).size).toBe(plan.steps.length);
        for (const gap of openGaps(plan)) expect(placeOf(plan, gap).number).toBeGreaterThan(0);
      }
      while (plan.gaps.some((gap) => gap.state === "planned")) to(plan.gaps.filter((gap) => gap.state === "planned")[0]!.id, "open");
      expect(words(plan)).toEqual(STEPS);
    }
  });
  it("counts a gap as dealt with while another one's fix brings its step in time", () => {
    const plan = checked(finding({ step: 3, given: 5, who: "Inspector" }), finding({ step: 4, given: 5, who: "Insurer" }));
    const next = settle(plan, "planned");
    expect(openGaps(next)).toEqual([]);
    expect(openGaps(settle(next, "open"))).toHaveLength(2);
  });
  it("drops a gap about a step that went with another one's undo", () => {
    const first = settle(checked(finding()), "planned");
    const again = apply(apply(first, { do: "again", run: "r2", model: "m" }, 0), { do: "review", run: "r2", findings: [finding({ step: 3, who: "Architect", what: "the drawings", task: "draw the plans" })] }, 0);
    const both = settle(again, "planned");
    expect(both.steps).toHaveLength(8);
    const back = apply(both, { do: "settle", gap: first.gaps[0]!.id, as: "open" }, 0);
    expect(words(back)).toEqual(STEPS);
    expect(back.gaps.map((gap) => gap.who)).toEqual(["Building office"]);
  });
  it("takes fixes back also with others made after it", () => {
    const plan = checked(finding({ after: 1 }), finding({ who: "Inspector", what: "the wiring checked", task: "check the wiring", given: 5, after: 2 }));
    const both = settle(settle(plan, "planned", 0), "planned", 1);
    expect(both.steps).toHaveLength(7);
    expect(settle(settle(both, "open", 0), "open", 1).steps).toEqual(plan.steps);
    expect(settle(settle(both, "open", 1), "open", 0).steps).toEqual(plan.steps);
    // From a fix straight to another answer, too.
    expect(settle(both, "dismissed", 0).steps).toHaveLength(6);
  });
  it("keeps an owner through later fixes, also on the step a gap added", () => {
    const own = (plan: Plan, step: string, who: string) => apply(plan, { do: "own", id: plan.id, step, who }, 0);
    const plan = settle(checked(finding()), "planned");
    const named = own(own(plan, "s6", "Rosa"), plan.steps[2]!.id, "Dana");
    expect(named.changed).toBe(true);
    expect(named.steps.map((step) => step.who)).toEqual(["Builder", "Electrician", "Dana", "Builder", "Tiler", "Inspector", "Rosa"]);
    expect(settle(named, "open").steps.at(-1)!.who).toBe("Rosa");
  });
  it("refuses an owner that was named in a plan another window has replaced", () => {
    const newer = { ...checked(), id: "q" };
    expect(() => apply(newer, { do: "own", id: "p", step: "s1", who: "Carol" }, 0)).toThrow(/another window/);
  });
  it("wants another check once the steps have changed, and not for an answer alone", () => {
    const plan = checked(finding());
    expect(settle(plan, "planned").changed).toBe(true);
    expect(settle(plan, "settled").changed).toBe(false);
  });
});

describe("checking a plan again", () => {
  const again = (plan: Plan, ...findings: Finding[]) => apply(apply(plan, { do: "again", run: "r2", model: "m" }, 0), { do: "review", run: "r2", findings }, 0);
  it("doesn't raise what the user has dealt with, and drops an open gap that isn't found any more", () => {
    for (const as of ["settled", "dismissed", "planned"] as const) expect(openGaps(again(settle(checked(finding()), as), finding({ step: 3, what: "a building permit" })))).toEqual([]);
    expect(again(checked(finding())).gaps).toEqual([]);
  });
  it("asks nobody about a step twice, but still says when they would stop it", () => {
    const other = finding({ what: "the neighbours' consent", task: "collect signatures" });
    const plan = settle(checked(finding()), "planned");
    expect(openGaps(again(plan, { ...other, step: 4, how: "confirm" }))).toEqual([]);
    expect(openGaps(again(plan, { ...other, step: 4 }))).toHaveLength(1);
    expect(openGaps(again(plan, { ...other, step: 5, how: "confirm" }))).toHaveLength(1);
  });
  it("keeps what was settled when the plan is edited, and forgets it for another plan", () => {
    const plan = settle(checked(finding()), "settled");
    const over = (keep: boolean) => apply(plan, { do: "start", id: "q", over: "p", text: "x", keep, model: "m", run: "q" }, 0);
    expect(over(true).gaps).toMatchObject([{ state: "settled", what: "the building permit" }]);
    expect(over(false).gaps).toEqual([]);
    expect(openGaps(apply(apply(over(true), { do: "read", run: "q", reading: reading() }, 0), { do: "review", run: "q", findings: [finding()] }, 0))).toEqual([]);
  });
  it("wants another check when an answer from before an edit is taken back, since its step is gone", () => {
    const kept = apply(settle(checked(finding()), "settled"), { do: "start", id: "q", over: "p", text: "x", keep: true, model: "m", run: "q" }, 0);
    const plan = apply(apply(kept, { do: "read", run: "q", reading: reading() }, 0), { do: "review", run: "q", findings: [] }, 0);
    expect(settle(plan, "open")).toMatchObject({ gaps: [], changed: true });
  });
  it("drops an answer from an earlier run, and lets a check that died be started again", () => {
    const plan = apply(checked(finding()), { do: "again", run: "r2", model: "m" }, 0);
    expect(apply(plan, { do: "review", run: "r", findings: [] }, 0)).toBe(plan);
    expect(running(plan, TOO_LONG - 1)).toBe(true);
    expect(() => apply(plan, { do: "again", run: "r3", model: "m" }, 1)).toThrow("Wait for it to finish");
    expect(apply(plan, { do: "again", run: "r3", model: "m" }, TOO_LONG).run).toBe("r3");
  });
  it("keeps the steps and the open gaps when the model doesn't answer", () => {
    const plan = apply(apply(checked(finding()), { do: "again", run: "r2", model: "m" }, 0), { do: "review", run: "r2", findings: null }, 0);
    expect(plan).toMatchObject({ phase: "checked", problem: expect.stringContaining("didn't finish") });
    expect(plan.steps).toHaveLength(6);
    expect(openGaps(plan)).toHaveLength(1);
  });
});

describe("reading and sharing a plan", () => {
  it("gives a name one spelling, and nobody's step no owner", () => {
    const plan = apply(putOn(), { do: "clear", id: "p" }, TOO_LONG);
    const start = apply(plan, { do: "start", id: "q", over: "", text: "x\ny", keep: false, model: "m", run: "q" }, TOO_LONG);
    const read = apply(start, { do: "read", run: "q", reading: { title: "T.", deadline: "", background: [], steps: [{ who: "the Legal team", text: "1. Read it" }, { who: "legal", text: "- Sign it" }, { who: "Nobody", text: "Send it" }] } }, TOO_LONG);
    expect(read.steps.map((step) => step.who)).toEqual(["Legal team", "Legal team", ""]);
    expect(read.steps.map((step) => step.text)).toEqual(["Read it", "Sign it", "Send it"]);
    expect([people(read), unowned(read).length, read.title]).toEqual([["Legal team"], 1, "T"]);
    expect(apply(read, { do: "review", run: "q", findings: [] }, TOO_LONG).phase).toBe("checked");
  });
  it("refuses in words", () => {
    const put = (over: object) => ({ do: "start", id: "q", over: "", text: "x", keep: false, model: "m", run: "q", ...over }) as const;
    expect(() => apply(NO_PLAN, put({ text: "  " }), 0)).toThrow(Refused);
    expect(() => apply(NO_PLAN, put({ text: "x".repeat(LONGEST.text + 1) }), 0)).toThrow("too long");
    expect(() => apply(checked(), put({}), 0)).toThrow("another window");
    expect(() => apply(checked(), { do: "clear", id: "older" }, 0)).toThrow("another window");
    const read = (steps: string[], text = "a\nb") => apply(apply(NO_PLAN, put({ text }), 0), { do: "read", run: "q", reading: reading(steps) }, 0).problem;
    expect(read([])).toContain("wouldn't read this plan");
    expect(read([], "hello")).toContain("no steps");
    expect(read(["One step"])).toContain("aren't enough steps");
    expect(read(Array.from({ length: MOST.steps + 1 }, () => "A step"))).toContain(`${MOST.steps} at a time`);
  });
  it("copies the plan with what is open and what is settled", () => {
    const plan = settle(checked(finding({ after: 1 }), finding({ who: "Tiler", what: "the tiles", task: "order the tiles", step: 6, how: "confirm" })), "settled", 0);
    expect(asText(plan)).toBe(["New kitchen", STEPS.map((text, i) => `${i + 1}. ${text}`).join("\n"), "Still open:\n- Tiler needs to order the tiles (step 6, to confirm)", "Already settled:\n- The building permit (Building office)"].join("\n\n"));
    expect(handover(plan)).toContain(asText(plan));
    expect(asText(settle(checked(finding()), "planned"))).toContain("3. Building office: Issue the permit");
  });
  it("puts everything the user said of the plan into the text to edit", () => {
    const plan: Plan = { ...checked(), deadline: "1 March", background: ["The budget is approved"] };
    expect(asDraft(plan)).toBe(`New kitchen\nDeadline: 1 March\n\nAlready agreed:\n- The budget is approved\n\nSteps:\n${STEPS.map((text, i) => `${i + 1}. ${text}`).join("\n")}`);
    expect(asText(plan)).toContain("New kitchen\nDeadline: 1 March\n");
  });
  it("names an owner the step's words don't", () => {
    const start = apply(NO_PLAN, { do: "start", id: "p", over: "", text: "x\ny", keep: false, model: "m", run: "r" }, 0);
    const plan = apply(start, { do: "read", run: "r", reading: { ...reading([]), steps: [{ who: "IT", text: "Check that it works" }, { who: "Ana", text: "Ana sends it, “Save the date” before “RSVP”" }] } }, 0);
    expect(asText(plan)).toContain("1. IT: Check that it works\n2. Ana sends it, “Save the date” before “RSVP”");
  });
  it("keeps the doer's name in the words of a step when the model leaves it out", () => {
    const start = apply(NO_PLAN, { do: "start", id: "p", over: "", text: "1. Nora picks the date\n2. Legal: Review it", keep: false, model: "m", run: "r" }, 0);
    const plan = apply(start, { do: "read", run: "r", reading: { ...reading([]), steps: [{ who: "Nora", text: "picks the date" }, { who: "Legal", text: "Legal: Review it" }] } }, 0);
    expect(words(plan)).toEqual(["Nora picks the date", "Review it"]);
  });
  it("speaks of the user's own gap as theirs", () => {
    expect(headline(checked(finding({ who: "Me", task: "confirm the date" })).gaps[0]!)).toBe("You need to confirm the date");
  });
  it("writes a request that says what, for which step, and from when", () => {
    const plan = checked(finding({ who: "Legal", what: "the terms approved", task: "approve the terms", after: 1 }));
    expect(request({ ...plan, deadline: "1 March" }, plan.gaps[0]!)).toBe(
      "Hi Legal,\n\nCould you approve the terms? We need that before this step of “New kitchen”: “Builder closes the walls”.\n\nWork without a permit is stopped.\n\nYou can start once this is done: “Builder tears out the kitchen”. The deadline for all of it: 1 March. When could you have it ready?\n\nThank you",
    );
  });
  it("knows a reply that holds a plan, and takes its Markdown marks off", () => {
    expect(looksLikePlan("Sure, I'll do that.")).toBe(false);
    expect(looksLikePlan("| Who | What to do |\n| --- | --- |\n| Ana | Bakes the cake |\n| Bo | Brings the plates |")).toBe(false);
    expect(looksLikePlan("1. Write the draft\n2. Send it to Legal\n3. Publish the post")).toBe(true);
    expect(looksLikePlan("```\n- a line of code\n- a line of code\n- a line of code\n```")).toBe(false);
    expect(unmarked("## Plan\n\n1. **Nora** picks `the date`\n- [ ] _Piet_ books [the hall](https://x.y)\n| Who | What |\n| --- | --- |\n| Ana | Bakes |")).toBe("Plan\n\n1. Nora picks the date\n- Piet books the hall\nWho, What\nAna, Bakes");
  });
  it("shows an example whose gaps the rules bear out, and that can be sorted out", () => {
    expect(openGaps(EXAMPLE).map((gap) => placeOf(EXAMPLE, gap).kind)).toEqual(["add", "move", "add"]);
    const done = EXAMPLE.gaps.reduce((plan, gap) => apply(plan, { do: "settle", gap: gap.id, as: "planned" }, 0), EXAMPLE);
    expect(openGaps(done)).toEqual([]);
    const [legal, support, email] = ["Approve the new customer terms", "Support gets the answers to common questions", "Marketing emails the new terms to every customer"].map((text) => words(done).indexOf(text));
    expect(legal).toBeLessThan(email!);
    expect(support).toBeLessThan(email!);
  });
});

// --- The packed plugin --------------------------------------------------------------------------

describe("dry-run plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("finds that nobody asked Legal, puts it in the plan, and is clear after another check", async () => {
    const { resolver, calls, script } = checker();
    let app = await openPlugin(SLUG, { model: resolver });
    const { plan } = await start(app);
    expect(openGaps(plan).map(headline)).toEqual(["Legal needs to approve the new terms"]);
    expect(calls.map((call) => [call.kind, call.model])).toEqual([["read", MODEL], ["review", MODEL]]);
    // No words of the plan are among a model's rules, or a step could be written to change them.
    for (const { system } of calls) for (const word of ["Marketing emails", "New prices", "budget"]) expect(system).not.toContain(word);
    // What the plan says is settled reaches the check, and so does its deadline.
    expect(calls[1]!.user).toContain("The budget is approved");
    expect(calls[1]!.user).toContain('deadline="1 March"');
    expect((await app.client().view(viewRef("dry-run", "waiting"), {} as never)).value).toBe(1);

    // It is all still there after a restart, for this user only.
    app = await app.restart();
    expect(await stored(app)).toEqual(plan);
    expect((await stored(app, "bob")).phase).toBe("none");

    // No model is asked to put it right.
    const { plan: fixed } = await send(app, "edit", { edit: { do: "settle", gap: plan.gaps[0]!.id, as: "planned" } });
    expect(calls).toHaveLength(2);
    expect(fixed.steps[1]).toMatchObject({ who: "Legal", change: "added" });
    script.findings = [];
    const { plan: end } = await send(app, "again", { model: MODEL });
    expect([openGaps(end), end.changed]).toEqual([[], false]);
    expect(calls[2]!.user).toContain("2. [Legal] Approve the new terms");
  });

  it("tells the check what was settled and what isn't needed", async () => {
    const { resolver, calls, script } = checker();
    script.findings = [LEGAL, { ...LEGAL, who: "Support", what: "the answers", task: "prepare the answers" }];
    const app = await openPlugin(SLUG, { model: resolver });
    const { plan } = await start(app);
    await send(app, "edit", { edit: { do: "settle", gap: plan.gaps[0]!.id, as: "settled" } });
    await send(app, "edit", { edit: { do: "settle", gap: plan.gaps[1]!.id, as: "dismissed" } });
    const { plan: end } = await send(app, "again", { model: MODEL });
    expect(calls.at(-1)!.user).toMatch(/<settled>[^<]*Legal: the new terms approved\n<\/settled>\s*<decided_not_to>\n- Support: the answers/);
    expect(openGaps(end)).toEqual([]);
  });

  it("keeps the plan's text when it can't be read, and its steps when the check fails", async () => {
    const { resolver, script } = checker();
    script.reading = "fails";
    const app = await openPlugin(SLUG, { model: resolver });
    const { plan: unread } = await start(app);
    expect(unread).toMatchObject({ phase: "unread", text: TEXT, problem: expect.stringContaining("couldn't be read") });
    script.reading = READING;
    script.findings = "fails";
    const { plan: half } = await start(app, unread.id);
    expect(half).toMatchObject({ phase: "checked", problem: expect.stringContaining("didn't finish") });
    expect(half.steps).toHaveLength(4);
    script.findings = [LEGAL];
    expect((await send(app, "again", { model: MODEL })).plan).toMatchObject({ problem: "", gaps: [{ who: "Legal" }] });
  });

  it("answers a plan started over another window's in words, runs no model for it, and changes nothing", async () => {
    const { resolver, calls } = checker();
    const app = await openPlugin(SLUG, { model: resolver });
    const { plan: first } = await start(app);
    calls.length = 0;
    const second = await start(app, "");
    expect(second.refused).toContain("another window");
    expect(second.plan).toEqual(first);
    expect(calls).toEqual([]);
  });

  it("runs only a model it allows and has a key for, whatever a request names", async () => {
    const { resolver, calls } = checker();
    const app = await openPlugin(SLUG, { model: resolver });
    const check = async (model: string) => send(app, "start", { id: `for-${model}`, over: (await stored(app)).id, text: TEXT, keep: false, model });
    vi.stubEnv("OPENAI_API_KEY", undefined);
    expect((await check("openai/gpt-6-luna")).refused).toContain("no key for a model");
    expect(calls).toEqual([]);
    vi.stubEnv("OPENAI_API_KEY", "k");
    expect((await check("anthropic/claude-opus-5-6")).plan.model).toBe("openai/gpt-6-luna");
    // Allowed, but without a key.
    expect((await check("anthropic/claude-haiku-5-5")).plan.model).toBe("openai/gpt-6-luna");
    // From the same maker, when there is a key for one.
    vi.stubEnv("ANTHROPIC_API_KEY", "k");
    expect((await check("anthropic/claude-opus-5-6")).plan.model).toBe("anthropic/claude-haiku-5-5");
    // Unless whoever runs the server chose it.
    vi.stubEnv("TEAMMATES_MODELS", "openai/gpt-6-luna, anthropic/claude-opus-5-6");
    expect((await check("anthropic/claude-opus-5-6")).plan.model).toBe("anthropic/claude-opus-5-6");
    expect(new Set(calls.map((call) => call.model))).toEqual(new Set(["openai/gpt-6-luna", "anthropic/claude-haiku-5-5", "anthropic/claude-opus-5-6"]));
  }, 20_000);

  it("gives no teammate a tool, and none can touch the plan by asking for one", async () => {
    const { resolver: checks } = checker();
    const script = scriptedModel([callTool("again", {}), say("Hello.")]);
    const app = await openPlugin(SLUG, { model: Object.assign((id: string) => (id === MODEL ? checks : script.resolver)(id), { resolveId: (id: string) => id }) as typeof checks });
    const { plan: before } = await start(app);
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: "teammates.writer" });
    const { requestId } = await workforce.send(session.id, "Hi");
    await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
    const offered = script.calls.flatMap((call) => call.tools);
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.filter((tool) => /dry|plan$|^(start|again|edit)$/i.test(tool))).toEqual([]);
    expect(await stored(app)).toEqual(before);
  });
});
