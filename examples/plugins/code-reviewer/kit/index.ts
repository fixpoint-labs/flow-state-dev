/**
 * Code Reviewer plugin kit (`kit/index.ts`).
 *
 * Contributes:
 * - `workforce.workerFlows`: the `review-manager` worker flow
 * - `harnesses.workerFlows`: the `code-reviewer` worker flow, built with the
 *   app's harnesses so it runs a reviewer harness read-only in the coding
 *   task's own folder
 * - `harnesses.hooks.reviewRequested`: triggers Review Manager as soon as a
 *   coding task finishes coding with changed code files and enters the Review
 *   dialog (before the user merges or marks it done, and again on revision rounds)
 * - `workforce.hooks.taskSettled`: fallback trigger for non-reviewed coding tasks
 * - `workforce.uses`: the `codeReviewer` capability (`listReviews`, `getReview`,
 *   `readReviewDiff` tools + `brief` context preset)
 * - `teammates.panelTabs`: a `Reviews` tab inside Review Manager's right-hand
 *   worker panel (`worker: "review-manager"`), leaving the left nav bar untouched
 * - `teammates.taskReview`: an Automated Code Review card rendered directly
 *   inside the coding task's Review dialog (and completed task popup)
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { workforce } from "@flow-state-dev/workforce/kit";
import { createCodeReviewerCapability } from "./capability";
import { createCodeReviewerApiFlow } from "./flow";
import {
  CODE_REVIEWER_FLOW,
  REVIEW_MANAGER_FLOW,
  REVIEW_MANAGER_WORKER,
  createReviewRequestedHook,
  createTaskSettledReviewHook,
} from "./hook";
import { createCodeReviewerWorkerFlow, createReviewManagerWorkerFlow } from "./review-flows";
import { codeReviewerConfigSchema, resolveCodeReviewerConfig } from "./schema";

const TEAMMATES_KIT = {
  kitName: "teammates",
  slots: {
    panelTabs: "teammates.panelTabs",
    taskReview: "teammates.taskReview",
  },
} as const;

/** Absolute path to a UI fill inside this installed plugin's `ui/` folder. */
function uiEntry(file: string): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
}

export default defineKit({
  name: "code-reviewer",
  config: codeReviewerConfigSchema,
  requires: [TEAMMATES_KIT, workforce, harnesses],
  contributes: ({ config }) => {
    const resolved = resolveCodeReviewerConfig(config);
    return {
      [workforce.slots.workerFlows]: {
        [REVIEW_MANAGER_FLOW]: createReviewManagerWorkerFlow(resolved),
      },
      // Through the harnesses kit, which hands the flow the app's harnesses to review with.
      [harnesses.slots.workerFlows]: {
        [CODE_REVIEWER_FLOW]: createCodeReviewerWorkerFlow(resolved),
      },
      [harnesses.slots.hooks.reviewRequested]: [createReviewRequestedHook(resolved)],
      [workforce.slots.hooks.taskSettled]: [createTaskSettledReviewHook(resolved)],
      [workforce.slots.uses]: [createCodeReviewerCapability(resolved)],
      [TEAMMATES_KIT.slots.panelTabs]: {
        "code-reviewer/reviews": {
          title: "Reviews",
          label: "Reviews",
          order: 5,
          worker: REVIEW_MANAGER_WORKER,
          entry: uiEntry("reviews-panel.tsx"),
        },
      },
      [TEAMMATES_KIT.slots.taskReview]: {
        "code-reviewer/task-review": {
          title: "Automated Code Review",
          order: 10,
          entry: uiEntry("task-review-card.tsx"),
        },
      },
    };
  },
  install: ({ config }) => {
    const resolved = resolveCodeReviewerConfig(config);
    return {
      flows: [createCodeReviewerApiFlow(resolved)],
    };
  },
});
