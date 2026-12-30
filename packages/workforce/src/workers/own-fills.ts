/**
 * Workforce's own hook fills, which every worker flow on an installation
 * receives through `installation.session()`, ahead of what other kits and the
 * app put in the kit's `hooks` slot (ER-2: a kit's own fills at its install
 * position):
 *
 * - `requestStarted`: the user-turn mark on the flow's door (`workforce-mark-user-turn`).
 * - `requestFinished`: the seed of the app's declared routines (`workforce-seed-routines`).
 * - `orchestration.taskSettled`: a final failure's report (`workforce-report-task-failure`),
 *   then a failed or cancelled task's subscriptions ending (`workforce-end-task-subscriptions`).
 * - `orchestration.taskUndeliverable`: a final failure no conversation hears, reported
 *   (`workforce-report-undeliverable`).
 * - `orchestration.midwayQuestionAsked`: a task's question, told to its filer
 *   (`workforce-tell-midway-question`).
 *
 * The last two are points the conversation ledger carries, raised by
 * orchestration; they are not on the kit's `hooks` slot.
 */
import type { HookSlotFill } from "@flow-state-dev/core";
import { REQUEST_FINISHED, REQUEST_STARTED } from "@flow-state-dev/core/internal";
import { midwayQuestionAskedHook, taskSettledHook, taskUndeliverableHook } from "@flow-state-dev/orchestration/internal";
import { reportTaskFailureFill, reportUndeliverableFill } from "../error-reporter/task-failure-fill";
import { midwayQuestionFill } from "../messages/midway-question";
import { routineSeedFill } from "../routines/seed-fill";
import { markUserTurnFill } from "../standing-rules/user-turn";
import { endTaskSubscriptionsFill } from "../subscriptions/task-teardown-fill";
import type { WorkerInstallation } from "./installation";

/** The points the workforce kit's `hooks` slot takes, by the name a contribution uses. */
export const WORKFORCE_HOOK_POINTS = {
  requestStarted: REQUEST_STARTED.hook,
  requestFinished: REQUEST_FINISHED.hook,
  taskSettled: taskSettledHook
} as const;

/** Workforce's own fills for `installation`'s worker flows, in order. */
export function workforceOwnFills(installation: WorkerInstallation): HookSlotFill[] {
  return [
    { hook: WORKFORCE_HOOK_POINTS.requestStarted, block: markUserTurnFill },
    { hook: WORKFORCE_HOOK_POINTS.requestFinished, block: routineSeedFill(installation) },
    { hook: WORKFORCE_HOOK_POINTS.taskSettled, block: reportTaskFailureFill },
    { hook: WORKFORCE_HOOK_POINTS.taskSettled, block: endTaskSubscriptionsFill },
    { hook: taskUndeliverableHook, block: reportUndeliverableFill },
    { hook: midwayQuestionAskedHook, block: midwayQuestionFill(installation) }
  ];
}
