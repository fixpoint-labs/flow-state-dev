/**
 * An item that somebody starts runs by itself: to a plan, through its milestones, to finished. What
 * these hold is that all of it is on the item, so a run that stops, fails or loses the item leaves
 * the place, the counts and the question behind for whoever goes on.
 */
import { handler } from "@flow-state-dev/core";
import { afterEach, expect, describe, it } from "vitest";
import { z } from "zod";
import { bootApp, essaySteps, essayType, gate, reportType, until, type EssaySteps } from "./harness";

type App = Awaited<ReturnType<typeof bootApp>>;
const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
});

async function boot(steps: EssaySteps = essaySteps(), stores?: App["stores"]) {
  const noted: string[] = [];
  const note = handler({ name: "noteIt", description: "Note it.", inputSchema: z.object({ text: z.string() }), outputSchema: z.object({}), execute: ({ text }) => (noted.push(text), {}) });
  const app = await bootApp({ ...(stores === undefined ? {} : { stores }), types: () => ({ essay: essayType(steps, [note]), report: reportType() }) });
  apps.push(app);
  return { ...app, steps, noted };
}
const essay = async (who: ReturnType<App["as"]>, title = "On rivers") => {
  const { item } = await who.act("add", { type: "essay", title });
  const ref = { type: "essay", key: item.key as string };
  const see = async () => (await who.see(ref.key, "essay"))!;
  return { ref, see, until: (check: (item: NonNullable<Awaited<ReturnType<typeof see>>>) => unknown, what: string) => until(async () => { const now = await see(); return check(now) ? now : undefined; }, what).catch(async (error) => { throw new Error(`${error.message}\n${JSON.stringify(await see(), null, 1)}`); }) };
};
const start = (who: ReturnType<App["as"]>, ref: { type: string; key: string }) => who.act("press", { ...ref, press: "start" });
/** An orchestrator's tasks, as they're stored. */
const count = (ran: string[], what: string) => ran.filter((each) => each.startsWith(what)).length;

describe("a run", () => {
  it("plans, drafts, is judged and finishes, once however often it's started", async () => {
    const { as, steps } = await boot();
    const mia = as("mia");
    const item = await essay(mia);
    await Promise.all([start(mia, item.ref), start(mia, item.ref)]);
    const done = await item.until((now) => now.outcome === "published", "published");
    expect(done).toMatchObject({ status: "done", holder: null, starts: 1, plan: { lines: ["Read", "Write"] }, rounds: { plan: 1, draft: 1 } });
    expect(steps.ran.filter((each) => each !== "accept")).toEqual(["plan 1", "draft 1", "judge 1", "sources 0"]);
  });

  it("runs a milestone again with what was missing, and keeps the count on the item", async () => {
    const steps = essaySteps();
    steps.judge = ({ round }) => (round < 2 ? { verdict: "notYet", reason: "No ending." } : { verdict: "met", reason: "Now it ends." });
    const { as } = await boot(steps);
    const mia = as("mia");
    const item = await essay(mia);
    await start(mia, item.ref);
    expect((await item.until((now) => now.outcome, "published")).rounds).toEqual({ plan: 1, draft: 2 });
    expect(steps.ran).toContain("draft 2: No ending.");
  });

  it("sends finished work that isn't there yet back to the plan, and asks once that stops helping", async () => {
    const steps = essaySteps();
    steps.accept = () => ({ notYet: "Nobody read it." });
    const { as } = await boot(steps);
    const mia = as("mia");
    const item = await essay(mia);
    await start(mia, item.ref);
    const asked = await item.until((now) => now.question, "a question");
    expect(steps.ran).toContain("plan 1: Nobody read it.");
    expect(count(steps.ran, "plan")).toBe(4);
    expect(asked).toMatchObject({ outcome: null, question: { options: ["Try again", "Stop"] } });
  });
});

describe("out of rounds", () => {
  it("asks, and runs again once for one answer", async () => {
    const steps = essaySteps();
    steps.judge = () => ({ verdict: "notYet", reason: "No ending." });
    const { as } = await boot(steps);
    const [mia, leo] = [as("mia"), as("leo")];
    const item = await essay(mia);
    await start(mia, item.ref);
    const { question } = await item.until((now) => now.question, "a question");
    expect(question).toMatchObject({ number: 1, options: ["Try again", "Move on", "Stop"] });
    expect(count(steps.ran, "draft")).toBe(2);
    expect((await leo.act("answer", { ...item.ref, number: 1, answer: "Try again" })).refused).toMatch(/Only mia/);
    expect((await mia.act("answer", { ...item.ref, number: 1, answer: "Perhaps" })).refused).toMatch(/one of these/);
    await mia.act("answer", { ...item.ref, number: 1, answer: "Try again" });
    await item.until((now) => now.question?.number === 2, "the next question");
    expect(count(steps.ran, "draft")).toBe(3);
    expect((await mia.act("answer", { ...item.ref, number: 1, answer: "Try again" })).refused).toMatch(/another question/);
    await mia.act("answer", { ...item.ref, number: 2, answer: "Move on" });
    const done = await item.until((now) => now.outcome, "published");
    expect(done.movedOn).toEqual({ draft: "No ending." });
  });

  it("goes on by itself when its type says so, and never calls it met", async () => {
    const steps = essaySteps();
    steps.afterRounds = "moveOn";
    steps.judge = () => ({ verdict: "notYet", reason: "No ending." });
    const { as } = await boot(steps);
    const mia = as("mia");
    const item = await essay(mia);
    await start(mia, item.ref);
    const done = await item.until((now) => now.outcome, "published");
    expect(done.movedOn).toEqual({ draft: "No ending." });
    expect(done.history.map(({ what }) => what).join("\n")).not.toMatch(/draft: met/);
  });

  it("no longer says it went on without a milestone that was met since", async () => {
    const steps = essaySteps();
    steps.rounds = 1;
    steps.afterRounds = "moveOn";
    steps.judge = () => ({ verdict: "notYet", reason: "No ending." });
    steps.accept = ({ movedOn, rounds, judged }) => {
      if (judged?.milestone !== "sources" || rounds.draft === undefined) return null;
      if (movedOn.draft === undefined) return "published";
      steps.judge = () => ({ verdict: "met", reason: "It ends." });
      return { notYet: "It has no ending." };
    };
    const { as } = await boot(steps);
    const mia = as("mia");
    const item = await essay(mia);
    await start(mia, item.ref);
    expect((await item.until((now) => now.outcome, "published")).movedOn).toEqual({});
  });

  it("asks when the check on the finished work breaks, and says only that", async () => {
    const steps = essaySteps();
    steps.accept = () => {
      throw new Error("The editor is out.");
    };
    const { as } = await boot(steps);
    const mia = as("mia");
    const item = await essay(mia);
    await start(mia, item.ref);
    const { question } = await item.until((now) => now.question, "a question");
    expect(question!.text).toBe("The check on the finished work didn't work: The editor is out.");
  });

  it("asks what to do when a judge breaks or says it can't be met", async () => {
    const steps = essaySteps();
    steps.judge = () => ({ verdict: "perhaps" });
    const { as } = await boot(steps);
    const mia = as("mia");
    const item = await essay(mia);
    await start(mia, item.ref);
    expect((await item.until((now) => now.question, "a question")).question!.text).toMatch(/check on draft didn't work/);
    steps.judge = () => ({ verdict: "cantBeMet", reason: "The river dried up." });
    await mia.act("answer", { ...item.ref, number: 1, answer: "Try again" });
    expect((await item.until((now) => now.question?.number === 2, "a question")).question!.text).toMatch(/The river dried up/);
  });
});

describe("what's left behind", () => {
  it("goes on at the same place and count when it's stopped, and started again after a restart", async () => {
    const steps = essaySteps();
    steps.judge = () => ({ verdict: "notYet", reason: "No ending." });
    const first = await boot(steps);
    const item = await essay(first.as("mia"));
    await start(first.as("mia"), item.ref);
    await item.until((now) => now.question, "a question");
    await first.as("mia").act("press", { ...item.ref, press: "stop" });
    await item.until((now) => now.holder === null, "stopped");

    const again = await boot(essaySteps(), first.stores);
    const mia = again.as("mia");
    const see = async () => (await mia.see(item.ref.key, "essay"))!;
    expect(await see()).toMatchObject({ milestone: "draft", rounds: { draft: 2 }, question: { number: 1 } });
    await start(mia, item.ref);
    await mia.act("answer", { ...item.ref, number: 1, answer: "Try again" });
    await until(async () => (await see()).outcome, "published");
    expect(again.steps.ran.filter((each) => each !== "accept")[0]).toBe("draft 3: No ending.");
  });

  it("is refused to a run that lost the item in the middle of a step, and the first user can take it back", async () => {
    const steps = essaySteps();
    const { as } = await boot(steps);
    const [mia, leo] = [as("mia"), as("leo")];
    const held = gate<string>();
    const drafting = gate<void>();
    steps.draft = ({ item }) => (item.forUser === "mia" && item.starts === 1 ? (drafting.release(), held.held) : `by ${item.forUser}`);
    const other = gate<string>();
    steps.judge = ({ item }) => (item.forUser === "leo" ? other.held : { verdict: "met", reason: "Fine." });
    const item = await essay(mia);
    await start(mia, item.ref);
    await drafting.held;
    const now = await item.see();
    await leo.act("press", { ...item.ref, press: "takeOver", seen: { goal: 0, criteria: 0 } });
    await until(async () => (await item.see()).rounds.draft === 1, "leo's draft");
    held.release("by mia, too late");
    await new Promise((resolve) => setTimeout(resolve, 200));
    const taken = await item.see();
    expect(taken).toMatchObject({ holder: "leo", starts: now.starts + 1, rounds: { draft: 1 } });
    expect(taken.history.map(({ what }) => what).join("\n")).not.toMatch(/too late/);
    await mia.act("press", { ...item.ref, press: "takeOver", seen: { goal: 0, criteria: 0 } });
    const done = await item.until((back) => back.outcome, "published");
    expect(done.forUser).toBe("mia");
    other.release("nonsense");
  });

  it("says why on the item when a step throws, and doesn't run by itself again", async () => {
    const steps = essaySteps();
    steps.draft = () => {
      throw new Error("The pen broke.");
    };
    const { as } = await boot(steps);
    const mia = as("mia");
    const item = await essay(mia);
    await start(mia, item.ref);
    const failed = await item.until((now) => now.holder === null, "let go");
    expect(failed.note!.text).toMatch(/The pen broke/);
    expect(count(steps.ran, "draft")).toBe(1);
    steps.draft = () => "written";
    await start(mia, item.ref);
    await item.until((now) => now.outcome, "published");
  });
});

describe("hearing", () => {
  it("acts on the 25th thing that happens, though a task hears about twenty", async () => {
    const steps = essaySteps();
    let ready = false;
    steps.judge = () => (ready ? { verdict: "met", reason: "Now." } : { verdict: "notYet", reason: "The editor has it.", waits: true });
    const { as } = await boot(steps);
    const mia = as("mia");
    const item = await essay(mia);
    await start(mia, item.ref);
    await item.until((now) => now.judged?.verdict === "notYet", "waiting");
    for (let n = 1; n <= 24; n++) {
      const before = count(steps.ran, "judge");
      await mia.act("edit", { ...item.ref, title: `On rivers ${n}` });
      await until(async () => count(steps.ran, "judge") > before, `event ${n} heard`);
    }
    ready = true;
    await mia.act("edit", { ...item.ref, title: "On rivers 25" });
    await item.until((now) => now.outcome, "published");
    expect(count(steps.ran, "draft")).toBe(1);
  }, 40_000);

  it("answers a typed message with the type's own tool, and refuses one when nobody runs the item", async () => {
    const steps = essaySteps();
    steps.judge = () => ({ verdict: "notYet", reason: "The editor has it.", waits: true });
    const { as, script, noted } = await boot(steps);
    const mia = as("mia");
    const item = await essay(mia);
    expect((await mia.act("message", { ...item.ref, text: "Hello?" })).refused).toMatch(/isn't running/);
    await start(mia, item.ref);
    await item.until((now) => now.judged, "waiting");
    script.orchestrator.calls.push({ toolName: "noteIt", args: { text: "blue" } });
    expect((await mia.act("message", { ...item.ref, text: "Note that it is blue." })).refused).toBeUndefined();
    await until(async () => noted.includes("blue"), "the tool ran");
    expect(script.orchestrator.heard.join()).toMatch(/Note that it is blue/);
    await until(async () => script.orchestrator.results.length > 0, "an answer");
    expect(script.orchestrator.heard).toHaveLength(1);
    // Somebody else's words never reach a run that isn't theirs.
    expect((await as("leo").act("message", { ...item.ref, text: "Paint it red." })).refused).toMatch(/mia runs it/);
    expect(script.orchestrator.heard.join()).not.toMatch(/red/);
  });

  it("goes on from the milestone and the count its run saved, and refuses a milestone the type doesn't have", async () => {
    const steps = essaySteps();
    const { held, release } = gate<void>();
    steps.plan = async () => (await held, ["Read"]);
    const { as } = await boot(steps);
    const mia = as("mia");
    const item = await essay(mia);
    await start(mia, item.ref);
    await until(async () => count(steps.ran, "plan") === 1 || undefined, "the plan to start");
    const save = (over: Record<string, unknown>) => mia.act("progress", { ...item.ref, start: 1, ...over });
    expect((await save({ rounds: 1 })).refused).toMatch(/at no milestone/);
    expect((await save({ milestone: "print" })).refused).toMatch(/no milestone "print".*draft, sources/);
    await save({ status: "inProgress", milestone: "draft", rounds: 1 });
    expect(await item.see()).toMatchObject({ milestone: "draft", rounds: { draft: 1 } });
    release();
    await item.until((now) => now.outcome, "published");
    expect(steps.ran.filter((each) => each.startsWith("draft"))).toEqual(["draft 2"]);
  });

  it("still closes when it finishes while a question waits", async () => {
    const steps = essaySteps();
    steps.judge = () => ({ verdict: "cantBeMet", reason: "No." });
    steps.accept = () => null;
    const { as } = await boot(steps);
    const mia = as("mia");
    const item = await essay(mia);
    await start(mia, item.ref);
    await item.until((now) => now.question, "a question");
    steps.accept = () => "published";
    await mia.act("edit", { ...item.ref, title: "Done elsewhere" });
    expect(await item.until((now) => now.outcome, "published")).toMatchObject({ question: null, holder: null });
  });
});
