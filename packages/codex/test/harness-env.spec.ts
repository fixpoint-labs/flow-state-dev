/**
 * What a Codex run started through `codexHarness()` is handed: its
 * environment, and the sandbox it runs in.
 *
 * A run's model has a shell, so whatever environment its process starts with
 * is readable by any command it runs. Leaving `env` unset hands the child the
 * server's whole `process.env`; the harness value hands it exactly Codex's
 * pass list, and never a server variable outside it. The Codex block is
 * replaced by a recorder, so the options the value hands it are what's read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ options: [] as Array<Record<string, any>> }));
vi.mock("../src/agent", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  codexAgent: (options: Record<string, unknown>) => (seen.options.push(options), {}),
}));

const { codexHarness } = await import("../src/harness");
const { CODEX_PASS } = await import("../src/env-pass");
const { harnessEnv, gitHubAccountEnv } = await import("@flow-state-dev/core/harness");

const SECRET = "LAB_SERVER_ONLY_SECRET";
const feeds = { cwd: () => "/tmp/run", resume: () => undefined, onSession: () => {}, onUsage: () => {}, onActivity: () => {}, onEvent: () => {} };
const ctx = {} as never;

/** git config that keeps fetched objects loose and never repacks, as `GIT_CONFIG_*` pairs from `at`. */
const looseObjects = (at = 0) => ({
  GIT_CONFIG_COUNT: String(at + 3),
  [`GIT_CONFIG_KEY_${at}`]: "transfer.unpackLimit",
  [`GIT_CONFIG_VALUE_${at}`]: "2147483647",
  [`GIT_CONFIG_KEY_${at + 1}`]: "fetch.unpackLimit",
  [`GIT_CONFIG_VALUE_${at + 1}`]: "2147483647",
  [`GIT_CONFIG_KEY_${at + 2}`]: "gc.auto",
  [`GIT_CONFIG_VALUE_${at + 2}`]: "0",
});

/** The filesystem table of a run's permission profile, read back out of its `--config` overrides. */
async function profileOf(options: Record<string, any>, workingDirectory = "/tmp/run") {
  const writableDirectories: string[] = (await options.writableDirectories?.(ctx)) ?? [];
  const overrides: string[] = await options.runConfig({ workingDirectory, writableDirectories }, ctx);
  const table = overrides.find((o) => o.startsWith("permissions.fsd_run.filesystem="))!;
  const entries = Object.fromEntries(
    [...table.matchAll(/"((?:[^"\\]|\\.)*)"="(read|write)"/g)].map(([, path, access]) => [JSON.parse(`"${path}"`) as string, access]),
  );
  return { overrides, entries };
}

beforeEach(() => {
  seen.options.length = 0;
  vi.stubEnv(SECRET, "server-only");
});
afterEach(() => vi.unstubAllEnvs());

describe("a Codex run from codexHarness()", () => {
  it("gets only Codex's pass list, never a server secret, and git that keeps fetched objects loose", () => {
    codexHarness().agent(feeds as never);
    const [built] = seen.options;
    expect(Object.keys(built!.client.env)).not.toContain(SECRET);
    expect(built!.client.env).toEqual({ ...harnessEnv({ pass: CODEX_PASS }), ...looseObjects() });
    expect(built!.cwd).toBe(feeds.cwd);
  });

  it("adds its git config after the host's own, so a run acting as an account keeps both", () => {
    const account = gitHubAccountEnv({ token: "ghp_agent", name: "FSD Agent", email: "agent@example.com" });
    codexHarness({ extraEnv: account }).agent(feeds as never);
    expect(seen.options[0]!.client.env).toEqual({ ...harnessEnv({ pass: CODEX_PASS }), ...account, ...looseObjects(4) });
  });

  // FIX-2794.
  it("hands the run the manager's event feed, so a busy Codex run is never taken for a silent one", () => {
    codexHarness().agent(feeds as never);
    expect(seen.options[0]!.onEvent).toBe(feeds.onEvent);
  });
});

describe("the sandbox a codexHarness() run works in", () => {
  it("is a permission profile of its own, not a sandbox mode: it reads everything and writes its checkout and temp dirs", async () => {
    codexHarness().agent(feeds as never);
    const built = seen.options[0]!;
    expect(built.thread).toEqual({ networkAccessEnabled: true });
    expect(built.writableDirectories).toBeUndefined();
    const { overrides, entries } = await profileOf(built);
    expect(overrides).toContain('default_permissions="fsd_run"');
    expect(entries).toEqual({
      ":root": "read",
      ":tmpdir": "write",
      ":slash_tmp": "write",
      "/tmp/run": "write",
      // What git and Codex obey when someone later works in the checkout stays the host's.
      "/tmp/run/.git": "read",
      "/tmp/run/.codex": "read",
    });
  });

  it("has network on, as an unsandboxed Claude Code or Cursor run does, unless the host turns it off", async () => {
    codexHarness().agent(feeds as never);
    expect((await profileOf(seen.options[0]!)).overrides).toContain("permissions.fsd_run.network.enabled=true");
    codexHarness({ thread: { networkAccessEnabled: false } }).agent(feeds as never);
    const off = seen.options[1]!;
    expect(off.thread).toEqual({ networkAccessEnabled: false });
    expect((await profileOf(off)).overrides).toContain("permissions.fsd_run.network.enabled=false");
  });

  it("writes the git dirs its runner feeds, but never an object store's packs or its alternates", async () => {
    const gitDirs = vi.fn(() => ["/repo/.git/worktrees/run", "/repo/.git/objects", "/repo/.git/refs/heads/workstation"]);
    codexHarness().agent({ ...feeds, gitDirs } as never);
    const { entries } = await profileOf(seen.options[0]!);
    expect(gitDirs).toHaveBeenCalledWith(ctx);
    expect(entries).toMatchObject({
      "/repo/.git/worktrees/run": "write",
      // Where git finds the common dir and the checkout, and the worktree's own config: a run that
      // rewrote them would point the host's git in this checkout at a config of its choosing.
      "/repo/.git/worktrees/run/commondir": "read",
      "/repo/.git/worktrees/run/gitdir": "read",
      "/repo/.git/worktrees/run/config.worktree": "read",
      "/repo/.git/objects": "write",
      "/repo/.git/objects/info": "read",
      "/repo/.git/objects/pack": "read",
      "/repo/.git/refs/heads/workstation": "write",
    });
  });

  it("writes the host's own additional directories through the profile too", async () => {
    codexHarness({ thread: { additionalDirectories: ["/shared/cache"] } }).agent(feeds as never);
    expect(seen.options[0]!.thread).toEqual({ networkAccessEnabled: true });
    expect((await profileOf(seen.options[0]!)).entries["/shared/cache"]).toBe("write");
  });

  it("writes where the run works: the directory the block resolved, not a second answer from the feed", async () => {
    codexHarness().agent(feeds as never);
    const { entries } = await profileOf(seen.options[0]!, "/elsewhere/run");
    expect(entries["/elsewhere/run"]).toBe("write");
    expect(entries["/tmp/run"]).toBeUndefined();
  });

  it("is the sandbox mode the host names when it names one, with the fed git dirs added to it", () => {
    const gitDirs = () => ["/repo/.git/objects"];
    codexHarness({ thread: { sandboxMode: "workspace-write" } }).agent({ ...feeds, gitDirs } as never);
    const built = seen.options[0]!;
    expect(built.thread).toEqual({ sandboxMode: "workspace-write", networkAccessEnabled: true });
    expect(built.writableDirectories).toBe(gitDirs);
    expect(built.runConfig).toBeUndefined();
  });
});
