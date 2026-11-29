/**
 * The lab runs Claude Code on the machine's `claude` sign-in by default. The
 * lab's env file holds an `ANTHROPIC_API_KEY` for direct model calls, and
 * Claude Code takes a key over a sign-in, so with nothing set every run was
 * billed to the key. The lab's Claude Code harness is built with
 * `prefer-login` as its default; an explicit `FSD_CLAUDE_CODE_AUTH` still wins
 * (that rule is `@flow-state-dev/claude-code`'s, tested there). This fails if
 * the lab stops passing the default.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Harness } from "@flow-state-dev/core/harness";
import { scriptedModels } from "../../test-support/contract";

const built = vi.hoisted(() => ({ claudeCode: [] as unknown[] }));

/** A harness with no process behind it, so opening the host starts no real check. */
const inert = (id: string): Harness => ({ id, label: id, agent: () => ({}) as never, readiness: async () => ({ ready: true }), pass: [] });

vi.mock("@flow-state-dev/claude-code", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flow-state-dev/claude-code")>()),
  claudeCodeHarness: (options: unknown) => {
    built.claudeCode.push(options);
    return inert("claude-code");
  },
}));
vi.mock("@flow-state-dev/codex", async (importOriginal) => ({ ...(await importOriginal<typeof import("@flow-state-dev/codex")>()), codexHarness: () => inert("codex") }));
vi.mock("@flow-state-dev/cursor", async (importOriginal) => ({ ...(await importOriginal<typeof import("@flow-state-dev/cursor")>()), cursorHarness: () => inert("cursor") }));

const { openTeammates } = await import("../host.mts");

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("the lab's Claude Code sign-in", () => {
  it("prefers the machine's login over the server's API key when FSD_CLAUDE_CODE_AUTH is unset", async () => {
    const data = mkdtempSync(join(tmpdir(), "teammates-lab-auth-"));
    cleanups.push(() => rmSync(data, { recursive: true, force: true }));
    const repo = join(data, "repo");
    execFileSync("git", ["init", "-q", repo]);
    const flowState = await openTeammates({
      store: join(data, "teammates.sqlite"),
      model: "test/scripted",
      userId: "alice",
      workdir: repo,
      runsRoot: join(data, "runs"),
      modelResolver: scriptedModels({}) as never,
    });
    cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
    expect(built.claudeCode).toEqual([expect.objectContaining({ defaultAuth: "prefer-login" })]);
  });
});
