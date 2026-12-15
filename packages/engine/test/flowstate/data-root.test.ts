// FIX-3177 D1, amended.
/**
 * The app's data root reaches every block as `ctx.dataRoot`: the one the host
 * named, or the working directory's `app` folder for an embedder that named
 * none. A block that keeps files (the bash tools' scratch folders) puts them
 * there, beside the app's store, so one app's data is one folder.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineFlow, handler } from "@flow-state-dev/core";
import { flowStateDataPath } from "@flow-state-dev/core/flow-state-dir";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { z } from "zod";
import { createFlowState, createInProcessFetch, inMemoryStores } from "../../src";
import type { FlowState } from "../../src/flowstate/types";

const flow = defineFlow({
  kind: "data-root-probe",
  actions: {
    where: handler({
      name: "where",
      inputSchema: z.object({}),
      outputSchema: z.object({ dataRoot: z.string().nullable() }),
      execute: (_input, ctx) => ({ dataRoot: ctx.dataRoot ?? null }),
    }),
  },
})();

/** Run `where` through the engine's own router and read its output back. */
async function where(state: FlowState): Promise<unknown> {
  const sent = await createInProcessFetch(state)("http://x.invalid/api/flows/data-root-probe/actions/where", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId: oneOffSessionId(), userId: "u1", input: {} }),
  });
  expect(sent.status).toBeLessThan(300);
  const body = (await sent.json()) as { request?: { id: string }; requestId?: string };
  const requestId = (body.request?.id ?? body.requestId)!;
  const { stores } = await state.getRuntime();
  for (let i = 0; i < 100; i += 1) {
    const record = await stores.request.get(requestId);
    if (record?.status === "completed") return (record.result as { output?: unknown } | undefined)?.output;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`request ${requestId} never completed`);
}

afterEach(() => vi.restoreAllMocks());

describe("ctx.dataRoot", () => {
  it("is the data root the host names", async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), "fsd-data-root-"));
    const state = createFlowState({ flows: [flow], stores: inMemoryStores(), dataRoot });
    expect(await where(state)).toEqual({ dataRoot });
    await state.dispose();
  });

  it("is the working directory's app folder when the host names none", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "fsd-data-root-cwd-"));
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    const state = createFlowState({ flows: [flow], stores: inMemoryStores() });
    expect(await where(state)).toEqual({ dataRoot: flowStateDataPath(cwd, "app") });
    await state.dispose();
  });
});
