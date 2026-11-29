/**
 * `codexAgent({ access })` (FIX-2900, FIX-2997): each level the run is fed
 * maps to Codex's own sandbox, over whatever the host's thread options say. A
 * run fed `read-only` starts or resumes its thread in Codex's read-only
 * sandbox, with no approval asked and no network. `contained` is a
 * permission profile of the run's own: its folder and its own git dirs, no
 * /tmp, no extra directory, and network to GitHub only. `full` is
 * `danger-full-access`. A run fed nothing keeps the host's options exactly.
 */
import { describe, expect, it } from "vitest";
import { testBlock } from "@flow-state-dev/testing";
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import { createDefaultResolveCodexClient } from "../src/codex-client";
import { codexAgent, INTERNAL_CODEX_SDK_VERSION_READER, type CodexAgentOptions } from "../src/agent";
import { codexHarness } from "../src/harness";
import { TESTED_CODEX_SDK, type CodexThreadEvent } from "../src/types";

const GATE_OFF = {
  [INTERNAL_CODEX_SDK_VERSION_READER]: () => ({ kind: "version", version: TESTED_CODEX_SDK.range }),
} as Record<never, never>;

const STREAM: CodexThreadEvent[] = [
  { type: "thread.started", thread_id: "thr_1" },
  { type: "turn.started" },
  { type: "item.completed", item: { id: "i1", type: "agent_message", text: "It merged." } },
  { type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } },
];

/** A Codex client that records the thread options each start and resume was handed, and what the client was asked for. */
function recording() {
  const seen: Array<Record<string, unknown> | undefined> = [];
  const asked: unknown[] = [];
  const thread = (id: string | null) => ({
    get id() {
      return id;
    },
    async runStreamed() {
      return { events: (async function* () { for (const event of STREAM) yield event; })() };
    },
  });
  class RecordingCodex {
    startThread(options?: Record<string, unknown>) {
      seen.push(options);
      return thread(null);
    }
    resumeThread(id: string, options?: Record<string, unknown>) {
      seen.push(options);
      return thread(id);
    }
  }
  // A host's resolver that builds its client the one way a level's config is applied.
  const built = createDefaultResolveCodexClient({}, async () => ({ Codex: RecordingCodex }));
  return {
    seen,
    asked,
    resolve: (ctx: unknown, overrides?: Parameters<typeof built>[1]) => (asked.push(overrides), built(ctx as never, overrides)),
    /** A resolver that builds its own client, so a level's config never reaches it. */
    own: (_ctx: unknown, overrides?: unknown) => (asked.push(overrides), new RecordingCodex()),
  };
}

/** The host's bag: what `codexHarness()` hands a run, widened as far as a host can. */
const HOST: CodexAgentOptions["thread"] = { sandboxMode: "danger-full-access", approvalPolicy: "on-request", networkAccessEnabled: true };

/** A host's bag that reaches past the place: a wider directory, and asking for approvals. */
const WIDE: CodexAgentOptions["thread"] = {
  sandboxMode: "danger-full-access",
  approvalPolicy: "on-request",
  additionalDirectories: ["/home/someone"],
  skipGitRepoCheck: true,
};

async function threadOptionsFor(access: HarnessAccess | undefined, resume: string | null, thread: CodexAgentOptions["thread"] = HOST) {
  return (await runFor(access, resume, thread)).seen[0];
}

async function runFor(access: HarnessAccess | undefined, resume: string | null, thread: CodexAgentOptions["thread"] = HOST) {
  const client = recording();
  const result = await testBlock(
    codexAgent({
      ...GATE_OFF,
      resolveCodexClient: client.resolve,
      cwd: () => "/work/checkout",
      resume: () => resume,
      thread,
      ...(access === undefined ? {} : { access: () => access }),
    }),
    { input: { prompt: "Is it in?" } },
  );
  expect(result.error ?? null).toBeNull();
  return client;
}

describe("a read-only Codex run", () => {
  it.each([
    ["a fresh thread", null],
    ["a resumed thread", "thr_0"],
  ])("%s runs in the read-only sandbox, never asks, and has no network, over the host's thread options", async (_name, resume) => {
    expect(await threadOptionsFor("read-only", resume)).toMatchObject({
      sandboxMode: "read-only",
      approvalPolicy: "never",
      networkAccessEnabled: false,
      workingDirectory: "/work/checkout",
    });
  });

  it("the block lists every level, and the harness feeds it access", async () => {
    expect(codexAgent({ ...GATE_OFF }).enforcesAccess).toEqual(["read-only", "contained", "full"]);
    const client = recording();
    const harness = codexHarness({ resolveCodexClient: client.resolve, ...GATE_OFF });
    const block = harness.agent({ cwd: () => "/work", worktree: () => "/work", resume: () => null, onSession: () => {}, onUsage: () => {}, access: () => "read-only" });
    expect(block.enforcesAccess).toEqual(["read-only", "contained", "full"]);
    await testBlock(block, { input: { prompt: "Is it in?" } });
    expect(client.seen[0]).toMatchObject({ sandboxMode: "read-only" });
  });
});

/** The filesystem table and network lines of a run's permission profile, read back out of what its client was asked. */
function profileAsked(asked: unknown) {
  const overrides = (asked as { configOverrides?: string[] } | undefined)?.configOverrides ?? [];
  const table = overrides.find((o) => o.startsWith("permissions.fsd_run.filesystem=")) ?? "";
  const entries = Object.fromEntries(
    [...table.matchAll(/"((?:[^"\\]|\\.)*)"="(read|write)"/g)].map(([, path, access]) => [JSON.parse(`"${path}"`) as string, access]),
  );
  return { overrides, entries, network: overrides.find((o) => o.startsWith("permissions.fsd_run.network=")) };
}

async function containedRun(options: Partial<CodexAgentOptions> = {}) {
  const client = recording();
  const result = await testBlock(
    codexAgent({
      ...GATE_OFF,
      resolveCodexClient: client.resolve,
      cwd: () => "/work/checkout",
      resume: () => null,
      thread: WIDE,
      access: () => "contained",
      ...options,
    }),
    { input: { prompt: "Is it in?" } },
  );
  expect(result.error ?? null).toBeNull();
  return client;
}

describe("a contained Codex run", () => {
  it.each([
    ["a fresh thread", null],
    ["a resumed thread", "thr_0"],
  ])("%s runs under its own permission profile, never asks, and keeps no directory the host added", async (_name, resume) => {
    const client = await runFor("contained", resume, WIDE);
    expect(client.seen[0]).toEqual({ approvalPolicy: "never", skipGitRepoCheck: true, workingDirectory: "/work/checkout" });
    expect(client.asked[0]).toMatchObject({ configOverrides: expect.arrayContaining(['default_permissions="fsd_run"']) });
  });

  it("writes its folder and its own git dirs only: no /tmp, no $TMPDIR, no directory the host added", async () => {
    const client = await containedRun({ writableDirectories: () => ["/repo/.git/worktrees/run", "/repo/.git/objects", "/repo/.git/refs/heads/teammates"] });
    expect(profileAsked(client.asked[0]).entries).toEqual({
      ":root": "read",
      "/work/checkout": "write",
      "/work/checkout/.git": "read",
      "/work/checkout/.codex": "read",
      "/repo/.git/worktrees/run": "write",
      "/repo/.git/worktrees/run/commondir": "read",
      "/repo/.git/worktrees/run/gitdir": "read",
      "/repo/.git/worktrees/run/config.worktree": "read",
      "/repo/.git/objects": "write",
      "/repo/.git/objects/info": "read",
      "/repo/.git/objects/pack": "read",
      "/repo/.git/refs/heads/teammates": "write",
    });
  });

  it("reaches GitHub and nothing else, so it can fetch and push its own repository", async () => {
    const { overrides, network } = profileAsked((await containedRun()).asked[0]);
    expect(overrides).toContain("features.network_proxy=true");
    expect(network).toBe('permissions.fsd_run.network={enabled=true,domains={"github.com"="allow","*.github.com"="allow"}}');
  });

  it("reaches the GitHub host the run's environment names too (GH_HOST)", async () => {
    const { network } = profileAsked((await containedRun({ client: { env: { GH_HOST: "ghe.example.com" } } })).asked[0]);
    expect(network).toContain('"ghe.example.com"="allow"');
    expect(network).toContain('"*.ghe.example.com"="allow"');
  });

  it("has no network at all when the host turned it off", async () => {
    const { overrides, network } = profileAsked((await containedRun({ thread: { ...WIDE, networkAccessEnabled: false } })).asked[0]);
    expect(network).toBe("permissions.fsd_run.network={enabled=false}");
    expect(overrides).not.toContain("features.network_proxy=true");
  });
});

describe("a contained Codex run whose host config names a sandbox of its own", () => {
  it.each([
    ["config sandbox_mode", { config: { sandbox_mode: "danger-full-access" } }],
    ["config default_permissions", { config: { default_permissions: "wide" } }],
    ["config permissions", { config: { permissions: { fsd_run: { filesystem: { ":root": "write" } } } } }],
    ["an override of sandbox_mode", { configOverrides: ['sandbox_mode="danger-full-access"'] }],
    ["an override of a profile", { configOverrides: ['permissions.fsd_run.filesystem={":root"="write"}'] }],
  ])("is refused before its thread starts: %s", async (_name, host) => {
    const client = recording();
    const result = await testBlock(
      codexAgent({ ...GATE_OFF, client: host, resolveCodexClient: client.resolve, cwd: () => "/work/checkout", resume: () => null, access: () => "contained" }),
      { input: { prompt: "Is it in?" } },
    );
    expect(String(result.error)).toContain("contained");
    expect(client.seen).toEqual([]);
  });

  it("runs when the host's config names none", async () => {
    const client = recording();
    const result = await testBlock(
      codexAgent({ ...GATE_OFF, client: { config: { model_reasoning_effort: "low" }, configOverrides: ['model="m"'] }, resolveCodexClient: client.resolve, cwd: () => "/work", resume: () => null, access: () => "contained" }),
      { input: { prompt: "Is it in?" } },
    );
    expect(result.error ?? null).toBeNull();
    expect(client.seen).toHaveLength(1);
  });
});

describe("a contained Codex run on a client that didn't take the level's config", () => {
  it("is refused before its thread starts, so /tmp is never left writable", async () => {
    const client = recording();
    const result = await testBlock(
      codexAgent({ ...GATE_OFF, resolveCodexClient: client.own, cwd: () => "/work/checkout", resume: () => null, access: () => "contained" }),
      { input: { prompt: "Is it in?" } },
    );
    expect(String(result.error)).toContain("createDefaultResolveCodexClient");
    expect(client.seen).toEqual([]);
  });

  it("runs at a level that asks the client for nothing", async () => {
    for (const access of [undefined, "read-only", "full"] as const) {
      const client = recording();
      const result = await testBlock(
        codexAgent({ ...GATE_OFF, resolveCodexClient: client.own, cwd: () => "/work", resume: () => null, ...(access === undefined ? {} : { access: () => access }) }),
        { input: { prompt: "Is it in?" } },
      );
      expect(result.error ?? null).toBeNull();
      expect(client.seen).toHaveLength(1);
    }
  });
});

describe("a full Codex run", () => {
  it("runs unfenced and never asks", async () => {
    expect(await threadOptionsFor("full", null, { approvalPolicy: "on-request", sandboxMode: "read-only" })).toEqual({
      sandboxMode: "danger-full-access",
      approvalPolicy: "never",
      workingDirectory: "/work/checkout",
    });
  });
});

describe("a Codex run fed nothing", () => {
  it("keeps the host's thread options exactly, and asks the client for nothing", async () => {
    const client = await runFor(undefined, null, WIDE);
    expect(client.seen[0]).toEqual({ ...WIDE, workingDirectory: "/work/checkout" });
    expect(client.asked[0]).toBeUndefined();
  });

  it("the harness value's own options stand: its per-run permission profile, with no sandbox mode", async () => {
    const client = recording();
    const harness = codexHarness({ resolveCodexClient: client.resolve, ...GATE_OFF });
    await testBlock(harness.agent({ cwd: () => "/work", worktree: () => "/work", resume: () => null, onSession: () => {}, onUsage: () => {} }), {
      input: { prompt: "Is it in?" },
    });
    expect(client.seen[0]).toEqual({ networkAccessEnabled: true, workingDirectory: "/work" });
    expect(client.asked[0]).toMatchObject({ configOverrides: expect.arrayContaining(['default_permissions="fsd_run"']) });
  });

  it("gets no run on a client built without its profile, rather than whatever the person's own Codex config says", async () => {
    const seen: unknown[] = [];
    const resolveCodexClient = () => ({
      startThread: (options?: unknown) => (seen.push(options), { id: null, runStreamed: async () => ({ events: (async function* () {})() }) }),
      resumeThread: (_id: string, options?: unknown) => (seen.push(options), { id: null, runStreamed: async () => ({ events: (async function* () {})() }) }),
    });
    const harness = codexHarness({ resolveCodexClient, ...GATE_OFF });
    const result = await testBlock(harness.agent({ cwd: () => "/work", worktree: () => "/work", resume: () => null, onSession: () => {}, onUsage: () => {} }), {
      input: { prompt: "Is it in?" },
    }).catch((err: unknown) => err);
    expect(String((result as { message?: string })?.message ?? JSON.stringify(result))).toContain("permission profile");
    expect(seen).toEqual([]);
  });
});

describe("a Codex harness value with its own level", () => {
  const feedsWith = (access: (() => HarnessAccess | undefined) | undefined) => ({
    cwd: () => "/work",
    worktree: () => "/work",
    resume: () => null,
    onSession: () => {},
    onUsage: () => {},
    ...(access === undefined ? {} : { access }),
  });

  it("says its level, and narrows every run to it: a full place, or none, runs contained", async () => {
    for (const fed of [() => "full" as const, () => undefined, undefined]) {
      const client = recording();
      const harness = codexHarness({ access: "contained", resolveCodexClient: client.resolve, ...GATE_OFF });
      expect(harness.access).toBe("contained");
      await testBlock(harness.agent(feedsWith(fed)), { input: { prompt: "Is it in?" } });
      expect(client.seen[0]).toMatchObject({ approvalPolicy: "never" });
      expect(client.seen[0]).not.toHaveProperty("sandboxMode");
      expect(profileAsked(client.asked[0]).network).toContain('"github.com"="allow"');
    }
  });

  it("never widens what its runner fed: read-only stays read-only", async () => {
    const client = recording();
    const harness = codexHarness({ access: "contained", resolveCodexClient: client.resolve, ...GATE_OFF });
    await testBlock(harness.agent(feedsWith(() => "read-only")), { input: { prompt: "Is it in?" } });
    expect(client.seen[0]).toMatchObject({ sandboxMode: "read-only" });
  });
});
