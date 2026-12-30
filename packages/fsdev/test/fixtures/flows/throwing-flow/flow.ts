/**
 * Test fixture: a flow whose actions fail, for error handling tests.
 * `fail` throws in its block; `answerThenEndFails` answers, then a
 * request-end verdict fails the request, so the run fails after the action
 * answered. (A lifecycle hook fill after the action's block never fails a
 * request; a verdict is the one way to.)
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import { onRequestEnded } from "@flow-state-dev/core/internal";
import { z } from "zod";

const throwingHandler = handler({
  name: "throwing-handler",
  inputSchema: z.object({ message: z.string() }),
  outputSchema: z.object({ result: z.string() }),
  execute: async () => {
    throw new Error("Intentional test error from flow");
  },
});

const answeringHandler = handler({
  name: "answering-handler",
  inputSchema: z.object({ message: z.string() }),
  execute: async (_input, ctx) => {
    onRequestEnded(ctx, () => ({ fail: new Error("Intentional request-end verdict") }));
    return { ok: false, error: "already settled" };
  },
});

const throwingFlow = defineFlow({
  kind: "throwing",
  actions: {
    fail: throwingHandler,
    answerThenEndFails: answeringHandler,
  },
});

const flow = throwingFlow();

export default flow;
