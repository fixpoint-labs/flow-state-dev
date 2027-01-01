/** What the plugin hears while Workstation runs: after each turn of a conversation, the problems it shows. */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { add, ANALYST, ITEM_TYPES, linesOf, observe, timelineOf } from "../ui/rules";
import { change, read, resources } from "./store";
import { keep, talkResources } from "./talks";

/** The turns that end with something said, or with a task heard. */
const TURNS = new Set(["respond", "onTaskSettled"]);

export const watch = handler({
  name: "task-monitor-watch",
  inputSchema: z.object({ actionName: z.string() }).passthrough(),
  outputSchema: z.null(),
  resources: { ...resources, ...talkResources },
  execute: async (input, ctx) => {
    const worker = (ctx.session.state as { workerId?: unknown }).workerId;
    if (!TURNS.has(input.actionName) || typeof worker !== "string" || worker === ANALYST) return null;
    const items = ctx.session.items.all({ itemTypes: [...ITEM_TYPES] });
    const sessionId = ctx.session.identity.id;
    const timeline = timelineOf(items);
    await keep(ctx, { sessionId, worker, lines: linesOf(timeline) }, false);
    const seen = observe(timeline, { sessionId, worker }, Date.now());
    const mine = read(ctx).signals.some((signal) => signal.sessionId === sessionId);
    // Most turns file nothing and show nothing, and those change nothing on the page.
    if (seen.signals.length === 0 && seen.filed.length === 0 && !mine) return null;
    // The turn holds the newest part of a long conversation: what came before it is left as it was.
    const from = Math.min(...items.map((item) => (item as { ts?: number }).ts ?? Number.POSITIVE_INFINITY));
    await change(ctx, (now) => ({ state: add(now, sessionId, seen, from), result: null }));
    return null;
  },
});
