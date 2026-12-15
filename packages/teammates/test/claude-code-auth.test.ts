/**
 * How the lab signs Claude Code in, and who sees the account it is signed in as.
 *
 * - The lab's env file holds an `ANTHROPIC_API_KEY` for direct model calls,
 *   and Claude Code takes a key over a sign-in, so with nothing set every run
 *   was billed to the key. The lab's Claude Code harness is built with
 *   `prefer-login` as its default; an explicit `FSD_CLAUDE_CODE_AUTH` still
 *   wins (that rule is `@flow-state-dev/claude-code`'s, tested there).
 * - The harnesses list shows the account (an email) only to the machine's one
 *   user. A host built with `user`, which serves several users, gives every
 *   caller the credential kind but no account.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@flow-state-dev/client";
import type { Harness } from "@flow-state-dev/core/harness";
import type { PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { harnessReadinessViewRef } from "@flow-state-dev/harness-manager/browser";
import { scriptedModels } from "../../../labs/test-support/contract";

const built = vi.hoisted(() => ({ claudeCode: [] as unknown[] }));

/** A scripted harness with no process behind it, so opening the host starts no real run or check. */
const inert = vi.hoisted(() => async (id: string, readiness?: Harness["readiness"]): Promise<Harness> => {
  const { scriptedHarness } = await import("@flow-state-dev/harness-manager");
  return { id, label: id, agent: scriptedHarness({ stepEveryMs: 50 }).slot, readiness: readiness ?? (async () => ({ ready: true })), pass: [] };
});

vi.mock("@flow-state-dev/claude-code", async (importOriginal) => {
  const claudeCode = await inert("claude-code", async () => ({ ready: true, credential: "login", account: "owner@example.com" }));
  return {
    ...(await importOriginal<typeof import("@flow-state-dev/claude-code")>()),
    claudeCodeHarness: (options: unknown) => {
      built.claudeCode.push(options);
      return claudeCode;
    },
  };
});
vi.mock("@flow-state-dev/codex", async (importOriginal) => {
  const codex = await inert("codex");
  return { ...(await importOriginal<typeof import("@flow-state-dev/codex")>()), codexHarness: () => codex };
});
vi.mock("@flow-state-dev/cursor", async (importOriginal) => {
  const cursor = await inert("cursor");
  return { ...(await importOriginal<typeof import("@flow-state-dev/cursor")>()), cursorHarness: () => cursor };
});

const { openTeammates } = await import("../host.mts");

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  built.claudeCode.length = 0;
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** The lab's host on the real harness list (mocked above), `user` as given. */
async function openHost(user?: (context: PrincipalResolutionContext) => string | undefined) {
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
    ...(user === undefined ? {} : { user }),
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
  const inProcess = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  /** Claude Code's entry in the harnesses list, as `userId` reads it. */
  return async (userId: string) => {
    const client = createClient({
      userId,
      baseUrl: "",
      fetcher: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-user", userId);
        return inProcess(input, { ...init, headers });
      },
    });
    const entries = (await client.view(harnessReadinessViewRef("harnesses"), {})).value;
    return entries.find((entry) => entry.harness === "claude-code");
  };
}

describe("the lab's Claude Code sign-in", () => {
  it("prefers the machine's login over the server's API key when FSD_CLAUDE_CODE_AUTH is unset", async () => {
    await openHost();
    expect(built.claudeCode).toEqual([expect.objectContaining({ defaultAuth: "prefer-login" })]);
  });
});

describe("who sees the account in the harnesses list", () => {
  it("shows the account to the lab's one user", async () => {
    const claudeCodeFor = await openHost();
    expect(await claudeCodeFor("alice")).toMatchObject({ credential: "login", account: "owner@example.com" });
  });

  it("shows no caller the account on a host that serves several users, but still the credential kind", async () => {
    const claudeCodeFor = await openHost((context) => context.request?.headers.get("x-user") ?? undefined);
    for (const user of ["alice", "bob"]) {
      expect(await claudeCodeFor(user)).toMatchObject({ credential: "login", account: null });
    }
  });
});
