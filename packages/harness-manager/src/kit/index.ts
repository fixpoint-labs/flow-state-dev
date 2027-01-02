/**
 * `@flow-state-dev/harness-manager/kit`: coding harnesses as a kit, and the
 * one coding worker flow it contributes to workforce.
 *
 * The only entry of this package that imports workforce.
 */
export { harnesses, type HarnessesConfig } from "./harnesses-kit";
export { HARNESSES_FLOW } from "../coding-board-ref";
export { CODER_FLOW } from "../coder-flow-name";
export { codingDrainBudgetMs, type CoderFlowOptions, type CoderWorkerExtension } from "./coder-flow";
export { workDestinationSchema, type LandOn, type WorkDestination, type WorkIn } from "../work-destination";
export type { CoderModels, ModelsByHarness, TaskComplexity } from "./coder-models";
export { KIT_MODE, type CoderMode, type CodingTaskInputField } from "./coder-modes";
export { codingTaskChanges } from "./coding-task-changes";
export { codingTaskInputSchema, isCheckedCodingTask, type CodingTaskInput } from "./coding-task-input";
