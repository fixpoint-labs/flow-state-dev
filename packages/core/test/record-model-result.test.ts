/**
 * A tool attempt that timed out runs on beside the retry that replaced it, on the same context. The row
 * records the newest attempt, and the ledger hears every one.
 */
import { describe, expect, it } from "vitest";
import { runRecordingModelResult } from "../src/blocks/internal/record-model-result";
import type { BlockContext, BlockDefinition, BlockOutputHint, GeneratorModelResultPayload } from "../src/types/block";

/** A generator whose every run reports model `name` and points at message `name`, when told to. */
function reportsOnCue() {
  const cues = new Map<string, () => void>();
  const run = async (name: string, ctx: BlockContext & { _blockOutputHint?: BlockOutputHint }) => {
    await new Promise<void>((cue) => cues.set(name, cue));
    ctx._runtimeHooks?.onGeneratorModelResult?.({
      model: name,
      identity: { actual: name },
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    } as unknown as GeneratorModelResultPayload);
    ctx._blockOutputHint = { kind: "ref", sourceItemId: name };
    return name;
  };
  return { block: { kind: "generator", name: "called", run } as unknown as BlockDefinition, cue: (name: string) => cues.get(name)!() };
}

describe("a block run twice on one context, as a tool and its retry are", () => {
  it.each([
    ["before the retry answers", ["first", "retry"]],
    ["after the retry answered", ["retry", "first"]],
  ])("keeps the retry's model and output on the row when the first reports %s, and counts both", async (_when, order) => {
    const counted: string[] = [];
    const ctx = { _runtimeHooks: { onGeneratorModelResult: (payload: GeneratorModelResultPayload) => void counted.push(payload.model) } } as unknown as BlockContext;
    const { block, cue } = reportsOnCue();
    const runs: Record<string, Promise<unknown>> = {};
    for (const name of ["first", "retry"]) runs[name] = runRecordingModelResult(block, name, ctx);
    for (const name of order) {
      cue(name);
      await runs[name];
    }
    expect(ctx).toMatchObject({
      _generatorModelIdentity: { actual: "retry" },
      _generatorModelUsage: { model: "retry" },
      _blockOutputHint: { sourceItemId: "retry" },
    });
    expect(counted).toEqual(order);
  });
});
