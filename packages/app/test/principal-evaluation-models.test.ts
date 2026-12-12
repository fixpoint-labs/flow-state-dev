/**
 * On a host that serves more than one principal, an evaluator whose `model` is
 * a string resolves it with the calling principal's keys, the same way a
 * generator's model call does (ER-11). The principal is the run's verified
 * identity, set by the host's principal resolver, never anything the caller
 * sends in the action's input.
 */
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createClient } from "@flow-state-dev/client";
import { boolean, defineFlow, evaluator } from "@flow-state-dev/core";
import type { CreateModelResolverOptions } from "@flow-state-dev/core";
import type { EvaluationModel, ModelResolver } from "@flow-state-dev/core/types";
import { createFlowState, createInProcessFetch } from "@flow-state-dev/engine";
import { writeKey } from "../src/keys";
import { principalModelResolver } from "../src/host/cli/principal-models";
import { useSandbox } from "./helpers";

const box = useSandbox();
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/**
 * Stands in for core's `createModelResolver`: its evaluation model records, in
 * `evaluatedWith`, the `OPENAI_API_KEY` it was built over, so a run shows whose
 * key its call got.
 */
const keyEcho = (evaluatedWith: string[]) => (options: CreateModelResolverOptions): ModelResolver => {
  const key = options.keyEnv?.OPENAI_API_KEY ?? "none";
  const model: EvaluationModel = {
    specificationVersion: "v4",
    provider: "echo.evaluation",
    modelId: "echo",
    supportedQuestionTypes: ["boolean"],
    doEvaluate: (async () => {
      evaluatedWith.push(key);
      return { answers: { urgent: { type: "boolean", probability: 0.9 } }, usage: { inputTokens: 1, outputTokens: 1 }, warnings: [] };
    }) as EvaluationModel["doEvaluate"],
  };
  return Object.assign(() => ({}) as never, {
    resolveId: (id: string) => id,
    resolveEvaluationModel: () => model,
  });
};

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

/** A multi-principal host over `principalModelResolver`, the principal set from a trusted header. */
function multiHost(build: (options: CreateModelResolverOptions) => ModelResolver) {
  const state = createFlowState({
    flows: [flow],
    modelResolver: principalModelResolver({ workingRoot: box.root, trust: { trusted: false }, launchEnv: {}, build, options: {} }),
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

describe("an evaluator with a string model on a multi-principal host", () => {
  it("runs, and each principal's call uses that principal's own key", async () => {
    const trust = { trusted: false };
    await writeKey({ workingRoot: box.root, principal: { userId: "alice", orgId: "acme" }, trust }, "user", "OPENAI_API_KEY", "sk-alice");
    await writeKey({ workingRoot: box.root, principal: { userId: "bob", orgId: "acme" }, trust }, "user", "OPENAI_API_KEY", "sk-bob");
    // Each evaluation call, named by the key of the resolver that built its model.
    const evaluatedWith: string[] = [];
    const runAs = multiHost(keyEcho(evaluatedWith));

    const alice = await runAs("alice");
    expect(alice.error?.message).toBeUndefined();
    expect(alice.status).toBe("completed");
    const bob = await runAs("bob");
    expect(bob.status).toBe("completed");

    // The control: a swapped key, or one key shared by both, fails here.
    expect(evaluatedWith).toEqual(["sk-alice", "sk-bob"]);
  });
});
