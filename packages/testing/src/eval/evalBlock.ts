import type { BlockDefinition } from "@flow-state-dev/core/types";
import type { BlockInput, BlockOutput } from "../test-utilities/types";
import { testBlock } from "../test-utilities/testBlock";
import { runEvalCases } from "./runEvalCases";
import type { EvalBlockConfig, EvalReport } from "./types";

export async function evalBlock<TBlock extends BlockDefinition<any, any>>(
  block: TBlock,
  config: EvalBlockConfig<BlockInput<TBlock>, BlockOutput<TBlock>>,
): Promise<EvalReport> {
  return runEvalCases(config, (input) =>
    testBlock(block, { ...config.blockOptions, input } as any),
  );
}
