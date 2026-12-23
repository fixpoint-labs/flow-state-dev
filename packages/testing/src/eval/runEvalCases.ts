import { createLimiter } from "./concurrency";
import { buildReport } from "./report";
import type {
  EvalCase,
  EvalCaseResult,
  EvalReport,
  Scorer,
  ScoreResult,
} from "./types";

/**
 * Run every case of a dataset through `runCase`, score each output, and
 * report. A case that fails is reported with its error and no scores; an
 * aborted `signal` rejects the whole eval.
 */
export async function runEvalCases<TInput>(
  config: {
    dataset: EvalCase<TInput, any>[];
    scorers: Scorer<any>[];
    concurrency?: number;
    signal?: AbortSignal;
  },
  runCase: (input: TInput) => Promise<{ output?: unknown; error?: Error | null }>,
): Promise<EvalReport> {
  const { dataset, scorers, concurrency = 1, signal } = config;
  const limiter = createLimiter(concurrency);
  const startedAt = Date.now();

  const promises = dataset.map((evalCase, index) =>
    limiter.run(async (): Promise<EvalCaseResult> => {
      if (signal?.aborted) {
        throw new Error("Eval aborted");
      }

      const caseId = evalCase.id ?? `case-${index}`;
      const caseStart = Date.now();

      try {
        const result = await runCase(evalCase.input);

        const output = result.output;

        if (result.error) {
          return {
            caseId,
            input: evalCase.input,
            output,
            expected: evalCase.expected,
            error: { message: result.error.message, name: result.error.name },
            scores: {},
            passed: false,
            durationMs: Date.now() - caseStart,
          };
        }

        const scores: Record<string, ScoreResult> = {};

        for (const scorer of scorers) {
          const scoreResult = await scorer.score({
            output,
            expected: evalCase.expected,
            input: evalCase.input,
          });
          scores[scorer.name] = scoreResult;
        }

        const allPassed = Object.values(scores).every((s) => s.passed);

        return {
          caseId,
          input: evalCase.input,
          output,
          expected: evalCase.expected,
          scores,
          passed: allPassed,
          durationMs: Date.now() - caseStart,
        };
      } catch (err) {
        const error =
          err instanceof Error
            ? { message: err.message, name: err.name }
            : { message: String(err), name: "Error" };

        return {
          caseId,
          input: evalCase.input,
          output: undefined,
          expected: evalCase.expected,
          error,
          scores: {},
          passed: false,
          durationMs: Date.now() - caseStart,
        };
      }
    }),
  );

  const results = await Promise.all(promises);
  return buildReport(results, startedAt);
}
