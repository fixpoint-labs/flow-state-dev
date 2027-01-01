/**
 * `@flow-state-dev/harness-manager/browser` — the names a browser component
 * needs from this package, and nothing that runs a harness.
 *
 * The package root is not safe to bundle for a browser: the manager provisions
 * checkouts and runs git through `@flow-state-dev/workspace`, which imports
 * Node built-ins. Import from here in a client component instead.
 *
 * `test/browser-subpath-safe.spec.ts` walks this entry's import graph, through
 * the workspace packages it reaches, and fails on any Node built-in.
 *
 * `workPlace` is re-exported from `./work-place`, its own import-free entry,
 * which stays published and is also exported from the package root.
 */
export {
  readRecordedWork,
  type FileTouch,
  type OpenedPullRequest,
  type PlanStep,
  type RecordedRun,
  type RecordedWork,
  type RecordedWorkClient,
} from "./recorded-work";
export { CODER_FLOW } from "./coder-flow-name";
export { harnessReadinessViewRef } from "./readiness-view-ref";
export { codingBoardViewRef, harnessModelsViewRef, recordedWorkViewRef, refreshPullRequests, runChangesViewRef } from "./coding-board-ref";
export type { CodingBoardTask, CodingBoardView } from "./kit/coding-board";
export type { HarnessModels } from "./kit/models-view";
export type { RecordedWorkView } from "./recorded-work-view";
export type { LandOn, WorkIn } from "./work-destination";
export { landedOf, type LandedWork } from "./landed-work";
export { harnessUsageViewRef, recheckHarnessUsage } from "./usage-view-ref";
export { reviewDetail, type ReviewCheck, type ReviewCommit, type ReviewDetail, type ReviewFile, type ReviewLand, type ReviewPullRequest, type ReviewPullRequestTip, type ReviewScreenshot, type ReviewScreenshots, type ReviewWorkPullRequest } from "./review-detail";
export { latestReviewStop, readReviewStops, reviewRounds, type ReviewRound, type ReviewStop, type ReviewStopsClient } from "./review-rounds";
export { RUN_REPORT_HEADINGS, runReport, type RunReport, type RunReportCheck, type RunReportCheckStatus, type RunReportSection } from "./run-report";
export { shellWord, workPlace, type WorkPlace, type WorkPlaceCommands, type WorkPlaceViewer } from "./work-place";
export {
  pullRequestWait,
  readSessionPullRequests,
  type PullRequestRecordResourceState,
  type PullRequestWait,
  type PullRequestWaitInput,
  type SessionPullRequest,
  type WaitedPullRequest,
} from "./pull-request-wait";
