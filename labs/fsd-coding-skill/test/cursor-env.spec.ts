/** The Cursor harness runs in a process of its own, without the host's keys for direct model calls. */
import { afterEach, expect, it, vi } from "vitest";
import * as cursor from "@flow-state-dev/cursor";
import { createFsdCodingFlow } from "../src/flow";

vi.mock("@flow-state-dev/cursor", async (original) => {
  const real = await original<typeof cursor>();
  return { ...real, cursorAgent: vi.fn(real.cursorAgent) };
});

afterEach(() => vi.unstubAllEnvs());

it("hands Cursor its own key and no direct key", () => {
  vi.stubEnv("CURSOR_API_KEY", "cursor-key");
  vi.stubEnv("ANTHROPIC_API_KEY", "direct-key");
  createFsdCodingFlow({ cwd: process.cwd() });
  const { env } = vi.mocked(cursor.cursorAgent).mock.calls.at(-1)![0]!;
  expect(env).toMatchObject({ CURSOR_API_KEY: "cursor-key" });
  expect(env).not.toHaveProperty("ANTHROPIC_API_KEY");
});
