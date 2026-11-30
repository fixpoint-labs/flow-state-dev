// FIX-1794 S6.
/**
 * A task as a worker reads it: a leaf module, so the task entry
 * (`./task-entry`) and the plan (`./plan`) read a task with one spelling.
 */
import { renderSteers } from "@flow-state-dev/orchestration/internal";
import { chosenTitle, type TaskWorkerInput } from "@flow-state-dev/orchestration/tasks";
import { routedBriefOf, routedMessage } from "../coordinator/routed-brief";

// FIX-2086.
/** The lead a worker reads the steers in its brief under. */
const STEERED_SINCE_FILED =
  "Since this task was filed, you were also sent the messages below about it, oldest first. They are part of the task: follow them.";

// FIX-2086; FIX-2083.
/**
 * A task as a worker reads it: the title when one was chosen, the goal, the
 * task's context, its structured input as JSON when it carries any, and every
 * steer sent into it since it was filed, taken or not, so a retry
 * is never run as first filed. A routed task leads with the
 * message it hands on, as written, in place of its title and goal.
 */
export function taskMessage(task: TaskWorkerInput): string {
  const brief = routedBriefOf(task);
  const lines = [
    brief !== undefined ? routedMessage(brief, task.goal) : chosenTitle(task) === undefined ? task.goal : `${task.title}\n\n${task.goal}`
  ];
  if (task.context !== undefined && task.context.trim().length > 0) lines.push(`Context:\n${task.context}`);
  if (hasInput(task.input)) lines.push(`Input:\n${JSON.stringify(task.input, null, 2)}`);
  const steers = steersBrief(task);
  if (steers !== undefined) lines.push(steers);
  return lines.join("\n\n");
}

/** A task's steers, as its brief shows them, or `undefined` when it has none. */
function steersBrief(task: Pick<TaskWorkerInput, "steers">): string | undefined {
  return task.steers === undefined || task.steers.length === 0 ? undefined : renderSteers(task.steers, STEERED_SINCE_FILED);
}

/** True for a task input worth showing: present, and not an empty object. */
function hasInput(input: unknown): boolean {
  if (input === undefined || input === null) return false;
  if (typeof input === "object" && !Array.isArray(input)) return Object.keys(input).length > 0;
  return true;
}
