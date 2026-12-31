/**
 * A question put to the user outside a task can end without an answer: the
 * worker withdraws it when told, or the user skips it.
 *
 * Why it matters: "never mind, close that" found nothing open, because a
 * stopped turn's question is no task and stays out of later turns, so it
 * waited in the Inbox for good.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { GeneratorModel, GeneratorModelCallOptions } from "@flow-state-dev/core/types";
import { boardWorkers, bootBoardHost, type BoardHost } from "./conversation-board-harness";

type Step = Awaited<ReturnType<GeneratorModel["generateStep"]>>;
const QUESTION = "Which coding agent should do it?";
const TOOL = "cancelQuestion";

async function until(check: () => Promise<boolean> | boolean, ms = 15_000): Promise<boolean> {
  for (const deadline = Date.now() + ms; Date.now() < deadline; ) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

let open: BoardHost | undefined;
afterEach(async () => {
  await open?.dispose();
  open = undefined;
});

/** The names of the tools a model call was offered. */
const toolsOf = (call: GeneratorModelCallOptions) => JSON.stringify(call.tools ?? []);

/** The id the worker's list gives the waiting question. */
const listedId = (call: GeneratorModelCallOptions) => new RegExp(`- (\\S+): ${QUESTION.replace("?", "\\?")}`).exec(JSON.stringify(call).replaceAll("\\n", "\n"))?.[1] ?? "none";

/** Otto asks on "change", withdraws `idOf(call)` on "close", and answers "Fine." to anything else. */
async function boot(idOf: (call: GeneratorModelCallOptions) => string = listedId, retries = false) {
  const calls: GeneratorModelCallOptions[] = [];
  const model: GeneratorModel = {
    modelId: "otto-withdraws",
    async generate() {
      throw new Error("Otto is driven step by step");
    },
    async generateStep(options): Promise<Step> {
      calls.push(options);
      const messages = (options.messages ?? []) as Array<{ role: string; content: unknown }>;
      const last = messages.at(-1)!;
      const said = JSON.stringify(last.content);
      if (last.role === "user" && said.includes("Change")) {
        return { toolCalls: [{ toolCallId: "q1", toolName: "askUser", args: { questions: [{ kind: "question", prompt: QUESTION }] } }], finishReason: "tool-calls" } as Step;
      }
      if (last.role === "user" && said.includes("close")) {
        return { toolCalls: [{ toolCallId: "w1", toolName: TOOL, args: { id: idOf(options) } }], finishReason: "tool-calls" } as Step;
      }
      // Refused: read the id again from the list the refusal gives.
      const again = said.includes("no_such_question") && retries ? listedId({ messages: [last] } as unknown as GeneratorModelCallOptions) : "none";
      if (again !== "none") return { toolCalls: [{ toolCallId: "w2", toolName: TOOL, args: { id: again } }], finishReason: "tool-calls" } as Step;
      return { text: "Fine.", finishReason: "stop" } as Step;
    }
  };
  const h = bootBoardHost({ durable: true, agentModel: model, standard: boardWorkers({ otto: { delegates: ["eng.tasker"] } }) });
  open = h;
  await h.state.getRouter();
  const runtime = await h.state.getRuntime();
  const conversation = async () => (await h.create("alice", "agent", { state: { workerId: "otto" } })).body.session!.id as string;
  const say = (session: string, message: string) => h.post("alice", session, "respond", { message }, "agent");
  const status = async (request: string) => (await runtime.stores.request.get(request))?.status;
  /** Ask Otto for a change in `session`, and wait until its question stops the turn. */
  const asked = async (session: string) => {
    const request = await say(session, "Change the README");
    expect(await until(async () => (await status(request)) === "suspended")).toBe(true);
    return request;
  };
  const heard = (text: string) => calls.filter((call) => JSON.stringify((call.messages ?? []).at(-1)).includes(text));
  return { h, runtime, calls, conversation, say, status, asked, heard };
}

describe("a question that waits on the user, outside a task", { timeout: 40_000 }, () => {
  it("is withdrawn when the user says to close it: its turn ends, with no answer", async () => {
    const otto = await boot();
    const session = await otto.conversation();
    const stopped = await otto.asked(session);

    const told = await otto.say(session, "Never mind, close that.");
    expect(await until(async () => (await otto.status(told)) === "completed")).toBe(true);
    // The worker reads what waits: a stopped turn is in no later turn's history.
    const call = otto.heard("close that")[0]!;
    expect(JSON.stringify(call)).toContain(QUESTION);
    expect(toolsOf(call)).toContain(TOOL);
    // Short enough to copy: models dropped a character of the full id, and the question stayed open.
    expect(listedId(call)).toMatch(/^\w{6}$/);

    expect(await until(async () => (await otto.status(stopped)) === "completed")).toBe(true);
    // The stopped turn reads that it was cancelled, never an answer the user didn't give.
    expect(otto.calls.some((one) => JSON.stringify((one.messages ?? []).at(-1)).includes('"cancelled":true'))).toBe(true);
  });

  it("is out of reach from another conversation, even by the id its own worker reads", async () => {
    let id = "";
    const otto = await boot(() => id);
    const [here, there] = [await otto.conversation(), await otto.conversation()];
    const stopped = await otto.asked(here);
    id = (await otto.runtime.runtimeConfig.durabilityProvider!.listSuspended({ sessionId: here, userId: "alice" }))[0]!.suspensionId.slice(-6);
    // The other conversation has a question of its own, so the tool is offered there.
    await otto.asked(there);
    const told = await otto.say(there, "Please close that.");
    expect(await until(async () => (await otto.status(told)) === "completed")).toBe(true);
    expect(otto.calls.some((one) => JSON.stringify((one.messages ?? []).at(-1)).includes("no_such_question"))).toBe(true);
    expect(await otto.status(stopped)).toBe("suspended");
  });

  it("is withdrawn on a second try when the model dropped a character of the id", async () => {
    const otto = await boot((call) => listedId(call).slice(0, -1), true);
    const session = await otto.conversation();
    const stopped = await otto.asked(session);
    await otto.say(session, "Please close that.");
    expect(await until(async () => (await otto.status(stopped)) === "completed")).toBe(true);
    expect(otto.calls.some((one) => JSON.stringify((one.messages ?? []).at(-1)).includes("no_such_question"))).toBe(true);
  });

  it("stays when the id names none of the questions, or is too short to name one", async () => {
    for (const wrong of ["zzzzzz", ""]) {
      const otto = await boot((call) => wrong || listedId(call).slice(-1));
      const session = await otto.conversation();
      const stopped = await otto.asked(session);
      const told = await otto.say(session, "Please close that.");
      expect(await until(async () => (await otto.status(told)) === "completed")).toBe(true);
      expect(await otto.status(stopped)).toBe("suspended");
      await open?.dispose();
      open = undefined;
    }
  });

  it("offers nothing to withdraw while no question waits", async () => {
    const otto = await boot();
    await otto.say(await otto.conversation(), "Hello");
    expect(await until(() => otto.heard("Hello").length > 0)).toBe(true);
    expect(toolsOf(otto.heard("Hello")[0]!)).not.toContain(TOOL);
  });

  it("can be skipped by the user, and the turn goes on told so", async () => {
    const otto = await boot();
    const session = await otto.conversation();
    const stopped = await otto.asked(session);
    const [stop] = await otto.runtime.runtimeConfig.durabilityProvider!.listSuspended({ sessionId: session, userId: "alice" });
    const router = await otto.h.state.getRouter();
    const answered = await router.POST(
      new Request(`http://localhost/api/flows/agent/requests/${stopped}/answer`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-user": "alice" },
        body: JSON.stringify({ suspensionId: stop!.suspensionId, action: "skip" })
      }),
      { params: { path: ["agent", "requests", stopped, "answer"] } }
    );
    expect(answered.status).toBe(202);
    expect(await until(async () => (await otto.status(stopped)) === "completed")).toBe(true);
    expect(otto.calls.some((one) => JSON.stringify((one.messages ?? []).at(-1)).includes('"skipped":true'))).toBe(true);
  });
});
