import {
  defineFlow,
  generator,
  handler,
  sequencer
} from "@flow-state-dev/core";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { createExecutionContext, executeBlock } from "../src";
import { createInMemoryStores } from "../src/host";
import { createResponseEmitter } from "../src/host";
import { NetworkError } from "../src/errors/flow-error";
import { getResponseItems } from "../src/execution/internal/response";
import {
  createExecutionLogContext,
  summarizeForLog
} from "../src/execution/logging";
import { createExecutionMetadata } from "../src/execution/types";

async function createCtx(requestId: string) {
  const block = handler({
    name: "ctx-handler",
    inputSchema: z.number(),
    outputSchema: z.number(),
    execute: (value) => value
  });

  const flow = defineFlow({
    kind: "ctx-flow",
    actions: {
      run: {
        inputSchema: z.number(),
        block
      }
    }
  })();

  const stores = createInMemoryStores();
  const response = createResponseEmitter({
    requestId,
    now: () => 1
  });

  const ctx = await createExecutionContext({
    orgId: DEFAULT_ORG_ID,
    flow,
    actionName: "run",
    requestId,
    sessionId: "sess_ctx",
    userId: "user_ctx",
    modelResolver: Object.assign((modelId: string) => ({
      modelId,
      async generate() {
        if (modelId === "model-fail") {
          throw new Error("gfail");
        }

        return {
          text: "ok"
        };
      }
    }), { resolveId: (id: string) => id }),
    stores,
    response
  });

  return ctx;
}

describe("execution internals", () => {
  it("provides response item extraction fallback behavior", () => {
    expect(getResponseItems(null)).toEqual([]);
    expect(getResponseItems({})).toEqual([]);
    expect(
      getResponseItems({
        getItems: () => undefined
      })
    ).toEqual([]);
    expect(
      getResponseItems({
        getItems: () => [{ id: "x" }]
      })
    ).toEqual([{ id: "x" }]);
  });

  it("summarizes long log payloads and builds stable log context", async () => {
    const summary = summarizeForLog({
      payload: "x".repeat(400)
    }, 60);

    expect(summary.endsWith("…")).toBe(true);

    const ctx = await createCtx("req_log_context");
    const metadata = createExecutionMetadata(ctx, {
      blockName: "my-block",
      blockKind: "handler",
      attempt: 2
    });

    expect(createExecutionLogContext(metadata)).toMatchObject({
      requestId: "req_log_context",
      actionName: "run",
      blockName: "my-block",
      blockKind: "handler",
      attempt: 2
    });
  });

  it("builds execution metadata with explicit override and fallback paths", async () => {
    const ctx = await createCtx("req_meta");
    const metadata = createExecutionMetadata(ctx, {
      blockName: "x"
    });

    expect(metadata.requestId).toBe("req_meta");
    expect(metadata.userId).toBe("user_ctx");
    expect(metadata.blockName).toBe("x");

    const unknownUserMetadata = createExecutionMetadata(
      {
        ...ctx,
        user: {
          ...ctx.user,
          identity: {
            ...ctx.user.identity,
            userId: undefined
          }
        },
        request: {
          ...ctx.request,
          identity: {
            ...ctx.request.identity,
            userId: undefined
          }
        }
      } as any,
      {}
    );

    expect(unknownUserMetadata.userId).toBe("unknown_user");
  });

  it("dispatches all block kinds through executeBlock", async () => {
    const ctx = await createCtx("req_execute");

    const h = handler({
      name: "h",
      inputSchema: z.number(),
      outputSchema: z.number(),
      execute: (value) => value + 1
    });
    const s = sequencer({ name: "s", inputSchema: z.number() }).map((value) => value + 2);
    const g = generator({
      name: "g",
      inputSchema: z.string(),
      outputSchema: z.string(),
      model: "model",
      prompt: "prompt"
    });

    expect(s.config.execute).toBeUndefined();
    expect(g.config.execute).toBeUndefined();

    const hResult = await executeBlock({ block: h, input: 1, ctx });
    expect(hResult.output).toBe(2);

    const sResult = await executeBlock({ block: s, input: 1, ctx });
    expect(sResult.output).toBe(3);

    const gResult = await executeBlock({ block: g, input: "in", ctx });
    expect(gResult.output).toBe("ok");

    const gFail = generator({
      name: "g-fail",
      inputSchema: z.string(),
      outputSchema: z.string(),
      model: "model-fail",
      prompt: "prompt"
    });
    const gFailResult = await executeBlock({ block: gFail, input: "in", ctx });
    expect(gFailResult.error).toBeDefined();
  });

  it("handles executeBlock unknown kind and uses block-level retry policies", async () => {
    const ctx = await createCtx("req_block");

    const unknown = {
      kind: "not_real",
      name: "unknown-kind",
      config: {
        execute: async () => 1
      },
      run: async () => 1
    } as unknown as BlockDefinition;

    const unknownResult = await executeBlock({
      block: unknown,
      input: 1,
      ctx
    });
    expect(unknownResult.error?.code).toBe("execution_error");
    expect(unknownResult.output).toBeUndefined();

    let attempts = 0;
    const retrying = handler({
      name: "retrying",
      inputSchema: z.number(),
      outputSchema: z.number(),
      retry: {
        maxAttempts: 2,
        baseDelayMs: 0,
        retryableErrors: [NetworkError]
      },
      execute: () => {
        attempts += 1;
        if (attempts === 1) {
          throw new NetworkError("retry");
        }

        return 10;
      }
    });

    const result = await executeBlock({
      block: retrying,
      input: 0,
      ctx
    });

    expect(result.output).toBe(10);
    expect(result.error).toBeUndefined();
    expect(attempts).toBe(2);
  });
});
