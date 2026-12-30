/**
 * A request stopped for its user, heard by a turn that runs meanwhile.
 *
 * Why it matters: the user's answer resumes the stopped request at the same
 * step, reading the session as it left it, so a turn that ran meanwhile must
 * not read what the stopped one said so far.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { GeneratorModel, GeneratorModelCallOptions } from "@flow-state-dev/core/types";
import { boardWorkers, bootBoardHost, type BoardHost } from "./conversation-board-harness";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Step = Awaited<ReturnType<GeneratorModel["generateStep"]>>;

/** The text of every user message a model call is handed. */
function userLines(options: GeneratorModelCallOptions): string[] {
  return ((options.messages ?? []) as Array<Record<string, unknown>>)
    .filter((m) => m.role === "user")
    .map((m) => JSON.stringify(m.content));
}

/** Poll `check` until it holds, for at most `ms`. Whether it held. */
async function until(check: () => Promise<boolean> | boolean, ms = 15_000): Promise<boolean> {
  for (const deadline = Date.now() + ms; Date.now() < deadline; ) {
    if (await check()) return true;
    await sleep(50);
  }
  return check();
}

let open: BoardHost | undefined;
afterEach(async () => {
  await open?.dispose();
  open = undefined;
});

/**
 * The other side of the line: a request stopped for its user stays out of a
 * turn that runs meanwhile. The user's answer resumes it at the same step,
 * reading the session as it left it, so nothing it has said yet is final, and
 * only a call's park (a wait on another request) is read as far as it got.
 */
describe("a request stopped for its user, heard by a turn that runs meanwhile", { timeout: 40_000 }, () => {
  it("stays out of that turn's history", async () => {
    const SECRET = "Lighthouse Pier";
    const LATER = "What else is on today?";
    const seen: GeneratorModelCallOptions[] = [];
    const model: GeneratorModel = {
      modelId: "otto-stops",
      async generate() {
        throw new Error("Otto is driven step by step");
      },
      async generateStep(options): Promise<Step> {
        seen.push(options);
        const last = userLines(options).at(-1) ?? "";
        const answered = (options.messages ?? []).some((m) => (m as { role?: string }).role === "tool");
        if (last.includes(SECRET) && !answered) {
          return {
            toolCalls: [{ toolCallId: "stop-1", toolName: "askUser", args: { questions: [{ kind: "approval", prompt: "Book it?" }] } }],
            finishReason: "tool-calls"
          } as Step;
        }
        return { text: "Heard.", finishReason: "stop" } as Step;
      }
    };
    const h = bootBoardHost({ durable: true, agentModel: model, standard: boardWorkers({ otto: { delegates: ["eng.tasker"] } }) });
    open = h;
    await h.state.getRouter();
    const runtime = await h.state.getRuntime();

    const otto = (await h.create("alice", "agent", { state: { workerId: "otto" } })).body.session!.id as string;
    const stopped = await h.post("alice", otto, "respond", { message: `Book the dinner at ${SECRET}, once I say yes.` }, "agent");
    expect(await until(async () => (await runtime.stores.request.get(stopped))?.status === "suspended")).toBe(true);

    await h.post("alice", otto, "respond", { message: LATER }, "agent");
    const later = () => seen.find((call) => (userLines(call).at(-1) ?? "").includes(LATER));
    expect(await until(() => later() !== undefined)).toBe(true);

    // Setup, not the grade: the stopped request still waits on Alice.
    expect((await runtime.stores.request.get(stopped))?.status).toBe("suspended");
    // The grade: the turn that ran meanwhile reads none of it.
    expect(JSON.stringify(later()!.messages)).not.toContain(SECRET);
  });
});
