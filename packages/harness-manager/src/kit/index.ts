/**
 * `@flow-state-dev/harness-manager/kit`: coding harnesses as a kit, and the
 * one coding worker flow it contributes to workforce.
 *
 * The only entry of this package that imports workforce.
 */
export { harnesses, HARNESS_HOOK_POINTS, type HarnessesConfig, type HarnessesInHand, type HarnessWorkerFlow } from "./harnesses-kit";
export { reviewRequestedHook, reviewRequestedValueSchema, type ReviewRequestedValue } from "../manager";
export { HARNESSES_FLOW } from "../coding-board-ref";
export { CODER_FLOW } from "../coder-flow-name";
export { codingDrainBudgetMs, type CoderFlowOptions, type CoderWorkerExtension } from "./coder-flow";
export { KIT_MODE, type CoderMode, type CodingTaskInputField } from "./coder-modes";
export { codingTaskInputSchema, isCheckedCodingTask, type CodingTaskInput, type WorkerLock } from "./coding-task-input";
export { CODE_WITH_FIELD, codeWithSchema, type CodeWith } from "./code-with";
