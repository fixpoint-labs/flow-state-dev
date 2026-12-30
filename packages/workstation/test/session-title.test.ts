/**
 * What a session the user starts is called. The user finds one among several by its name, so it
 * says what the session is about, not the line that opened it; a name they give stands, also one given
 * while the other is being written; and no session but their own costs a call.
 *
 * The lab's host in process, its model scripted.
 */
import { describe, expect, it } from "vitest";
import { openHost, scratch } from "./scripted-host";

const RESEARCHER = "teammates.researcher";
const until = async (done: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 300; i += 1) {
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("never came");
};

/** A host whose title model answers `titles` in turn; what it was handed is kept, and `hold` makes its next answer wait. */
async function openTitled(...titles: string[]) {
  const asked: string[] = [];
  let held: Promise<void> | undefined;
  let answered = 0;
  const resolver = (modelId: string, block?: string) => {
    const step = async (o: { messages?: unknown[] }) => {
      if (block === "agent-answer") answered += 1;
      if (block !== "session-title:generate") return { text: "ok", finishReason: "stop" as const };
      asked.push(JSON.stringify(o.messages));
      const title = titles[asked.length - 1] ?? "";
      await held;
      return { text: JSON.stringify({ title }), finishReason: "stop" as const };
    };
    return {
      modelId,
      generateStep: step,
      async *streamStep(o: never) {
        const result = await step(o);
        yield { type: "text_delta", textDelta: result.text };
        yield { type: "finish", finishReason: result.finishReason, fullResult: result };
      },
    };
  };
  const s = scratch(false);
  const { client, workforce } = await openHost(s, { on: false, repository: null, reason: "off", remedy: "none" } as never, {}, { modelResolver: Object.assign(resolver, { resolveId: (id: string) => id }) as never });
  const titleOf = async (id: string) => (await client.sessions.get(id)).title;
  const settled = (id: string, turns: number) => until(async () => (await client.sessions.requests(id, { limit: 10 })).filter((r) => r.status === "completed").length === turns);
  const hold = () => {
    let release!: () => void;
    held = new Promise((resolve) => (release = resolve));
    return release;
  };
  return { client, workforce, asked, answers: () => answered, titleOf, settled, hold };
}

describe("the name of a session the user starts", () => {
  it("says what it is about, from the first line, and a later line writes none", async () => {
    const host = await openTitled("Rival pricing comparison");
    const { id } = await host.workforce.startSession(RESEARCHER);
    await host.workforce.send(id, "Can you compare our rivals' prices for me?");
    await host.settled(id, 1);
    expect(await host.titleOf(id)).toBe("Rival pricing comparison");
    expect(host.asked[0]).toContain("Can you compare our rivals' prices for me?");
    await host.workforce.send(id, "Add the yearly ones.");
    await host.settled(id, 2);
    expect(host.asked).toHaveLength(1);
    expect(await host.titleOf(id)).toBe("Rival pricing comparison");
  });

  it("waits for a line that says something: a greeting leaves it unnamed", async () => {
    const host = await openTitled("", "Launch brief");
    const { id } = await host.workforce.startSession(RESEARCHER);
    await host.workforce.send(id, "Hi");
    await host.settled(id, 1);
    expect(await host.titleOf(id)).toBeUndefined();
    await host.workforce.send(id, "Write a launch brief");
    await host.settled(id, 2);
    expect(await host.titleOf(id)).toBe("Launch brief");
  });

  it("is the user's own when they gave one, also while the other was being written", async () => {
    const host = await openTitled("Rival pricing comparison");
    const { id } = await host.workforce.startSession(RESEARCHER);
    const release = host.hold();
    await host.workforce.send(id, "Compare our rivals' prices");
    // The answer doesn't wait for the name.
    await until(() => host.asked.length === 1 && host.answers() === 1);
    await host.client.sessions.updateMetadata(id, { title: "Prices for Dana" });
    release();
    await host.settled(id, 1);
    expect(await host.titleOf(id)).toBe("Prices for Dana");
  });

  it("is given to no main session", async () => {
    const host = await openTitled("Never");
    const { id } = await host.workforce.ensureWorkerSession({ worker: RESEARCHER });
    await host.workforce.send(id, "Compare our rivals' prices");
    await host.settled(id, 1);
    expect([host.asked, await host.titleOf(id)]).toEqual([[], undefined]);
  });
});
