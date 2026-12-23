/** What Runbook Clerk can do: say where the runs stand. It can't start, change or finish one: that is the user's. */
import { defineMixin, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { currentOf, dayOf, phaseOf, pressing } from "../ui/rules";
import { readRunbooks, readRuns, resources } from "./store";

const STANDS: Record<string, string> = { yours: "waiting for the user to do it", decide: "waiting for the user's decision on the result", failed: "the teammate's task ended without a result, the user decides", stuck: "it couldn't be started, the user decides", working: "being worked on", starting: "about to start", checking: "its result is being checked" };

const readRunbookRuns = handler({
  name: "readRunbookRuns",
  description: "Read the user's runbooks and where each run stands: its step, who has it, since when, and what is late.",
  inputSchema: z.object({}),
  outputSchema: z.object({ said: z.string() }),
  resources,
  // Names and states only. What a teammate handed in stays out: it may come from a web page.
  execute: async (_input, ctx) => {
    const now = Date.now();
    const runs = await readRuns(ctx);
    const books = readRunbooks(ctx).map((one) => `- ${one.name}, ${one.steps.length} steps, run ${runs.filter((run) => run.runbook === one.id).length} times`);
    const open = runs.filter((run) => run.ended === null).map((run) => {
      const at = currentOf(run);
      const step = run.steps[at]!;
      const today = dayOf(now, run.zone);
      const press = pressing(run, today);
      return `- ${run.runbookName}, ${run.name}: step ${at + 1} of ${run.steps.length}, "${step.title}" (${step.owner === null ? "the user's" : step.ownerName}), ${STANDS[phaseOf(run, at, now)] ?? ""}, open since ${new Date(run.entries[at]!.openedAt ?? run.startedAt).toISOString()}${press === undefined ? "" : `, step ${press.at + 1} ${press.due < today ? "is late, it was" : "is"} due ${press.due}`}`;
    });
    return { said: [`Now: ${new Date(now).toISOString()}`, "Runbooks:", ...(books.length === 0 ? ["none yet"] : books), "Under way:", ...(open.length === 0 ? ["nothing"] : open)].join("\n") };
  },
});

export const mixin = defineMixin({ name: "runbooks", resources, presets: { tools: { tools: [readRunbookRuns] }, default: ["tools"] } });
