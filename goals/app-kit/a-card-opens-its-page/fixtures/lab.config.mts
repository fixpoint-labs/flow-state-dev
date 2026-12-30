/**
 * The goal's Workstation: the lab's own host (`packages/workstation/host.mts`) over the folder
 * `fsdev dev` runs in, on a scripted model, with one plugin, `quotes`: a tool that writes a quote's
 * card into the conversation, the card, and the page it opens on that quote. `Quoter`, a teammate in
 * `workforce/` beside this file, has the tool.
 *
 * Asked for `[quote N]`, Quoter calls the tool for quote N; every other turn answers in one line.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit, defineMixin, handler } from "@flow-state-dev/core";
import { itemRenderers } from "@flow-state-dev/app/kit";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";
import { openWorkstation } from "../../../../packages/workstation/host.mts";
import { workstation } from "../../../../packages/workstation/kit.mts";
import { workstationStore } from "../../../workstation-lab/lab.mts";

const ui = (name: string) => new URL(`./ui/${name}.tsx`, import.meta.url).href;

const showQuote = handler({
  name: "showQuote",
  description: "Show one quote as a card in the conversation.",
  inputSchema: z.object({ id: z.string() }),
  outputSchema: z.object({ shown: z.boolean() }),
  execute: async (input, ctx) => {
    ctx.emit.data("quotes:quote", { id: input.id });
    return { shown: true };
  },
});

const quotes = defineKit({
  name: "quotes",
  requires: [workstation, workforce, itemRenderers],
  contributes: () => ({
    [workforce.slots.uses]: [defineMixin({ name: "quotes", presets: { tools: { tools: [showQuote] } } })],
    [itemRenderers.slots.renderers]: { "data:quotes:quote": { entry: ui("quote-card") } },
    [workstation.slots.pages]: { quotes: { title: "Quotes", entry: ui("quote-page") } },
  }),
  install: () => ({ flows: [] }),
});

type Asked = { messages?: { role: string }[] };
function answer(block: string | undefined, o: Asked) {
  if (block === "memory/observe") return { text: JSON.stringify({ items: [] }), finishReason: "stop" };
  if (block === undefined || !block.startsWith("agent-answer")) return { text: "{}", finishReason: "stop" };
  const messages = o.messages ?? [];
  const at = messages.map((message) => message.role).lastIndexOf("user");
  const shown = messages.slice(at + 1).some((message) => message.role === "tool");
  const id = /\[quote (\w+)\]/.exec(JSON.stringify(messages[at] ?? {}))?.[1];
  if (id !== undefined && !shown) return { toolCalls: [{ toolCallId: `call_${id}`, toolName: "showQuote", args: { id } }], finishReason: "tool-calls" };
  return { text: "Done.", finishReason: "stop" };
}
const model = (modelId: string, block?: string) => ({ modelId, generate: async (o: Asked) => answer(block, o), generateStep: async (o: Asked) => answer(block, o) });

const workdir = process.cwd();
const store = workstationStore(workdir);
mkdirSync(dirname(store), { recursive: true });

export default await openWorkstation({
  store,
  model: "test/scripted",
  userId: process.env.WORKSTATION_USER!,
  workdir,
  runsRoot: `${dirname(store)}/runs`,
  scriptedHarnessStepMs: 200,
  modelResolver: Object.assign(model, { resolveId: (id: string) => id }) as never,
  folders: { scopes: [{ path: fileURLToPath(new URL(".", import.meta.url)), scope: "folder" }], trusted: () => true },
  kits: [quotes()],
});
