/**
 * Codex in Shift Manager's slot is the Codex package's harness value at
 * `contained` (FIX-2997): it writes only its checkout, whatever its place
 * sets, and the manager commits each turn for it. Codex's own default sandbox
 * is read-only, and a coder that can't edit never makes the commit the phase
 * waits for; `contained` writes. The package maps the level; this checks the
 * slot asks for it, says so on its value, and hands the manager's feeds on.
 */
import { describe, expect, it, vi } from "vitest";

const built: unknown[] = [];
const fed: unknown[] = [];
vi.mock("@flow-state-dev/codex", async (real) => {
  const actual = await real<typeof import("@flow-state-dev/codex")>();
  return {
    ...actual,
    codexHarness: (options: Parameters<typeof actual.codexHarness>[0]) => {
      built.push(options);
      const value = actual.codexHarness(options);
      return { ...value, agent: (feeds: unknown) => (fed.push(feeds), {}) };
    },
  };
});

const { codexHarness, selectHarness } = await import("../teams/devteam/harness.mts");

describe("the Codex coder", () => {
  it("is the package's value at contained, outside git too", () => {
    expect(built).toEqual([{ access: "contained", thread: { skipGitRepoCheck: true } }]);
  });

  it("hands the manager's feeds on as they came", () => {
    const feeds = { cwd: "/tmp/work", access: () => "full" };
    codexHarness(feeds as never);
    expect(fed.at(-1)).toBe(feeds);
  });

  it("names contained on its value, so the manager commits for it", () => {
    expect(selectHarness("codex").value.access).toBe("contained");
  });
});
