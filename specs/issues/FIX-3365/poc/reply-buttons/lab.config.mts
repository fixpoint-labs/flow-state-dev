/** Teammates' own host with the POC plugin and a scripted model that writes each reply in slow pieces. */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineFlow, defineKit, defineResource, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { openTeammates } from "../../../../../packages/teammates/host.mts";
import { teammates } from "../../../../../packages/teammates/kit.mts";

const ui = (name: string) => new URL(`./ui/${name}.tsx`, import.meta.url).href;
const thread = z.object({ replyId: z.string(), workerId: z.string(), sessionId: z.string(), text: z.string() });
const stateSchema = z.object({ threads: z.array(thread) });
const resources = { pocThreads: defineResource({ scope: "user", flowIsolation: false, stateSchema, default: { threads: [] } }) };

const start = handler({
  name: "start",
  inputSchema: thread,
  outputSchema: z.object({ started: z.boolean() }),
  resources,
  execute: async (input, ctx) => {
    await (ctx.resources as any).pocThreads.updateState((was: z.infer<typeof stateSchema>) => ({ threads: [...was.threads, input] }));
    return { started: true };
  },
});
const list = defineView({
  scope: "user",
  block: handler({
    name: "list",
    inputSchema: z.object({}),
    outputSchema: stateSchema,
    resources,
    execute: (_input, ctx) => ({ threads: [...(ctx.resources as any).pocThreads.state.threads] }),
  }),
});
const flow = defineFlow({ kind: "poc-threads", actions: { start: { inputSchema: start.inputSchema, block: start } }, views: { list } })({ id: "poc-threads" });

const plugin = defineKit({
  name: "poc-threads",
  requires: [teammates],
  contributes: () => ({
    [teammates.slots.replyButtons]: { thread: { title: "Thread", entry: ui("thread-button") } },
    [teammates.slots.sheets]: { "poc-threads/thread": { title: "Thread", entry: ui("thread-sheet") } },
  }),
  install: () => ({ flows: [flow] }),
});

/** Each reply names the question it answers, so a button handed another reply's text shows. */
const textFor = (blockName: string | undefined, o: { messages?: unknown[] }) => {
  if (!blockName?.startsWith("agent-answer")) return "ok";
  const asked = [...JSON.stringify(o.messages ?? []).matchAll(/launch\? \((\d)\)/g)].at(-1)?.[1];
  return `Two things on question ${asked}. **First**, the launch date holds. **Second**, pricing still needs a call.`;
};
const modelResolver = (modelId: string, blockName?: string) => ({
  modelId,
  generateStep: async (o: object) => (blockName === "memory/observe" ? { structuredOutput: { items: [] }, finishReason: "stop" } : { text: textFor(blockName, o), finishReason: "stop" }),
  generate: async (o: object) => (blockName === "memory/observe" ? { structuredOutput: { items: [] }, finishReason: "stop" } : { text: textFor(blockName, o), finishReason: "stop" }),
  async *streamStep(o: object) {
    const text = textFor(blockName, o);
    for (const word of text.match(/\S+\s*/g) ?? []) {
      yield { type: "text_delta", textDelta: word };
      if (text !== "ok") await new Promise((resolve) => setTimeout(resolve, 200));
    }
    yield { type: "finish", finishReason: "stop", fullResult: { text, finishReason: "stop" } };
  },
});

const workdir = process.cwd();
const store = join(workdir, ".flow-state", "data", "teammates", "teammates.sqlite");
mkdirSync(dirname(store), { recursive: true });
export default await openTeammates({
  store,
  model: "test/scripted",
  userId: "u_poc",
  workdir,
  runsRoot: join(dirname(store), "runs"),
  scriptedHarnessStepMs: 200,
  modelResolver: modelResolver as never,
  kits: process.env.POC_PLUGIN === "0" ? [] : [plugin()],
});
