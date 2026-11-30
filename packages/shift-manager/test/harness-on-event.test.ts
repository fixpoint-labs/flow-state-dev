// FIX-2794.
/**
 * The harness manager stops a run once its harness has sent nothing for the
 * silence window, and it hears the harness only through the `onEvent` feed.
 * A Lab wrapper that copies the feeds by name and drops that one gets every
 * busy Codex or Cursor run stopped at the window, however much it is doing.
 */
import { describe, expect, it, vi } from "vitest";

const seen: { codex: unknown[]; cursor: unknown[] } = { codex: [], cursor: [] };
// Codex's slot is the package's harness value (FIX-2997), so its feeds are read where it hands them on.
vi.mock("@flow-state-dev/codex", async (real) => {
  const actual = await real<typeof import("@flow-state-dev/codex")>();
  return {
    ...actual,
    codexHarness: (options: Parameters<typeof actual.codexHarness>[0]) => ({
      ...actual.codexHarness(options),
      agent: (feeds: unknown) => (seen.codex.push(feeds), {}),
    }),
  };
});
vi.mock("@flow-state-dev/cursor", async (real) => ({
  ...(await real<typeof import("@flow-state-dev/cursor")>()),
  cursorAgent: (options: unknown) => {
    seen.cursor.push(options);
    return {};
  },
}));

const { codexHarness, cursorHarness } = await import("../teams/devteam/harness.mts");

describe("the Lab's harness wrappers hand the run's events on", () => {
  const onEvent = () => undefined;

  it("Codex gets the manager's onEvent feed", () => {
    codexHarness({ cwd: "/tmp/work", onEvent } as never);
    expect(seen.codex.at(-1)).toMatchObject({ onEvent });
  });

  it("Cursor gets the manager's onEvent feed", () => {
    cursorHarness({ cwd: "/tmp/work", onEvent } as never);
    expect(seen.cursor.at(-1)).toMatchObject({ onEvent });
  });
});
