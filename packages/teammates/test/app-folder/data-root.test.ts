/**
 * What the start hook builds the runtime with.
 *
 * It hands the runtime the folder's data root, so the runtime's own files (a durable
 * profile's blobs) land in `.flow-state/data/teammates/` with the store, never under the directory
 * `teammates` was launched from: in the Docker image that is `/`, outside the data volume.
 *
 * It hands it the settings' model too, for a block that names no model of its own: a plugin can't know
 * which provider an install has a key for.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

/** The options the start hook built its FlowState with. */
const built: { options?: { dataRoot?: string; modelResolver?: { resolveId(model: string): string } } } = {};
vi.mock("@flow-state-dev/engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@flow-state-dev/engine")>();
  return {
    ...actual,
    createFlowState: (options: Parameters<typeof actual.createFlowState>[0]) => {
      built.options = options as typeof built.options;
      return actual.createFlowState(options);
    },
  };
});

const { openAppFolder } = await import("@flow-state-dev/app/host");
const { teammatesApp } = await import("../../server/app.ts");
const { teammates } = await import("../../kit.mts");
const { scriptedModels } = await import("../../../../labs/test-support/contract");

const root = mkdtempSync(join(tmpdir(), "teammates-data-root-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("the start hook", () => {
  it("gives the runtime the folder's data root", async () => {
    execFileSync("git", ["init", "-q", root]);
    mkdirSync(join(root, ".flow-state"));
    writeFileSync(join(root, ".flow-state", "settings.json"), "{}\n");
    const opened = await openAppFolder({ app: "teammates", kit: teammates, workingRoot: root, principals: "single", write: () => {} });
    const state = await teammatesApp(opened, { modelResolver: scriptedModels({}) as never });
    try {
      expect(opened.dataRoot).toBe(join(root, ".flow-state", "data", "teammates"));
      expect(built.options?.dataRoot).toBe(opened.dataRoot);
    } finally {
      await state.dispose().catch(() => {});
    }
  }, 60_000);

  it("runs a block that names an intent nobody declared on the settings' model", async () => {
    writeFileSync(join(root, ".flow-state", "settings.json"), JSON.stringify({ teammates: { model: "anthropic/claude-of-this-install" } }));
    const opened = await openAppFolder({ app: "teammates", kit: teammates, workingRoot: root, principals: "single", write: () => {} });
    const state = await teammatesApp(opened);
    try {
      expect(built.options?.modelResolver?.resolveId("intent/pull-request-review")).toBe("anthropic/claude-of-this-install");
    } finally {
      await state.dispose().catch(() => {});
    }
  }, 60_000);
});
