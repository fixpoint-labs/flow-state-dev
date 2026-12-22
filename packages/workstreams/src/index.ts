/**
 * `@flow-state-dev/workstreams`: work that runs in milestones, written as config of blocks, and
 * the kit that runs it. `defineWorkstream` checks a workstream's config before anything runs; the
 * `workstreams` kit installs the one flow that runs every workstream and the progress entry
 * anyone in the organization reads; `openWorkstream` opens one by key from an app's own event;
 * `rollupWorkstreams` adds up a set of progress entries and names the ones that went quiet.
 */
export {
  actOutputSchema,
  defineWorkstream,
  judgementSchema,
  milestoneInputSchema,
  type ActBlock,
  type DefinedWorkstream,
  type Judgement,
  type JudgeBlock,
  type MilestoneConfig,
  type MilestoneInput,
  type VerdictMove,
  type WorkstreamAnswer,
  type WorkstreamConfig,
  type WorkstreamQuestion,
} from "./define";
export {
  WORKSTREAM_FLOW,
  workstreamEventSchema,
  workstreamViewSchema,
  type OpenInput,
  type WorkstreamEvent,
  type WorkstreamFlowOptions,
  type WorkstreamView,
} from "./flow";
export { openWorkstream, workstreamDispatchKey, workstreams, type OpenedWorkstream, type OpenWorkstream } from "./kit";
export {
  PROGRESS_HISTORY_KEPT,
  progressKey,
  WORKSTREAM_PROGRESS_PATTERN,
  workstreamProgress,
  workstreamProgressSchema,
  type WorkstreamProgress,
  type WorkstreamStatus,
} from "./progress";
export { QUIET_AFTER_MS, rollupWorkstreams, type RollupEntry, type RollupOptions, type WorkstreamRollup } from "./rollup";
