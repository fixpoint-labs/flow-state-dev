/**
 * Runs a block so that its own `block_trace` row records what its model call
 * spent and which model answered.
 */
import type { BlockContext, BlockDefinition, BlockOutputHint, GeneratorModelResultPayload } from "../../types/block";
import { asRuntime } from "../../types/block";
import type { BlockTraceItem } from "../../items/types";
import { cacheTokensOf } from "../../helpers/cache-tokens";

/** The newest run on each scoped context: the one whose report its row records. */
const newestRun = new WeakMap<BlockContext, symbol>();

/**
 * Run `block` on its scoped context. A generator or an evaluator reports its
 * model result through `onGeneratorModelResult`; the report is noted on
 * `scopedCtx`, where the `output` phase of `_withExecutionScope` reads it onto
 * the row, and passed on to the request's spend ledger. It is noted as it
 * arrives, so a block that fails after its model answered still records it.
 *
 * A tool's retry runs on the same context as the attempt it replaces, and an
 * attempt that timed out runs on. Once a newer run has started, an older one
 * no longer writes to the row; its spend still reaches the ledger.
 *
 * Every runner of a block goes through here (the engine at an action's root,
 * a sequencer or router child, a generator's tool call), so a row says the
 * same wherever its block ran.
 */
export async function runRecordingModelResult(
  block: BlockDefinition<any, any>,
  input: unknown,
  scopedCtx: BlockContext
): Promise<unknown> {
  if (block.kind !== "generator" && block.kind !== "evaluator") return asRuntime(block).run(input, scopedCtx);

  const trace = scopedCtx as {
    _generatorModelUsage?: BlockTraceItem["modelUsage"];
    _generatorModelIdentity?: BlockTraceItem["model"];
    _blockOutputHint?: BlockOutputHint;
  };
  const run = Symbol(block.name);
  newestRun.set(scopedCtx, run);
  const ownsTrace = () => newestRun.get(scopedCtx) === run;
  const execCtx: BlockContext & { _blockOutputHint?: BlockOutputHint } = {
    ...scopedCtx,
    _runtimeHooks: {
      ...scopedCtx._runtimeHooks,
      onGeneratorModelResult: (payload: GeneratorModelResultPayload) => {
        // A finished step's report is the ledger's; the run's aggregate is the row's.
        if (payload.countsIn !== "ledger" && ownsTrace()) {
          if (payload.identity !== undefined) trace._generatorModelIdentity = payload.identity;
          if (payload.usage !== undefined) {
            const cache = cacheTokensOf(payload.usage, payload.providerMetadata);
            trace._generatorModelUsage = {
              model: payload.model,
              promptTokens: payload.usage.promptTokens,
              completionTokens: payload.usage.completionTokens,
              totalTokens: payload.usage.totalTokens,
              providerMetadata: payload.providerMetadata,
              cacheReadTokens: cache.read,
              cacheCreationTokens: cache.creation,
            };
          }
        }
        scopedCtx._runtimeHooks?.onGeneratorModelResult?.(payload);
      },
    },
  };
  const output = await asRuntime(block).run(input, execCtx);
  // A generator that streams text points its row at the message it streamed,
  // on the context it ran with.
  if (execCtx._blockOutputHint !== undefined && ownsTrace()) trace._blockOutputHint = execCtx._blockOutputHint;
  return output;
}
