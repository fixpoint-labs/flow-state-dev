/**
 * The `planner` flow — one file under `workforce/flows/workers/`, basename =
 * the flow the planner's `WORKER.md` names in its `flow:` line.
 *
 * The planner files work for its delegates on its own conversation's board.
 * Its flow is a `workerFlow` definition, so Workforce installs its task board
 * and a conversation with the planner has the task actions (`createTask_tasks`,
 * `updateTask_tasks`, `listTasks_tasks`, …) while one of
 * the planner's `delegates:` takes a task. A row filed there names its
 * delegate by worker id, and the board hands it to that worker's task
 * session at once. A user answers a row parked on its worker's question
 * through the same conversation's `updateTask_tasks`, naming the question.
 *
 * No model: the planner's own turn says it heard a line, and a task's notice
 * lands in the conversation as a line without waking it.
 */

import { workerConfigSchema, type WorkerInstallation } from "@flow-state-dev/workforce";
import { hearingDoor } from "../../../../run-lab/hearing-door.mts";

/** The flow the planner's `WORKER.md` names in its `flow:` line. **Pinned** — the basename must match. */
export const PLANNER_FLOW = "planner";

export interface PlannerFlowOptions {
  /** The installation whose workers run on this flow, and whose delegates take its tasks. */
  installation: WorkerInstallation;
}

/**
 * The `planner` flow's definition, for `workerFlow` to build: the hearing
 * door, and its entry points. It declares no `onTaskSettled`: a task's ending
 * lands as a line in the conversation, and nothing here acts on it.
 */
export function definePlannerFlow(options: PlannerFlowOptions) {
  const { installation } = options;
  return {
    kind: PLANNER_FLOW,
    cardinality: "collection",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources },
    actions: { ...hearingDoor },
    onMessageReceived: hearingDoor.respond.block,
  };
}
