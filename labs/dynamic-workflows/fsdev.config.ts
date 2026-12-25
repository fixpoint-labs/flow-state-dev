/**
 * fsdev wiring for the lab. Two flows:
 *  - `compiled-workflows`: the triage config as build-time actions, `compiled` and `generated`
 *  - `workflow-runner`: `save` a config to the user's resources, then `run` it by name (the default
 *    store is in memory, so save and run in one process; the tests do)
 *
 *   pnpm fsdev run compiled-workflows compiled -i '{"text":"App crash","files":["a.txt"]}'
 *   pnpm fsdev run compiled-workflows generated -i '{"text":"How do I change billing?","files":[]}'
 */
import { defineFlow } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createFlowState } from "@flow-state-dev/engine";
import { compileWorkflow } from "./src/compile";
import { catalog, triageConfig } from "./src/example";
import { workflowRunnerFlow } from "./src/from-resource";
import { triage as generated } from "./src/generated/triage";

const compiledFlow = defineFlow({
  kind: "compiled-workflows",
  actions: { compiled: { block: compileWorkflow(triageConfig, catalog) }, generated: { block: generated } }
} as never);

export default createFlowState({
  flows: [compiledFlow() as unknown as FlowInstance, workflowRunnerFlow({ catalog })() as unknown as FlowInstance]
} as never);
