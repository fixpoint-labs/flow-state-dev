/**
 * The lab this goal serves: the folder this process runs in, opened as `flow-state start` opens one
 * and built by the same start hook (`workstationApp`), on the goal's copy of its workers
 * (`GOAL_WORKERS_TREE`: a reviewer added, and writer able to file on it), with one kit more
 * (an in-process override): a work item type, `launch`, whose one milestone opens a workgroup of
 * writer, researcher and reviewer and starts it with a task for writer, filed by chief of staff.
 * `fsdev dev --config` serves it.
 */
import { defineKit, handler, sequencer } from "@flow-state-dev/core";
import { actOutputSchema, defineWorkItemType, judgementSchema, milestoneInputSchema, workItems } from "@flow-state-dev/work-items";
import { openWorkgroup } from "@flow-state-dev/workforce";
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

/** The act: open the workgroup, its work started with a task for writer. The item's history says which. */
const act = sequencer({ name: "launch-act", inputSchema: milestoneInputSchema })
  .step(openWorkgroup({ members, start: { filer: need("GOAL_LEAD"), assignee: writer!, title: "Kick off the launch", goal: need("GOAL_KICKOFF") } }))
  .step(handler({ name: "launch-opened", inputSchema: z.unknown(), outputSchema: actOutputSchema, execute: (opened) => `opened ${(opened as { workgroup: string }).workgroup}` }));

/** The judge: the workgroup does the work, and the item waits for it. */
const judge = handler({
  name: "launch-judge",
  inputSchema: milestoneInputSchema,
  outputSchema: judgementSchema,
  execute: () => ({ verdict: "notYet" as const, reason: "the workgroup is at it", waits: true }),
});

const launch = defineWorkItemType({
  name: "launch",
  description: "A launch a workgroup prepares.",
  goal: "The launch is ready",
  outcomes: ["launched"],
  milestones: { work: { act, judge } },
  accept: handler({ name: "launch-accept", inputSchema: z.any(), outputSchema: z.string().nullable(), execute: () => null }),
});
const launches = defineKit({ name: "goal-launch", requires: [workItems], contributes: () => ({ [workItems.slots.types]: { launch } }), install: () => ({ flows: [] }) } as never)();

/** The folder this process runs in, opened as `flow-state start` opens one. */
const opened = await openWorkstationFolder();

export default await workstationApp(opened, { tree: need("GOAL_WORKERS_TREE"), moreKits: [launches] });
