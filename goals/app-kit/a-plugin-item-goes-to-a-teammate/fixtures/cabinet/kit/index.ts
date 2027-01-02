/** Papers in a cabinet: one record lists them all by name, and each one's text is a record of its own. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFlow, defineKit, defineResource, defineResourceCollection, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", mentions: "workstation.mentions" } } as const;
const label = z.object({ paper: z.string(), name: z.string() });
const drawer = defineResource({ scope: "user", flowIsolation: false, stateSchema: z.object({ labels: z.array(label) }), default: { labels: [] }, userVisible: true });
const sheets = defineResourceCollection({ scope: "user", pattern: "cabinet/sheets/*", flowIsolation: false, stateSchema: z.object({ lines: z.array(z.string()) }), userVisible: true });
const resources = { drawer, sheets };

const file = handler({
  name: "file",
  inputSchema: label.extend({ text: z.string() }),
  outputSchema: z.null(),
  resources,
  execute: async ({ paper, name, text }, ctx) => {
    await ctx.resources.sheets.create(paper, { lines: text.split("\n") });
    await ctx.resources.drawer.updateState((state) => ({ labels: [...state.labels, { paper, name }] }));
    return null;
  },
});
const look = defineView({
  scope: "user",
  block: handler({
    name: "look",
    inputSchema: z.object({ words: z.string() }),
    outputSchema: z.array(z.object({ id: z.string(), title: z.string() })),
    resources,
    execute: ({ words }, ctx) =>
      ctx.resources.drawer.state.labels.filter(({ name }) => name.toLowerCase().includes(words.toLowerCase())).map(({ paper, name }) => ({ id: paper, title: name })),
  }),
});
const open = defineView({
  scope: "user",
  block: handler({
    name: "open",
    inputSchema: z.object({ id: z.string() }),
    outputSchema: z.object({ title: z.string(), text: z.string() }),
    resources,
    execute: async ({ id }, ctx) => ({
      title: ctx.resources.drawer.state.labels.find(({ paper }) => paper === id)!.name,
      text: (await ctx.resources.sheets.get(id)).state.lines.join("\n"),
    }),
  }),
});

export default defineKit({
  name: "cabinet",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { papers: { title: "Cabinet", icon: "file-text", entry: join(dirname(fileURLToPath(import.meta.url)), "..", "ui", "page.tsx") } },
    [WORKSTATION.slots.mentions]: { papers: { title: "Papers", page: "papers", find: "cabinet-papers/look", read: "cabinet-papers/open" } },
  }),
  install: () => ({
    flows: [
      defineFlow({ kind: "cabinet", actions: { file: { inputSchema: file.inputSchema, block: file } } })({ id: "cabinet" }),
      defineFlow({ kind: "cabinet-papers", actions: {}, views: { look, open } })({ id: "cabinet-papers" }),
    ],
  }),
});
