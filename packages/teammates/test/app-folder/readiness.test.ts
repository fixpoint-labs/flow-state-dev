/**
 * `doctor`'s git row asks the app kit's repository check, which runs the host git (an allowlisted
 * environment: no `LD_PRELOAD` or `GIT_DIR` a trusted folder's `.env` put in `process.env` reaches
 * it) and owns the message every app gives when git is missing.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@flow-state-dev/app/host", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@flow-state-dev/app/host")>();
  return { ...actual, repositoryTop: vi.fn(actual.repositoryTop) };
});

const { repositoryTop } = await import("@flow-state-dev/app/host");
const { teammatesReadiness } = await import("../../server/readiness.ts");

describe("doctor's git row", () => {
  it("asks the app kit's repository check, which runs the host git", async () => {
    vi.mocked(repositoryTop).mockClear();
    const checks = await teammatesReadiness().read();
    expect(checks.find((check) => check.label === "git")?.ready).toBe(true);
    expect(vi.mocked(repositoryTop)).toHaveBeenCalled();
  }, 60_000);

  it("says git isn't installed, and how to install it, with no git on the machine", async () => {
    const path = process.env.PATH;
    process.env.PATH = "";
    try {
      const git = (await teammatesReadiness().read()).find((check) => check.label === "git");
      expect(git?.ready).toBe(false);
      expect(git?.reason).toMatch(/git is not installed.*xcode-select --install/);
    } finally {
      process.env.PATH = path;
    }
  }, 60_000);
});
