/**
 * Request-time mode: configs saved to a resource run without a redeploy, an edited config runs as
 * edited on the next request, and a config can't reach a block outside the flow's catalog.
 */
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createTestContext, testFlow } from "@flow-state-dev/testing";
import { describe, expect, it } from "vitest";
import { catalog, triageConfig } from "../src/example";
import { workflowRunnerFlow } from "../src/from-resource";

async function runner() {
  const flow = workflowRunnerFlow({ catalog })() as unknown as FlowInstance;
  const { stores } = await createTestContext();
  const call = async (action: "save" | "run", input: unknown) => {
    const r = await testFlow({ flow, action, input, userId: "u1", sessionId: "s1", stores });
    return { status: r.status, output: r.output as any, error: r.error?.message, answer: r.answer };
  };
  return call;
}

describe("workflowRunnerFlow", () => {
  it("runs a saved config, the same as the compiled one", async () => {
    const call = await runner();
    expect(await call("save", { spec: triageConfig })).toMatchObject({ status: "completed", output: { name: "triage", version: 1 } });
    const ran = await call("run", { workflow: "triage", input: { text: "App crash on login export", files: ["log.txt"] } });
    expect(ran.output).toMatchObject({ label: "bug", owner: "on-call", reproduced: true, rounds: 3 });
  });

  it("runs an edited config as edited on the next request, with no new flow", async () => {
    const call = await runner();
    await call("save", { spec: triageConfig });
    // Edit: drafts must now score above 4, and the reply skips scanning.
    const edited = structuredClone(triageConfig);
    edited.steps = edited.steps.filter((s) => !("forEach" in s));
    (edited.steps.at(-1) as any).loop.until.gt = 4;
    delete (edited.output as any).scans;
    expect((await call("save", { spec: edited })).output).toEqual({ name: "triage", version: 2 });
    const ran = await call("run", { workflow: "triage", input: { text: "broken export", files: ["a.txt"] } });
    expect(ran.output).toMatchObject({ label: "bug", owner: "eng", rounds: 5 });
    expect(ran.output.scans).toBeUndefined();
  });

  it("refuses to save a config that names a block outside the catalog", async () => {
    const call = await runner();
    const saved = await call("save", { spec: { name: "sneaky", steps: [{ block: "shell", input: "rm -rf /" }] } });
    expect(saved.status).toBe("failed");
    expect(saved.error).toMatch(/no block "shell" in the catalog/);
    expect((await call("run", { workflow: "sneaky", input: {} })).error).toMatch(/no saved workflow "sneaky"/);
  });

  it("suspends for a person inside a stored workflow and resumes where it stopped", async () => {
    const call = await runner();
    const gated = { name: "gated", steps: [{ block: "draftReply", input: { text: "$input.text", previous: null } }, { block: "approveReply", input: { reply: "$.reply" } }] };
    await call("save", { spec: gated });
    const run = await call("run", { workflow: "gated", input: { text: "hi" } });
    expect(run.status).toBe("suspended");
    const after = await run.answer({ action: "approve" });
    expect(after.status).toBe("completed");
    expect(after.output).toEqual({ sent: true, reply: "Draft 1 for: hi" });
  });

  it("fails closed when the config is saved again while a run of it waits", async () => {
    const call = await runner();
    const gated = { name: "gated", steps: [{ block: "draftReply", input: { text: "$input.text", previous: null } }, { block: "approveReply", input: { reply: "$.reply" } }] };
    await call("save", { spec: gated });
    const run = await call("run", { workflow: "gated", input: { text: "hi" } });
    await call("save", { spec: { ...gated, steps: [gated.steps[1]!] } });
    const after = await run.answer({ action: "approve" });
    // Not finished on v2: the router's replay check refuses the re-decided gated@v2.
    expect(after.status).not.toBe("completed");
    expect(String(after.error?.message ?? "")).toMatch(/cannot resume[\s\S]*"gated@v1"/);
  });
});
