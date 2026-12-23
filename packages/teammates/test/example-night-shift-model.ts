/** The scripted model both Night Shift tests use: it answers by what it is given, since a night's jobs run side by side. */
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { callTool, say } from "./example-plugin-host";

export const JOBS = {
  done: "Compare the hosting options",
  blocked: "Update the test tools",
  needs: "Draft the customer note",
  fails: "Read the broken file",
  slow: "Take all night over this",
} as const;
export const QUESTION = "Do older customers keep the old price?";

export interface NightCall {
  readonly tools: readonly string[];
  readonly said: string;
  /** The last message alone. */
  readonly last: string;
}

/** `owl: false` never signs anything off. */
export function nightModel(options: { owl?: boolean } = {}): { resolver: ModelResolver; calls: NightCall[]; stopped: string[] } {
  const calls: NightCall[] = [];
  /** The jobs whose run was stopped while it worked. */
  const stopped: string[] = [];
  const reply = ({ tools, said, last }: NightCall, signal?: AbortSignal): GeneratorModelResult | Promise<GeneratorModelResult> => {
    if (tools.includes("signOffNightJob")) {
      // An ending reaches Owl as the answer to a read of the task, last in its conversation.
      const task = options.owl === false || !last.includes('"goal"') ? undefined : last.match(/"id":"(task_[\w-]+)"/)?.[1];
      if (task === undefined) return say("All right.");
      const sign = (as: string, line: string) => callTool("signOffNightJob", { task, as, line });
      if (last.includes("model exploded")) return sign("blocked", "The file can't be read.");
      return last.includes("no newer Node") ? sign("blocked", "It needs a newer Node.") : last.includes("Dear customer") ? sign("done", "The note is ready.") : sign("done", "The middle option fits best.");
    }
    if (said.includes(JOBS.fails)) throw new Error("model exploded");
    if (said.includes(JOBS.slow)) return new Promise((_, stop) => {
        const end = () => stop(new Error("stopped"));
        // Never answers by itself. The last resort lets a host close that was opened over it.
        signal?.addEventListener("abort", () => {
          stopped.push(JOBS.slow);
          end();
        });
        setTimeout(end, 40_000).unref();
      });
    if (said.includes(JOBS.needs)) return said.includes("They keep it") ? say("Dear customer, you keep your price.") : callTool("askUser", { questions: [{ kind: "question", prompt: QUESTION }] });
    if (said.includes(JOBS.blocked)) return said.includes("Try this again") ? say("The tools are updated now.") : say("I couldn't: there is no newer Node here.");
    return say("**The middle option fits best.** It costs half as much.");
  };
  const step: NonNullable<GeneratorModel["generateStep"]> = async (request) => {
    const tools = (request.tools ?? []).map((tool) => tool.name);
    if (tools.length === 0) return say('{"items":[]}');
    const texts = request.messages.map((message: { content?: unknown }) => (typeof message.content === "string" ? message.content : JSON.stringify(message.content)));
    const call = { tools, said: texts.join("\n"), last: texts.at(-1)! };
    calls.push(call);
    return reply(call, (request as { signal?: AbortSignal }).signal);
  };
  const model: GeneratorModel = { modelId: "scripted/night-shift", generate: step, generateStep: step };
  return { resolver: Object.assign(() => model, { resolveId: (id: string) => id }), calls, stopped };
}
