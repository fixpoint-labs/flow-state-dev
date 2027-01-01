/**
 * Writing to an item's orchestrator. It can do what its tools do, for its own item and the ones
 * right under it, and nothing it says can pass for the user's own word.
 */
import { afterEach, describe, expect, it } from "vitest";
import { bootApp, essaySteps, essayType, reportType, until, type Call } from "./harness";

type App = Awaited<ReturnType<typeof bootApp>>;
const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
});

/** An app where every essay drafts once and then waits. */
async function boot() {
  const steps = essaySteps();
  steps.judge = () => ({ verdict: "notYet", reason: "The editor has it.", waits: true });
  const app = await bootApp({ types: () => ({ essay: essayType(steps), report: reportType() }) });
  apps.push(app);
  const running = async (user: string, title: string) => {
    const who = app.as(user);
    const { item } = await who.act("add", { type: "essay", title });
    const ref = { type: "essay", key: item.key as string };
    await who.act("press", { ...ref, press: "start" });
    const see = async () => (await who.see(ref.key, "essay"))!;
    await until(async () => (await see()).judged, `${title} waits`);
    /** Type `text` to its orchestrator, which makes `call`. What the tool said. */
    const tell = async (text: string, call: Call): Promise<string> => {
      const before = app.script.orchestrator.results.length;
      app.script.orchestrator.calls.push(call);
      const { refused } = await who.act("message", { ...ref, text });
      if (refused !== undefined) throw new Error(refused);
      await until(async () => app.script.orchestrator.results.length > before, "the tool's answer");
      return JSON.stringify(app.script.orchestrator.results.at(-1));
    };
    return { who, ref, see, tell };
  };
  return { ...app, steps, running };
}

describe("an orchestrator", () => {
  it("has its tools, and keeps to its own item and the ones under it", async () => {
    const { as, running, script } = await boot();
    const { tell, ref } = await running("mia", "On rivers");
    const other = (await as("leo").act("add", { type: "report", title: "How deep?", fields: { audience: "team" } })).item;
    expect(await tell("Rename that report.", { toolName: "changeWorkItem", args: { type: "report", key: other.key, title: "Mine now" } })).toMatch(/isn't yours to change.*core\.lead/);
    expect((await as("leo").see(other.key, "report"))!.title).toBe("How deep?");
    await tell("Look into the depth.", { toolName: "addWorkItem", args: { type: "essay", title: "Depth" } });
    const under = (await as("mia").see(ref.key, "essay"))!.linkedFrom;
    expect(under).toMatchObject([{ link: "parent", title: "Depth", status: "proposed" }]);
    expect(script.orchestrator.tools).toEqual(["readWorkItems", "addWorkItem", "changeWorkItem", "linkWorkItems", "fileItemTask", "changeItemTask", "goToMilestone", "askAboutItem", "messageWorkItem"]);
  });

  it("cancels its item only when the user's own message asks for that", async () => {
    const { running, script } = await boot();
    const { tell, see, ref } = await running("mia", "On rivers");
    const cancel = { toolName: "changeWorkItem", args: { ...ref, press: "cancel" } };
    expect(await tell("Is it going well?", cancel)).toMatch(/doesn't name this item/);
    script.says.asked = 0.1;
    expect(await tell("On rivers is going well", cancel)).toMatch(/refused/);
    expect((await see()).status).toBe("inProgress");
    script.says.asked = 0.95;
    await tell("Cancel On rivers.", cancel);
    expect((await see()).status).toBe("cancelled");
  });

  it("asks the user, and an answer in words reaches it", async () => {
    const { running, script } = await boot();
    const { tell, see, ref, who } = await running("mia", "On rivers");
    await tell("Go on.", { toolName: "askAboutItem", args: { question: "Which river?" } });
    expect((await see()).question).toMatchObject({ number: 1, text: "Which river?", options: [] });
    expect(await tell("Skip ahead.", { toolName: "goToMilestone", args: { milestone: "sources" } })).toMatch(/waits for an answer/);
    await who.act("answer", { ...ref, number: 1, answer: "The Rhine" });
    await until(async () => script.orchestrator.heard.some((heard) => heard.includes("The Rhine")), "the answer");
    expect((await see()).question).toBeNull();
  });

  it("goes to another milestone, with what each has run still counted", async () => {
    const { running, steps } = await boot();
    const { tell, see } = await running("mia", "On rivers");
    steps.sources = () => ({ verdict: "notYet", reason: "None yet." });
    await tell("Sources first.", { toolName: "goToMilestone", args: { milestone: "sources" } });
    expect(await until(async () => ((await see()).judged?.milestone === "sources" ? see() : undefined), "at sources")).toMatchObject({ milestone: "sources", rounds: { draft: 1 } });
  });

  it("writes to another item's orchestrator, names who runs one it can't reach, and tells the contact about one nobody runs", async () => {
    const { as, running, script } = await boot();
    const mine = await running("mia", "On rivers");
    const sister = await running("mia", "On lakes");
    const theirs = await running("leo", "On seas");
    const idle = (await as("leo").act("add", { type: "essay", title: "On ponds" })).item;
    const message = (to: { type: string; key: string }, words: string) => ({ toolName: "messageWorkItem", args: { type: to.type, key: to.key, message: words } });
    await mine.tell("Tell lakes.", message(sister.ref, "Share your map."));
    await until(async () => script.orchestrator.heard.some((heard) => /orchestrator of essay:.* wrote: Share your map\./.test(heard)), "the other one heard");
    expect(await mine.tell("Tell seas.", message(theirs.ref, "Share your map."))).toMatch(/leo runs it/);
    expect(script.turns).toEqual([]);
    expect(await mine.tell("Tell ponds.", message(idle, "Share your map."))).toMatch(/Nobody runs it now\. core\.lead has the message/);
    await until(async () => script.turns.includes("core.lead"), "the contact's turn");
  });
});
