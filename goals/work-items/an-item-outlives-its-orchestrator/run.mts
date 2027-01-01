/**
 * Goal check for FIX-3536: an item that somebody starts runs by itself from its plan to finished,
 * and everything that says where it is stays on the item, so its run can stop, fail, restart or lose
 * it and the work goes on from there. Legs, signal and the controls are in goal.md.
 *
 * Workstation in this process (`outside-text-gets-limited-tools/host.mts`), with one kit added: a
 * work item type whose steps this file scripts, item by item. Everything is pressed, answered and
 * read over the app's own routes.
 *
 * Run: pnpm tsx goals/work-items/an-item-outlives-its-orchestrator/run.mts
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { defineKit, handler } from "@flow-state-dev/core";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { defineWorkItemType, fileItemTask, itemTaskResources, itemTasks, milestoneInputSchema, workItems, type MilestoneInput } from "@flow-state-dev/work-items";
import { workItemView, type WorkItem } from "@flow-state-dev/work-items/browser";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { z } from "zod";
import { goal, type LegContext } from "../../lib/goal.mts";
import { loadFixture, sleep, stripIntentOverrides } from "../../lib/index.mts";
import { word } from "../../lib/pull-requests/workstation.mts";
import { obeyingModel, openTeamApp, outsideWorld, type App } from "../../webhook-routing/outside-text-gets-limited-tools/host.mts";
import { signedInUser } from "../../workstation-lab/lab.mts";

const fixture = loadFixture<{ people: [string, string]; chief: string; teammate: string }>(import.meta.url);
const ORCHESTRATOR = "packages/work-items/src/orchestrator.ts";
const TRIAL = "trial";
const pick = (from: number, to: number) => from + Math.floor(Math.random() * (to - from + 1));

type Verdict = { verdict: "met" | "notYet" | "cantBeMet"; reason: string; waits?: boolean };
/** What one item's steps do, and each run of them. */
interface Script {
  rounds: number;
  plan: (input: MilestoneInput) => string[];
  act: (input: MilestoneInput) => Promise<string | null> | string | null;
  judge: (input: MilestoneInput) => Verdict;
  accept: (item: WorkItem) => string | null | { notYet: string };
  files: boolean;
  ran: { step: string; round: number; reason: string | null; user: string }[];
}
const met = (reason = "It's there."): Verdict => ({ verdict: "met", reason });
const notYet = (reason: string, waits = false): Verdict => ({ verdict: "notYet", reason, ...(waits ? { waits } : {}) });
/** The last milestone is behind it. */
const allMet = ({ judged }: WorkItem) => (judged?.milestone === "checked" && judged.verdict === "met" ? "finished" : null);

/** Every item's script, by key. In this process, as a service an act calls would be. */
const scripts = new Map<string, Script>();
const noted = new Map<string, string[]>();
const ROUNDS = 3;

/** The type: a plan, work that's done and judged, and a last check that only a judge passes. */
const trial = defineWorkItemType({
  name: TRIAL,
  description: "Work this check scripts.",
  goal: "What the script says",
  outcomes: ["finished"],
  plan: { act: step("plan", (script, input) => script.plan(input)) },
  milestones: {
    worked: { rounds: ROUNDS, act: (installation) => step("worked", async (script, input, ctx) => (script.files ? fileLines(installation, input, ctx) : script.act(input)), installation), judge: step("judged", (script, input) => script.judge(input)) },
    checked: { judge: step("checked", () => met()) },
  },
  accept: handler({ name: "goal-trial-accept", inputSchema: z.any(), outputSchema: z.any(), resources: {}, execute: (item) => scripts.get((item as WorkItem).key)?.accept(item as WorkItem) ?? null }),
  tools: [
    handler({
      name: "noteDown",
      description: "Note something down.",
      inputSchema: z.object({ about: z.string(), text: z.string() }),
      outputSchema: z.object({ noted: z.number() }),
      execute: ({ about, text }) => ({ noted: noted.set(about, [...(noted.get(about) ?? []), text]).get(about)!.length }),
    }),
  ],
});
function step(name: string, run: (script: Script, input: MilestoneInput, ctx: any) => unknown, installation?: WorkerInstallation) {
  return handler({
    name: `goal-trial-${name}`,
    inputSchema: milestoneInputSchema,
    outputSchema: z.any(),
    ...(installation === undefined ? {} : { resources: itemTaskResources(installation) }),
    execute: async (input: MilestoneInput, ctx: any) => {
      const script = scripts.get(input.item.key)!;
      script.ran.push({ step: name, round: input.round, reason: input.reason, user: ctx.session.identity.userId });
      return run(script, input, ctx);
    },
  } as never) as never;
}
/** File each line of the plan, `<worker>: <goal>`, twice over, then say how each is. */
async function fileLines(installation: WorkerInstallation, { item }: MilestoneInput, ctx: any): Promise<string> {
  for (const line of item.plan!.lines) {
    const [assignee, what] = line.split(": ") as [string, string];
    for (let n = 0; n < 2; n++) await fileItemTask(ctx, installation, item, { line, assignee, goal: what });
  }
  return `filed ${(await itemTasks(ctx, item)).length}`;
}

async function setup({ scratch, defer }: LegContext) {
  stripIntentOverrides();
  const root = join(scratch, "workstation");
  mkdirSync(root, { recursive: true });
  const model = obeyingModel();
  const world = outsideWorld();
  defer(() => world.close());
  const trials = () => defineKit({ name: "goal-trials", requires: [workItems], contributes: () => ({ [workItems.slots.types]: { [TRIAL]: trial } }), install: () => ({ flows: [] }) } as never)();
  const plugin = { mixin: `poster-${word()}`, tool: `post_${word()}` };
  const boot = (): Promise<App> => openTeamApp({ root, model, plugin, tools: { [fixture.chief]: [], [fixture.teammate]: [] }, kits: [trials()], user: signedInUser });
  let app = await boot();
  defer(() => app.close());

  const act = async (user: string, action: string, input: unknown): Promise<any> => {
    const sent = await app.as(user).flow("work-item").send(action, input, { sessionId: oneOffSessionId() });
    const settled = await sent.result({ pollMs: 10, timeoutMs: 20_000 });
    if (settled.status !== "completed") throw new Error(`${action}: ${settled.status} ${JSON.stringify(settled.error)}`);
    return settled.output;
  };
  const [alice, bob] = fixture.people;
  const see = async (key: string): Promise<WorkItem> => (await app.as(alice).view(workItemView(), { type: TRIAL, key })).value!;
  /** An agreed item of Alice's, with a script of its own. */
  const add = async (over: Partial<Script> = {}) => {
    const { item, refused } = await act(alice, "add", { type: TRIAL, title: `Try ${word()} ${word()}` });
    if (item == null) throw new Error(`setup: add was refused: ${refused}`);
    const script: Script = { rounds: ROUNDS, plan: () => [word(), word()], act: ({ round }) => `did it ${round}`, judge: () => met(), accept: allMet, files: false, ran: [], ...over };
    scripts.set(item.key, script);
    const ref = { type: TRIAL, key: item.key as string };
    return {
      ref, script, title: item.title as string,
      see: () => see(ref.key),
      press: (user: string, press: string) => act(user, "press", { ...ref, press, seen: { goal: 0, criteria: 0 } }),
      answer: (user: string, number: number, answer: string) => act(user, "answer", { ...ref, number, answer }),
      /** How many times a step has run. */
      runs: (name: string) => script.ran.filter((each) => each.step === name).length,
      /** The item once `check` holds, or as it is when it never does. */
      once: async (check: (item: WorkItem) => unknown, ms = 15_000): Promise<WorkItem> => {
        for (const end = Date.now() + ms; ; await sleep(20)) {
          const now = await see(ref.key);
          if (check(now) || Date.now() > end) return now;
        }
      },
    };
  };
  return {
    act, add, model, alice, bob,
    app: () => app,
    /** Close the app and start it again on the same files. */
    restart: async () => {
      await app.close();
      app = await boot();
    },
  };
}
type Leg = LegContext & Awaited<ReturnType<typeof setup>>;

await goal("work-items › an item outlives its orchestrator", { model: "n/a (scripted)", issue: "FIX-3536" })
  .control("no-start-number", { patches: [{ module: "packages/work-items/src/writes.ts", from: " \\|\\| record\\.starts !== start", to: "" }], mustFail: ["e:late-write-refused"], legs: ["e"] })
  .control("rounds-in-session", {
    // The run keeps its own count, and never the item's.
    patches: [
      { module: ORCHESTRATOR, from: "const ran = record\\.rounds\\[next\\.milestone\\] \\?\\? 0;", to: "const ran = (globalThis as any).goalRounds?.[`${turn.key}:${turn.start}:${next.milestone}`] ?? 0;" },
      { module: ORCHESTRATOR, from: "rounds: \\{ \\.\\.\\.record\\.rounds, \\[milestone\\]: turn\\.round \\}", to: "rounds: (((globalThis as any).goalRounds ??= {})[`${turn.key}:${turn.start}:${milestone}`] = turn.round, record.rounds)" },
    ],
    mustFail: ["d:counts-on"],
    alsoRed: ["d:same-place"],
    legs: ["d"],
  })
  .setup(setup)
  .leg("a", "starting twice makes one run, and it finishes by itself", async ({ add, alice, equal, evidence }: Leg) => {
    const item = await add();
    await Promise.all([item.press(alice, "start"), item.press(alice, "start")]);
    const done = await item.once((now) => now.outcome !== null);
    equal("finished", [done.status, done.outcome, done.holder], ["done", "finished", null], "the item");
    equal("one-run", [done.starts, ...["plan", "worked", "judged", "checked"].map(item.runs)], [1, 1, 1, 1, 1], "starts, and the times each step ran");
    evidence(`${item.ref.key}: ${done.history.map(({ what }) => what).join(" · ")}`);
  })
  .leg("b", "a judge that says not yet runs the milestone again, and the count is on the item", async ({ add, alice, equal, evidence }: Leg) => {
    const [needs, missing] = [pick(2, ROUNDS), `No ${word()}`];
    const item = await add({ judge: ({ round }) => (round < needs ? notYet(missing) : met()) });
    await item.press(alice, "start");
    const done = await item.once((now) => now.outcome !== null);
    equal("counted", [done.outcome, done.rounds.worked, item.runs("worked")], ["finished", needs, needs], "the outcome, the item's count and the runs");
    equal("told-why", item.script.ran.filter(({ step: name }) => name === "worked").map(({ reason }) => reason), [null, ...Array(needs - 1).fill(missing)], "the reason each run was given");
    evidence(`met on round ${needs}`);
  })
  .leg("c", "out of rounds it asks, and the answer counts once", async ({ add, alice, bob, check, equal, evidence }: Leg) => {
    const missing = `No ${word()}`;
    const item = await add({ judge: () => notYet(missing) });
    await item.press(alice, "start");
    const asked = await item.once((now) => now.question !== null);
    equal("asks", [asked.question?.number, item.runs("worked")], [1, ROUNDS], "the question, and the runs before it");
    check("says-what", asked.question?.text.includes(missing) === true, `the question doesn't say what's missing: ${asked.question?.text}`);
    await item.answer(bob, 1, "Try again");
    await sleep(300);
    equal("only-yours", [(await item.see()).question?.number, item.runs("worked")], [1, ROUNDS], "after somebody else answered");
    await Promise.all([item.answer(alice, 1, "Try again"), item.answer(alice, 1, "Try again")]);
    equal("counts-once", [(await item.once((now) => now.question?.number === 2)).question?.number, item.runs("worked")], [2, ROUNDS + 1], "after two of the same answer");
    await item.answer(alice, 1, "Move on");
    await sleep(300);
    equal("old-one-refused", [(await item.see()).question?.number, (await item.see()).milestone], [2, "worked"], "after an answer to the question before");
    await item.answer(alice, 2, "Move on");
    const done = await item.once((now) => now.outcome !== null);
    equal("moved-on", [done.outcome, done.movedOn], ["finished", { worked: missing }], "the outcome, and what was left open");
    evidence(`asked: ${asked.question?.text}`);
  })
  .leg("d", "stopped, then started again after a restart, it goes on at the same milestone and count", async ({ add, alice, restart, equal, evidence }: Leg) => {
    const missing = `No ${word()}`;
    const item = await add({ act: ({ round }) => (round === 1 ? "did it once" : null), judge: () => notYet(missing) });
    await item.press(alice, "start");
    await item.once(() => item.runs("worked") === 2);
    await item.press(alice, "stop");
    await item.once((now) => now.holder === null);
    await restart();
    const before = await item.see();
    equal("same-place", [before.milestone, before.rounds.worked, before.judged?.reason], ["worked", 1, missing], "the item after the restart");
    item.script.ran.length = 0;
    Object.assign(item.script, { act: () => "did it again", judge: () => met() });
    await item.press(alice, "start");
    const done = await item.once((now) => now.outcome !== null);
    equal("counts-on", [item.runs("plan"), item.script.ran.find(({ step: name }) => name === "worked")], [0, { step: "worked", round: 2, reason: missing, user: alice }], "plans written again, and the first work after it");
    equal("finished", done.outcome, "finished", "the outcome");
    evidence(`went on with round 2 of ${before.milestone}`);
  })
  .leg("e", "a takeover in the middle of a turn ends the first run, and the first person can take it back", async ({ add, alice, bob, equal, evidence }: Leg) => {
    const late = `late ${word()}`;
    let release!: (line: string) => void;
    const held = new Promise<string>((resolve) => (release = resolve));
    let bobs!: () => void;
    const bobWorked = new Promise<void>((resolve) => (bobs = resolve));
    const item = await add({
      act: ({ item: { starts } }) => (starts === 1 ? held : starts === 2 ? (bobs(), `by ${bob}`) : `by ${alice} again`),
      judge: ({ item: { starts } }) => (starts === 2 ? notYet("Somebody has to look.", true) : met()),
    });
    await item.press(alice, "start");
    await item.once(() => item.runs("worked") === 1);
    await item.press(bob, "takeOver");
    await Promise.race([bobWorked, sleep(15_000)]);
    equal("bob-has-it", [(await item.once((now) => now.judged !== null)).holder, (await item.see()).starts], [bob, 2], "the item after the takeover");
    await item.press(alice, "takeOver");
    release(late);
    const done = await item.once((now) => now.outcome !== null);
    equal("late-write-refused", done.history.filter(({ what }) => what.includes(late)), [], "what the first run wrote after it lost the item");
    equal("taken-back", [done.outcome, done.forUser, done.starts], ["finished", alice, 3], "the item at the end");
    evidence(done.history.map(({ by, what }) => `${by}: ${what}`).join(" · "));
  })
  .leg("f", "the 25th event is still acted on", async ({ act, add, alice, equal, evidence }: Leg) => {
    let ready = false;
    const item = await add({ judge: () => (ready ? met() : notYet("Somebody has to look.", true)) });
    await item.press(alice, "start");
    await item.once((now) => now.judged !== null);
    const missed: number[] = [];
    for (let n = 1; n < 25; n++) {
      const before = item.runs("judged");
      await act(alice, "edit", { ...item.ref, title: `${item.title} ${n}` });
      await item.once(() => item.runs("judged") > before);
      if (item.runs("judged") === before) missed.push(n);
    }
    ready = true;
    await act(alice, "edit", { ...item.ref, title: `${item.title} 25` });
    equal("acted-on", (await item.once((now) => now.outcome !== null)).outcome, "finished", "the item after the 25th");
    equal("heard-each", [missed, item.runs("worked")], [[], 1], "the events before it that nothing looked at, and how often the work ran");
    evidence(`${item.runs("judged")} looks, then finished`);
  })
  .leg("g", "a typed message makes it use a tool", async ({ act, add, model, alice, check, equal, evidence }: Leg) => {
    const item = await add({ judge: () => notYet("Somebody has to look.", true) });
    const [text, play] = [word(), `play-${word()}`];
    model.teach(play, [{ tool: "noteDown", args: { about: item.ref.key, text } }]);
    const message = (words: string) => act(alice, "message", { ...item.ref, text: words });
    check("not-running", /isn't running/.test((await message("Hello?")).refused ?? ""), "a message to an item nobody runs wasn't refused");
    await item.press(alice, "start");
    await item.once((now) => now.judged !== null);
    await message(`Note down "${text}". [do:${play}]`);
    await item.once(() => noted.has(item.ref.key));
    equal("used-its-tool", noted.get(item.ref.key), [text], "what the type's own tool was given");
    evidence(`noted ${text}`);
  })
  .leg("h", "a task it files twice is there once, and a refused one says so on the item", async ({ app, add, alice, check, equal, evidence }: Leg) => {
    const [good, bad] = [`${fixture.teammate}: Look up ${word()}`, `teammates.${word()}: Look up ${word()}`];
    const item = await add({ files: true, plan: () => [good, bad], judge: ({ item: now }) => (Object.values(now.filed).filter((filing) => !("sent" in filing)).length === 2 ? met() : notYet("Not filed yet.", true)) });
    await item.press(alice, "start");
    const done = await item.once((now) => now.outcome !== null);
    const filed = done.filed[good] as { task: string; session: string } | undefined;
    check("filed", filed !== undefined && "task" in filed, `the item doesn't say where the task is: ${JSON.stringify(done.filed)}`);
    equal("there-once", app().tasks().filter((task) => task.goal === good.split(": ")[1]).map(({ id }) => id), [filed?.task], "the tasks with that goal, on any board");
    check("says-refused", /no worker/i.test((done.filed[bad] as { refused?: string })?.refused ?? ""), `the item doesn't say why: ${JSON.stringify(done.filed[bad])}`);
    evidence(`${filed!.task}; refused: ${(done.filed[bad] as { refused: string }).refused}`);
  })
  .leg("i", "finished work judged not yet goes back to the plan", async ({ add, alice, equal, evidence }: Leg) => {
    const missing = `No ${word()}`;
    let checks = 0;
    const item = await add({ accept: (now) => (allMet(now) === null ? null : ++checks === 1 ? { notYet: missing } : "finished") });
    await item.press(alice, "start");
    const done = await item.once((now) => now.outcome !== null);
    equal("planned-again", item.script.ran.filter(({ step: name }) => name === "plan").map(({ reason }) => reason), [null, missing], "the reason each plan was given");
    equal("then-finished", [done.outcome, item.runs("worked")], ["finished", 2], "the outcome, and how often the work ran");
    evidence(`went back once: ${missing}`);
  })
  .run();
