// Throwaway POC for FIX-3432: what a tool limit does today when it fires.
// Run from packages/core: npx tsx ../../specs/issues/FIX-3432/poc/tool-limit-today/today.mts
// A tool that takes 1.5s and records when it finishes, under flowTools.defaults.timeoutMs = 300,
// once alone and once with a retry policy. Reads: what the caller got, whether the tool's
// signal was aborted at the limit, and whether the tool finished anyway (and how many copies).
import { z } from "zod";
import { handler } from "../../../../../packages/core/src";
import { buildToolExecutor } from "../../../../../packages/core/src/blocks/internal/tool-executor";
import { createMockContext } from "../../../../../packages/core/test/helpers";

async function run(label: string, retry: { maxAttempts: number; baseDelayMs: number } | undefined) {
  const started: number[] = [];
  const finished: number[] = [];
  const abortedAtLimit: boolean[] = [];
  const t0 = Date.now();
  const slow = handler({
    name: "slow",
    inputSchema: z.object({}),
    outputSchema: z.object({ ok: z.boolean() }),
    execute: async (_input, ctx) => {
      const copy = started.push(Date.now() - t0);
      await new Promise((r) => setTimeout(r, 1500));
      abortedAtLimit[copy - 1] = ctx.signal?.aborted === true;
      finished.push(Date.now() - t0);
      return { ok: true };
    },
  });
  const ctx = createMockContext();
  const execute = buildToolExecutor(
    slow as never,
    {
      flowTools: { defaults: { timeoutMs: 300, ...(retry ? { retry } : {}) } },
      generatorBlockName: "g",
      itemVisibility: undefined,
      agentName: undefined,
      statusGuard: { active: 0, saved: "" },
    },
    ctx,
  );
  const outcome = await execute({}).then(
    () => "returned",
    (e: Error) => `threw at ${Date.now() - t0}ms: ${e.message}`,
  );
  await new Promise((r) => setTimeout(r, 2500));
  console.log(`${label}: caller ${outcome}`);
  console.log(`  copies started at ${JSON.stringify(started)}ms, finished at ${JSON.stringify(finished)}ms`);
  console.log(`  tool's signal aborted by the limit: ${JSON.stringify(abortedAtLimit)}`);
}

await run("limit alone", undefined);
await run("limit + retry policy (3 attempts)", { maxAttempts: 3, baseDelayMs: 10 });
process.exit(0);
