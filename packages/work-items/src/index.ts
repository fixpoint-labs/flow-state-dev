/**
 * `@flow-state-dev/work-items`: one shared record per piece of work, such as a pull request. It
 * outlives every task and session that works on it, and closes only when its source says so.
 *
 * `defineWorkItemType` describes a kind of work, `workItems` is the kit an app installs,
 * `openWorkItem` makes or finds an item from a task, and `readWorkItem` reads one.
 */
export { openWorkItem, workItems } from "./kit";
export { readWorkItem, workItemResources, type WorkItem, type WorkItemRef } from "./record";
export { defineWorkItemType, lookInputSchema, type DefinedWorkItemType, type LookAnswer } from "./type";
