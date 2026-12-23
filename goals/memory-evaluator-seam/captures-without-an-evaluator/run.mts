/**
 * Goal check — memory captures on a real model with no evaluator installed
 * (FIX-1555; the evaluator epic's leg (f)).
 *
 * Real model, real path, out of CI. See goal.md for the contract. The check
 * itself lives in `check.mts` so the epic's assembled goal can call it; this
 * runner hands its `f1:`…`f3:` lines to the goal DSL as the tags `f1`…`f3`.
 *
 * Run: pnpm tsx goals/memory-evaluator-seam/captures-without-an-evaluator/run.mts
 * Control: GOAL_CONTROL=throwing-evaluator (must fail f1 and f2; f3 goes red with them)
 */
import { DEFAULT_MODEL, loadFixture, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { checkCapturesWithoutAnEvaluator } from "./check.mts";

const fx = loadFixture<{ turn: string }>(import.meta.url);
// The default resolver declares no intents; ambient intent pins would make it throw.
stripIntentOverrides();

await goal("memory-evaluator-seam › it captures without an evaluator", { model: DEFAULT_MODEL, issue: "FIX-1555" })
  // An evaluator whose model throws: the capture fails, so nothing is added and the observer never runs.
  .control("throwing-evaluator", { mustFail: ["f1", "f2"], alsoRed: ["f3"] })
  .it("a turn stating a durable fact is captured, with no evaluator row in the trace", async ({ control, fail, evidence }) => {
    if (!process.env.AI_GATEWAY_API_KEY && !process.env.OPENAI_API_KEY) {
      throw new Error("blocked: neither AI_GATEWAY_API_KEY nor OPENAI_API_KEY is set: the observer needs a real model");
    }
    const result = await checkCapturesWithoutAnEvaluator({
      turn: fx.turn,
      model: DEFAULT_MODEL,
      ...(control === "throwing-evaluator" ? { control } : {}),
    });
    // The check's lines read `f1: …`: the label is the tag.
    for (const line of result.failures) {
      const [, tag, detail] = /^(f\d): ([\s\S]*)$/.exec(line) ?? [undefined, "f", line];
      fail(tag!, detail!);
    }
    evidence(result.evidence);
  })
  .run();
