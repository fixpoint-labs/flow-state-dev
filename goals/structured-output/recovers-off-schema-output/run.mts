/** What this run proves is `goal.md` beside this file. */
import { z } from "zod";
import { createModelResolver, defineFlow, DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { planAndExecute } from "@flow-state-dev/patterns/plan-and-execute";
import { forceModelResolver } from "../../../packages/core/src/models/force-model-resolver.ts";
import { goalSessionId, loadFixture, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

// A LITERAL, deliberately — not `goalModel()`, and not `DEFAULT_MODEL`.
//
// goal.md pins this model because it is the one that surfaced the bug ("do not
// substitute"). Routing it through `goalModel()` would let an ambient
// `GOAL_MODEL` silently swap in a more schema-compliant model, and the run
// would report PASS without ever exercising the off-schema recovery this goal
// exists to check. A contract-pinned model must never be overridable.
const MODEL = "vercel:zai/glm-5.2";

const fixture = loadFixture<{ message: string; minAnswerChars: number }>(import.meta.url, "goal.json");

// A bare `createModelResolver()` rejects a pinned intent ladder; clear it so the
// resolver wires the gateway from the env. The forced wrapper then sends every
// generator, the coercion repair call included, to MODEL: GLM coercing its own output.
stripIntentOverrides();

await goal("structured-output › it recovers off-schema output", { model: MODEL, issue: "FIX-841", needs: ["AI_GATEWAY_API_KEY"] })
  .it("plan-and-execute with replanning completes on GLM 5.2 with a substantive answer", async ({ check, evidence }) => {
    // Replanning on: the LLM evaluator is the replan-loop model whose off-schema output this goal is about.
    const pae = planAndExecute({ name: "so-pae", model: MODEL, search: true, enableReplanning: true });
    const flow = defineFlow({
      kind: "so-pae",
      actions: { run: { block: pae as never, inputSchema: z.object({ goal: z.string() }) } },
    })({ id: "so-pae" });

    const res = await runAction({
      orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: { goal: fixture.message },
      userId: "goal-user",
      sessionId: goalSessionId("so-pae"),
      stores: createInMemoryStores(),
      runtimeConfig: { modelResolver: forceModelResolver(createModelResolver(), MODEL), logger: silentLogger } as never,
    });

    // The headline: pre-fix the run aborts with an execution_error here.
    check("completed", !res.error, `run did not complete: ${res.error?.message}`);

    // Anti-game: only the task-board substrate the pattern runs on emits these, so the run went through the replan loop.
    const planItems = (res.items as { type?: string; dataType?: string }[]).filter(
      (i) => i.type === "data" && (i.dataType === "task-change" || i.dataType === "task-board-meta"),
    );
    check("plan-items", planItems.length > 0, "no plan-and-execute items (task-change / task-board-meta) — the replan loop did not run");

    const answer = typeof res.output === "string" ? res.output : "";
    check(
      "answer",
      answer.length >= fixture.minAnswerChars,
      `answer too short (${answer.length} < ${fixture.minAnswerChars} chars): ${JSON.stringify(answer.slice(0, 200))}`,
    );
    evidence(`plan-and-execute completed on ${MODEL}: ${planItems.length} plan items, ${answer.length}-char answer; off-schema replan-loop output was recovered, not fatal`);
  })
  .run();
