/**
 * The lab this goal serves: the folder this process runs in, opened as `flow-state start` opens one
 * and built by the same start hook (`workstationApp`), on the goal's copy of its workers
 * (`GOAL_WORKERS_TREE`: a reviewer added, and writer able to file on it), with two kits more
 * (in-process overrides): the workstreams kit running one fixture workstream, whose act opens a
 * workgroup of writer, researcher and reviewer and starts it with a task for writer, filed by
 * chief of staff; and a flow whose `open` action opens that workstream by key, as an app's own
 * event would. `fsdev dev --config` serves it.
 */
import { defineFlow, defineKit, handler, sequencer } from "@flow-state-dev/core";
import { openWorkgroup } from "@flow-state-dev/workforce";
import { actOutputSchema, defineWorkstream, judgementSchema, milestoneInputSchema, openWorkstream, workstreams } from "@flow-state-dev/workstreams";
import { z } from "zod";
import { workstationApp } from "../../../packages/workstation/server/app.ts";
import { openWorkstationFolder } from "../../../packages/workstation/server/kit.ts";

const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`a-workgroup lab: ${key} is unset`);
  return value;
};
const members = need("GOAL_MEMBERS").split(",");
const [writer] = members;

/** The act: open the workgroup, its work started with a task for writer. */
const act = sequencer({ name: "launch-act", inputSchema: milestoneInputSchema })
  .step(openWorkgroup({ members, start: { filer: need("GOAL_LEAD"), assignee: writer!, title: "Kick off the launch", goal: need("GOAL_KICKOFF") } }))
  .step(handler({ name: "launch-opened", inputSchema: z.unknown(), outputSchema: actOutputSchema, execute: (opened) => `opened ${(opened as { workgroup: string }).workgroup}` }));

/** The judge: the workgroup does the work; the workstream waits for it. */
const judge = handler({
  name: "launch-judge",
  inputSchema: milestoneInputSchema,
  outputSchema: judgementSchema.extend({ verdict: z.enum(["wait", "ready"]) }),
  execute: () => ({ verdict: "wait" as const, reason: "the workgroup is at it" }),
});

const launch = defineWorkstream({ name: "launch", milestones: { work: { act, judge, verdicts: { ready: "done" } } } });

/** The app's own event: open the launch workstream by key. */
const open = handler({
  name: "goal-open-launch",
  inputSchema: z.object({ key: z.string() }),
  outputSchema: z.object({ sessionId: z.string() }),
  execute: async ({ key }, ctx) => ({ sessionId: (await openWorkstream(ctx, { workstream: "launch", key, title: "The launch", input: {} })).sessionId }),
});
const opener = defineKit({ name: "goal-launch", install: () => ({ flows: [defineFlow({ kind: "goal-launch", actions: { open: { block: open } } } as never)() as never] }) });

/** The folder this process runs in, opened as `flow-state start` opens one. */
const opened = await openWorkstationFolder();

export default await workstationApp(opened, { tree: need("GOAL_WORKERS_TREE"), moreKits: [workstreams({ workstreams: [launch] }), opener()] });
