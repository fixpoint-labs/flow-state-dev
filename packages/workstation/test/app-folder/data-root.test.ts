/**
 * The start hook hands the runtime the folder's data root, so the runtime's own files (a durable
 * profile's blobs) land in `.flow-state/data/workstation/` with the store, never under the directory
 * `workstation` was launched from: in the Docker image that is `/`, outside the data volume.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

/** The options the start hook built its FlowState with. */
const built: { options?: { dataRoot?: string } } = {};
vi.mock("@flow-state-dev/engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@flow-state-dev/engine")>();
  return {
    ...actual,
    createFlowState: (options: Parameters<typeof actual.createFlowState>[0]) => {
      built.options = options as { dataRoot?: string };
      return actual.createFlowState(options);
    },
  };
});

const { openAppFolder } = await import("@flow-state-dev/app/host");
const { workstationApp } = await import("../../server/app.ts");
const { workstation } = await import("../../kit.mts");
const { scriptedModels } = await import("../../../../labs/test-support/contract");

const root = mkdtempSync(join(tmpdir(), "workstation-data-root-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("the start hook", () => {
  it("gives the runtime the folder's data root", async () => {
    execFileSync("git", ["init", "-q", root]);
    mkdirSync(join(root, ".flow-state"));
    writeFileSync(join(root, ".flow-state", "settings.json"), "{}\n");
    const opened = await openAppFolder({ app: "workstation", kit: workstation, workingRoot: root, principals: "single", write: () => {} });
    const state = await workstationApp(opened, { modelResolver: scriptedModels({}) as never });
    try {
      expect(opened.dataRoot).toBe(join(root, ".flow-state", "data", "workstation"));
      expect(built.options?.dataRoot).toBe(opened.dataRoot);
    } finally {
      await state.dispose().catch(() => {});
    }
  }, 60_000);
});
