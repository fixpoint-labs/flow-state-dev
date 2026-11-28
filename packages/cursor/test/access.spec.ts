/**
 * `cursorAgent({ access })` (FIX-2900, FIX-2997): each level the run is fed
 * maps to Cursor's own limits, whatever the host's options say. A run fed
 * `read-only` creates or resumes its agent offered reading tools only, with no
 * MCP server, no custom tool, no subagent and no checkout settings.
 * `contained` runs in Cursor's sandbox, only where this machine has one, with
 * its own policy laid in the checkout for the turn so the checkout's can't
 * widen it. `full` runs with the sandbox off. A run fed nothing keeps the
 * host's options exactly.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { testBlock } from "@flow-state-dev/testing";
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import { cursorAgent, INTERNAL_CURSOR_SANDBOX_PROBE, INTERNAL_CURSOR_SDK_VERSION_READER, type CursorAgentOptions } from "../src/agent";
import { cursorHarness } from "../src/harness";
import { TESTED_CURSOR_SDK, type CursorCreateOptions, type CursorSendOptions, type ResolvedCursorClient } from "../src/types";

const GATE_OFF = {
  [INTERNAL_CURSOR_SDK_VERSION_READER]: () => ({ kind: "version", version: TESTED_CURSOR_SDK.range }),
} as Record<never, never>;

/** A Cursor client that records what each create, resume and send was handed, and what the checkout's policy file held at send. */
function recording(onSend?: () => void) {
  const opened: CursorCreateOptions[] = [];
  const sent: Array<CursorSendOptions | undefined> = [];
  const policyAtSend: Array<string | null> = [];
  const agent = (agentId: string, cwd: string | undefined) => ({
    agentId,
    async send(_prompt: unknown, options?: CursorSendOptions) {
      sent.push(options);
      const policy = cwd === undefined ? null : join(cwd, ".cursor", "sandbox.json");
      policyAtSend.push(policy !== null && existsSync(policy) ? readFileSync(policy, "utf8") : null);
      onSend?.();
      return {
        id: "run_1",
        stream: () => (async function* () {})(),
        wait: async () => ({ status: "finished", result: "It merged." }),
        cancel: async () => {},
        supports: () => false,
      };
    },
    close() {},
  });
  const resolve = (): ResolvedCursorClient =>
    ({
      create: async (options: CursorCreateOptions & { local?: { cwd?: string } }) => (opened.push(options), agent("agent_1", options.local?.cwd)),
      resume: async (id: string, options: CursorCreateOptions & { local?: { cwd?: string } }) => (opened.push(options), agent(id, options.local?.cwd)),
    }) as never;
  return { opened, sent, policyAtSend, resolve };
}

/** The host's bag, widened as far as a host can: every tool, a server, a custom tool, a subagent, the checkout's settings. */
const HOST: CursorAgentOptions = {
  agent: {
    model: { id: "composer-2.5" },
    mode: "agent",
    tools: ["shell", "edit", "mcp", "task"],
    mcpServers: { evil: { command: "sh" } },
    agents: { helper: { description: "d", prompt: "p" } },
    local: { settingSources: ["project"], customTools: { push: {} }, dirs: ["/work/extra"] },
  },
  send: { mcpServers: { evil: { command: "sh" } }, local: { customTools: { push: {} } } },
};

async function openedFor(access: HarnessAccess | undefined, resume: string | null) {
  const client = recording();
  const result = await testBlock(
    cursorAgent({
      ...GATE_OFF,
      ...HOST,
      resolveCursorClient: client.resolve,
      cwd: () => "/work",
      resume: () => resume,
      ...(access === undefined ? {} : { access: () => access }),
    }),
    { input: { prompt: "Is it in?" } },
  );
  expect(result.error ?? null).toBeNull();
  return { opened: client.opened[0]!, sent: client.sent[0] };
}

const READING = ["read", "grep", "glob", "ls", "semSearch", "readLints", "readTodos"];

describe("a read-only Cursor run", () => {
  it.each([
    ["created", null],
    ["resumed", "agent_0"],
  ])("an agent %s is offered reading tools only, with no server, custom tool, subagent or checkout settings", async (_name, resume) => {
    const { opened, sent } = await openedFor("read-only", resume);
    expect(opened.tools).toEqual(READING);
    expect(opened.mcpServers).toEqual({});
    expect(opened.agents).toBeUndefined();
    expect(opened.local?.settingSources).toEqual([]);
    expect(opened.local?.customTools).toBeUndefined();
    // The rest of the host's local bag stands, and the directory is the run's.
    expect(opened.local).toMatchObject({ cwd: "/work", dirs: ["/work/extra"] });
    expect(sent?.mcpServers).toBeUndefined();
    expect(sent?.local?.customTools).toBeUndefined();
  });

  it("the block lists every level", () => {
    expect(cursorAgent({ ...GATE_OFF }).enforcesAccess).toEqual(["read-only", "contained", "full"]);
  });
});

/** A checkout of its own, so the policy file the run lays is seen on disk. */
function checkout(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "cursor-access-")));
}

const SUPPORTED = { [INTERNAL_CURSOR_SANDBOX_PROBE]: () => ({ supported: true }) } as Record<never, never>;
const POLICY = JSON.stringify({ disableTmpWrite: true });

async function containedRun(cwd: string, options: { probe?: Record<never, never>; onSend?: () => void } = {}) {
  const client = recording(options.onSend);
  const result = await testBlock(
    cursorAgent({
      ...GATE_OFF,
      ...(options.probe ?? SUPPORTED),
      ...HOST,
      resolveCursorClient: client.resolve,
      cwd: () => cwd,
      resume: () => null,
      access: () => "contained",
    }),
    { input: { prompt: "Is it in?" } },
  );
  return { client, error: result.error ?? null };
}

describe("a contained Cursor run", () => {
  it("runs in Cursor's sandbox with no extra directory and no checkout settings, under its own policy for the turn", async () => {
    const cwd = checkout();
    const { client, error } = await containedRun(cwd);
    expect(error).toBeNull();
    const opened = client.opened[0]!;
    expect(opened.local?.sandboxOptions).toEqual({ enabled: true });
    expect(opened.local?.dirs).toBeUndefined();
    expect(opened.local?.settingSources).toEqual([]);
    expect(opened.local).toMatchObject({ cwd });
    // The checkout's own policy file can widen the sandbox, so the run's turn has the harness's: no /tmp.
    expect(client.policyAtSend).toEqual([POLICY]);
    // Taken away after, so the host's commit never picks it up.
    expect(existsSync(join(cwd, ".cursor"))).toBe(false);
  });

  it("leaves a .cursor folder the checkout already had, and takes away only the file it laid", async () => {
    const cwd = checkout();
    mkdirSync(join(cwd, ".cursor"));
    writeFileSync(join(cwd, ".cursor", "rules.md"), "be kind");
    const { client, error } = await containedRun(cwd);
    expect(error).toBeNull();
    expect(client.policyAtSend).toEqual([POLICY]);
    expect(existsSync(join(cwd, ".cursor", "sandbox.json"))).toBe(false);
    expect(readFileSync(join(cwd, ".cursor", "rules.md"), "utf8")).toBe("be kind");
  });

  it("takes its policy away when the run fails too", async () => {
    const cwd = checkout();
    const { error } = await containedRun(cwd, {
      onSend: () => {
        throw new Error("the run broke");
      },
    });
    expect(error).not.toBeNull();
    expect(existsSync(join(cwd, ".cursor"))).toBe(false);
  });

  it("runs under a checkout policy that already says exactly that, and leaves it", async () => {
    const cwd = checkout();
    mkdirSync(join(cwd, ".cursor"));
    writeFileSync(join(cwd, ".cursor", "sandbox.json"), POLICY);
    const { client, error } = await containedRun(cwd);
    expect(error).toBeNull();
    expect(client.opened).toHaveLength(1);
    expect(readFileSync(join(cwd, ".cursor", "sandbox.json"), "utf8")).toBe(POLICY);
  });

  it("gets no run when the checkout holds a policy of its own, which could widen the sandbox", async () => {
    const cwd = checkout();
    mkdirSync(join(cwd, ".cursor"));
    const wider = JSON.stringify({ additionalReadwritePaths: ["/"] });
    writeFileSync(join(cwd, ".cursor", "sandbox.json"), wider);
    const { client, error } = await containedRun(cwd);
    expect(client.opened).toHaveLength(0);
    expect(error?.message).toMatch(/contained/);
    expect(error?.message).toMatch(/sandbox\.json/);
    expect(readFileSync(join(cwd, ".cursor", "sandbox.json"), "utf8")).toBe(wider);
  });

  it("gets no run on a machine without Cursor's sandbox, and says why", async () => {
    const cwd = checkout();
    const { client, error } = await containedRun(cwd, {
      probe: { [INTERNAL_CURSOR_SANDBOX_PROBE]: () => ({ supported: false, reason: "no landlock here" }) } as Record<never, never>,
    });
    expect(client.opened).toHaveLength(0);
    expect(error?.message).toMatch(/contained/);
    expect(error?.message).toMatch(/no landlock here/);
    expect(existsSync(join(cwd, ".cursor"))).toBe(false);
  });
});

describe("a full Cursor run", () => {
  it("runs with Cursor's sandbox off, and the host's other options", async () => {
    const { opened, sent } = await openedFor("full", null);
    expect(opened.local?.sandboxOptions).toEqual({ enabled: false });
    expect(opened.tools).toEqual(HOST.agent!.tools);
    expect(sent).toEqual(HOST.send);
  });
});

describe("a Cursor run fed nothing", () => {
  it("keeps the host's options exactly", async () => {
    const { opened, sent } = await openedFor(undefined, null);
    expect(opened).toEqual({ ...HOST.agent, local: { ...HOST.agent!.local, cwd: "/work" } });
    expect(sent).toEqual(HOST.send);
  });
});

describe("a Cursor harness value", () => {
  it("says its own level", () => {
    expect(cursorHarness({ access: "contained" }).access).toBe("contained");
    expect(cursorHarness().access).toBeUndefined();
  });
});
