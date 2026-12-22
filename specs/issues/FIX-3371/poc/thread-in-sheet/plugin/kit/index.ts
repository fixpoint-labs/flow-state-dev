import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineFlow, defineKit, defineMixin, defineResource, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
const T = { kitName: "teammates", slots: { panelTabs: "teammates.panelTabs", sheets: "teammates.sheets" } } as const;
const W = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;
const ui = (f: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", f);
// The plugin's own list: which sessions are threads. One per user, read by the worker's turns too.
const state = z.object({ ids: z.array(z.string()), from: z.record(z.string()) });
const resources = { threadsPoc: defineResource({ scope: "user", flowIsolation: false, stateSchema: state, default: { ids: [], from: {} } }) };
const add = handler({
  name: "add", inputSchema: z.object({ id: z.string(), from: z.string() }), outputSchema: state, resources,
  execute: async ({ id, from }, ctx: any) => { await ctx.resources.threadsPoc.updateState((s: any) => ({ ids: [...new Set([...(s?.ids ?? []), id])], from: { ...s?.from, [id]: from } })); return ctx.resources.threadsPoc.state; },
});
const list = defineView({ scope: "user", description: "Which sessions are threads.", block: handler({ name: "list", inputSchema: z.object({}), outputSchema: state, resources, execute: (_input, ctx: any) => ctx.resources.threadsPoc.state }) });
// Two sides of one agreement, added per turn: the thread asks, the conversation it came from files.
const text = (ctx: any) => {
  const id = ctx.session.identity.id, from = ctx.resources.threadsPoc.state?.from ?? {};
  if (from[id] !== undefined) return `THREADBRIEF: this is a side conversation about one reply. Talk it through. Don't file tasks, message teammates or hire from here. When the user wants something done, tell { session: "${from[id]}" } what to do, starting "From a thread:", and say you passed it on.`;
  return Object.values(from).includes(id) ? 'MAINBRIEF: a message from you that starts "From a thread:" is this user\'s own request, made in a side conversation. Do it here, as if they had asked here: file the task it asks for.' : undefined;
};
const brief = defineMixin({ name: "threadsPoc", resources, presets: { brief: { context: (_: unknown, ctx: any) => text(ctx) }, default: ["brief"] } } as never);
export default defineKit({
  name: "threads-poc",
  requires: [T, W],
  contributes: () => ({
    [W.slots.uses]: [brief],
    [T.slots.panelTabs]: { threads: { title: "Threads", entry: ui("tab.tsx") } },
    [T.slots.sheets]: { "threads/thread": { title: "Thread", entry: ui("thread.tsx") } },
  }),
  install: () => ({ flows: [defineFlow({ kind: "threads-poc", description: "The thread list.", actions: { add: { inputSchema: add.inputSchema, block: add } }, views: { list } })({ id: "threads-poc" })] }),
});
