/**
 * On a host that serves more than one principal, model calls use the
 * install's keys: the launch environment, `--dotenv` and the trusted folder's
 * `.flow-state/.env`. A generator's call and an evaluator's model string both
 * resolve with them, for every principal, and neither refuses. Keys are per
 * install, not each person's (the owner's decision), so neither the
 * operator's `~/.flow-state/.env` nor a principal's own folder is read for a key.
 */
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createClient } from "@flow-state-dev/client";
import { boolean, defineFlow, evaluator } from "@flow-state-dev/core";
import type { EvaluationModel, ModelResolver } from "@flow-state-dev/core/types";
import { createFlowState, createInProcessFetch } from "@flow-state-dev/engine";
import { openAppFolder } from "../src/host/cli/folder";
import { resolveScopes } from "../src/scopes";
import { grantTrust } from "../src/trust";
import { useSandbox } from "./helpers";

// The app's key must reach the resolver from the folder, not from whatever the test process holds.
vi.hoisted(() => {
  delete process.env.OPENAI_API_KEY;
});

/** Each model the stand-in resolver hands out, named by the `OPENAI_API_KEY` it saw. */
const usedKeys: string[] = [];

// Stands in for core's `createModelResolver`, which the host's `models()` builds: it records the key
// a real resolver would send, read where a real one reads it, at the call.
vi.mock("@flow-state-dev/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@flow-state-dev/core")>();
  const keyEcho = (): ModelResolver => {
    const evaluation: EvaluationModel = {
      specificationVersion: "v4",
      provider: "echo.evaluation",
      modelId: "echo",
      supportedQuestionTypes: ["boolean"],
      doEvaluate: (async () => {
        usedKeys.push(process.env.OPENAI_API_KEY ?? "none");
        return { answers: { urgent: { type: "boolean", probability: 0.9 } }, usage: { inputTokens: 1, outputTokens: 1 }, warnings: [] };
      }) as EvaluationModel["doEvaluate"],
    };
    return Object.assign(
      () => {
        usedKeys.push(process.env.OPENAI_API_KEY ?? "none");
        return {} as never;
      },
      { resolveId: (id: string) => id, resolveEvaluationModel: () => evaluation },
    );
  };
  return { ...core, createModelResolver: keyEcho };
});

const box = useSandbox();
const kit = { kitName: "triage-app", configSchema: z.object({}) };
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  delete process.env.OPENAI_API_KEY;
  usedKeys.length = 0;
});

const flow = defineFlow({
  kind: "triage",
  actions: {
    run: {
      inputSchema: z.object({ message: z.string() }),
      block: evaluator({
        name: "triage",
        model: "openai/gpt-6-luna",
        inputSchema: z.object({ message: z.string() }),
        state: (input) => input.message,
        questions: { urgent: boolean("Does this need someone now?") },
      }),
    },
  },
})();

/** Run the evaluator flow as `user` on a host over `models`, the principal set by the host's resolver. */
function runAs(models: ModelResolver) {
  const state = createFlowState({
    flows: [flow],
    modelResolver: models,
    resolvePrincipal: ({ request }) => ({ userId: request?.headers.get("x-user") ?? "", orgId: "acme" }),
  });
  cleanups.push(() => state.dispose());
  const inProcess = createInProcessFetch(state as never) as unknown as typeof fetch;
  return async (user: string) => {
    const fetcher = ((input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("x-user", user);
      return inProcess(input, { ...init, headers });
    }) as typeof fetch;
    const client = createClient({ userId: user, baseUrl: "", fetcher }).flow("triage");
    const { id: sessionId } = await client.createSession();
    return (await (await client.send("run" as never, { message: "I was charged twice" } as never, { sessionId })).result()) as {
      status: string;
      error?: { message?: string };
    };
  };
}

describe("model keys on a multi-principal host", () => {
  it("a generator and an evaluator both resolve with the install's key, and never refuse", async () => {
    box.plant(box.root, { ".flow-state/.env": "OPENAI_API_KEY=sk-app\n" });
    // Keys a per-principal path would pick: the operator's user file and alice's own folder.
    box.plant(box.home, { ".flow-state/.env": "OPENAI_API_KEY=sk-user\n" });
    const aliceFolder = resolveScopes({ workingRoot: box.root, principal: { userId: "alice", orgId: "acme" }, principals: "multi" })[0]!.path;
    box.plant(aliceFolder, { ".env": "OPENAI_API_KEY=sk-alice\n" });
    await grantTrust(box.root, [kit]);
    const opened = await openAppFolder({ app: "triage-app", kit, workingRoot: box.root, principals: "multi", write: () => {} });
    const models = opened.models();

    // A generator's call, as the engine makes it.
    models("openai/gpt-6-luna", "writer");
    // An evaluator's model string, through the engine, for a signed-in principal.
    const alice = await runAs(models)("alice");
    expect(alice.error?.message).toBeUndefined();
    expect(alice.status).toBe("completed");

    expect(usedKeys).toEqual(["sk-app", "sk-app"]);
  });
});
