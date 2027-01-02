/**
 * The goal's Workstation: the lab's own host (`packages/workstation/host.mts`) over the folder
 * `fsdev dev` runs in, on a scripted model, with one plugin, `quotes`: a tool that writes a quote's
 * card into the conversation, the card, and the page it opens on that quote. `Quoter`, a teammate in
 * `workforce/` beside this file, has the tool.
 *
 * Asked for `[quote N]`, Quoter calls the tool for quote N; every other turn answers in one line.
 */
import { fileURLToPath } from "node:url";
import { defineKit, defineMixin, handler } from "@flow-state-dev/core";
import { itemRenderers } from "@flow-state-dev/app/kit";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";
import { workstation } from "../../../../packages/workstation/kit.mts";
import { openFolderWorkstation, scriptedModel } from "../../../workstation-lab/folder-config.mts";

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

function reply(messages: { role: string }[]) {
  const at = messages.map((message) => message.role).lastIndexOf("user");
  const shown = messages.slice(at + 1).some((message) => message.role === "tool");
  const id = /\[quote (\w+)\]/.exec(JSON.stringify(messages[at] ?? {}))?.[1];
  if (id !== undefined && !shown) return { toolCalls: [{ toolCallId: `call_${id}`, toolName: "showQuote", args: { id } }], finishReason: "tool-calls" };
  return { text: "Done.", finishReason: "stop" };
}

export default await openFolderWorkstation({
  modelResolver: scriptedModel(reply),
  folders: { scopes: [{ path: fileURLToPath(new URL(".", import.meta.url)), scope: "folder" }], trusted: () => true },
  kits: [quotes()],
});
