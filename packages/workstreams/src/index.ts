/**
 * `@flow-state-dev/workstreams`: work that runs in milestones, written as config of blocks.
 * `defineWorkstream` checks a workstream's config before anything runs; the schemas are what an
 * act or judge block reads and returns.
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
  type WorkstreamConfig,
} from "./define";
