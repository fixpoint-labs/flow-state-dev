/**
 * The goal's Workstation: the lab's own host (`packages/workstation/host.mts`) over the folder
 * `fsdev dev` runs in, on a scripted model, with the plugins `GOAL_PLUGINS` names installed.
 *
 * - `reply-notes`: a button under every reply. It reads *Start note* until the plugin holds a note
 *   on that reply, then *Open note*; either opens the plugin's sheet on the reply. `GOAL_FIXED_LABEL`
 *   (the `fixed-label` control) swaps in a button whose words ignore the plugin's notes.
 * - `broken`: a button that throws each time it is drawn.
 *
 * The model answers question `(n)` with a text that names it. A question marked `[pause]` stops half
 * way through its answer until the file `GOAL_GATE` names exists. Plugin Manager calls
 * `listPluginSlots`.
 */
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineFlow, defineKit, defineResource, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { openWorkstation } from "../../../../packages/workstation/host.mts";
import { workstation } from "../../../../packages/workstation/kit.mts";
import { sleep, workstationStore } from "../../../workstation-lab/lab.mts";

const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`a-plugin-button-under-a-reply: ${key} is unset`);
  return value;
};
const ui = (name: string) => new URL(`./ui/${name}.tsx`, import.meta.url).href;

const note = z.object({ replyId: z.string(), workerId: z.string(), sessionId: z.string(), text: z.string() });
const stateSchema = z.object({ notes: z.array(note) });
const resources = { replyNotes: defineResource({ scope: "user", flowIsolation: false, stateSchema, default: { notes: [] } }) };
const start = handler({
  name: "start",
  inputSchema: note,
  outputSchema: z.object({ started: z.literal(true) }),
  resources,
  execute: async (input, ctx) => {
    // Always adds one, so a button that starts where it should open leaves a second note to see.
    await ctx.resources.replyNotes.updateState((was) => ({ notes: [...was.notes, input] }));
    return { started: true as const };
  },
});
const list = defineView({
  scope: "user",
  block: handler({ name: "list", inputSchema: z.object({}), outputSchema: stateSchema, resources, execute: (_input, ctx) => ({ notes: [...ctx.resources.replyNotes.state.notes] }) }),
});
const flow = defineFlow({ kind: "reply-notes", actions: { start: { inputSchema: note, block: start } }, views: { list } })({ id: "reply-notes" });

const PLUGINS = {
  "reply-notes": defineKit({
    name: "reply-notes",
    requires: [workstation],
    contributes: () => ({
      [workstation.slots.replyButtons]: { note: { title: "Note", icon: "pencil", entry: ui(process.env.GOAL_FIXED_LABEL === "1" ? "fixed-label-button" : "note-button") } },
      [workstation.slots.sheets]: { "reply-notes/note": { title: "Note", entry: ui("note-sheet") } },
    }),
    install: () => ({ flows: [flow] }),
  }),
  broken: defineKit({
    name: "broken",
    requires: [workstation],
    contributes: () => ({ [workstation.slots.replyButtons]: { broken: { title: "Broken", entry: ui("broken-button") } } }),
    install: () => ({ flows: [] }),
  }),
} as const;

type Asked = { messages?: { role: string }[] };
type Step = { text: string; finishReason: "stop" } | { toolCalls: { toolCallId: string; toolName: string; args: object }[]; finishReason: "tool-calls" };
const said = (text: string): Step => ({ text, finishReason: "stop" });
/** What the last message from the user asks, as the script reads it, and whether a tool answered since. */
const lastAsk = (o: Asked) => {
  const messages = o.messages ?? [];
  const at = messages.map((message) => message.role).lastIndexOf("user");
  return { ask: JSON.stringify(messages[at] ?? {}), answered: messages.slice(at + 1).some((message) => message.role === "tool") };
};
function answer(block: string | undefined, o: Asked): Step {
  if (block === "memory/observe") return said(JSON.stringify({ items: [] }));
  if (block === undefined || !block.startsWith("agent-answer")) return said("{}");
  const { ask, answered } = lastAsk(o);
  if (ask.includes("[slots]") && !answered) return { toolCalls: [{ toolCallId: "call_slots", toolName: "listPluginSlots", args: {} }], finishReason: "tool-calls" };
  const question = /\((\d+)\)/.exec(ask)?.[1];
  return said(question === undefined ? "Done." : `On question ${question}, the launch date holds. Pricing still needs a call.`);
}
const model = (modelId: string, block?: string) => ({
  modelId,
  generateStep: async (o: Asked) => answer(block, o),
  async *streamStep(o: Asked) {
    const step = answer(block, o);
    if ("text" in step) {
      const half = step.text.indexOf(".") + 1;
      yield { type: "text_delta", textDelta: step.text.slice(0, half) };
      if (block?.startsWith("agent-answer") === true && lastAsk(o).ask.includes("[pause]")) while (!existsSync(need("GOAL_GATE"))) await sleep(100);
      yield { type: "text_delta", textDelta: step.text.slice(half) };
    } else for (const call of step.toolCalls) yield { type: "tool_call_delta", toolCallDelta: { toolCallId: call.toolCallId, toolName: call.toolName, argsDelta: JSON.stringify(call.args) } };
    yield { type: "finish", finishReason: step.finishReason, fullResult: step };
  },
});

const workdir = process.cwd();
const store = workstationStore(workdir);
mkdirSync(dirname(store), { recursive: true });

export default await openWorkstation({
  store,
  model: "test/scripted",
  userId: need("WORKSTATION_USER"),
  workdir,
  runsRoot: join(dirname(store), "runs"),
  scriptedHarnessStepMs: 200,
  modelResolver: Object.assign(model, { resolveId: (id: string) => id }) as never,
  pluginManager: { folder: { workingRoot: workdir, trusted: true, scopes: [] } },
  kits: (process.env.GOAL_PLUGINS ?? "").split(",").filter((name) => name !== "").map((name) => PLUGINS[name as keyof typeof PLUGINS]()),
});
