import type { FlowInstance } from "@flow-state-dev/core/types";
import { testFlow } from "../test-utilities/testFlow";
import { runEvalCases } from "./runEvalCases";
import type { EvalFlowConfig, EvalReport } from "./types";

export async function evalFlow<TInput = unknown>(
  flow: FlowInstance,
  config: EvalFlowConfig<TInput>,
): Promise<EvalReport> {
  const { action, userId = "eval-user", flowOptions } = config;
  return runEvalCases(config, (input) =>
    testFlow({ ...flowOptions, flow, action, input, userId } as any),
  );
}
