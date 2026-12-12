/**
 * `doctor`'s git row asks the workspace's host git, whose environment is an allowlist: an
 * `LD_PRELOAD` or `GIT_DIR` a trusted folder's `.env` put in `process.env` never reaches it.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@flow-state-dev/workspace/internal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@flow-state-dev/workspace/internal")>();
  return { ...actual, hostGit: vi.fn(actual.hostGit) };
});

const { hostGit } = await import("@flow-state-dev/workspace/internal");
const { teammatesReadiness } = await import("../../server/readiness.ts");

describe("doctor's git row", () => {
  it("runs git through the host git, so the process's LD_* and GIT_* stay out of it", async () => {
    vi.mocked(hostGit).mockClear();
    const rows = await teammatesReadiness().read();
    expect(rows.find((row) => row.label === "git")?.ready).toBe(true);
    expect(vi.mocked(hostGit).mock.calls.map(([args]) => args)).toContainEqual(["--version"]);
  }, 60_000);
});
