/**
 * `doctor`'s coding row: the coding state `start` resolves (`codingState`), for the folder `doctor`
 * opened. On in a repository with git; off with no git, saying git isn't installed and how to install it.
 * With coding off, `doctor` checks no coding agent and loads none of their packages; with it on, each
 * agent's row is its own check, with the keys the `pass` setting names. Its web search row is ready once one
 * search provider's key is set, and says where to put one when none is. Its GitHub row isn't ready when the login git
 * pushes with is turned away, though a token reads GitHub.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grantTrust } from "@flow-state-dev/app/host";
import { afterEach, describe, expect, it, vi } from "vitest";
import { workstation } from "../../kit.mts";
import { workstationReadiness } from "../../server/readiness.ts";

// Each coding agent's package, counted as it is loaded.
const loaded = vi.hoisted(() => ({ count: 0 }));
vi.mock("@flow-state-dev/claude-code", async (original) => ((loaded.count += 1), original()));
vi.mock("@flow-state-dev/codex", async (original) => ((loaded.count += 1), original()));
vi.mock("@flow-state-dev/cursor", async (original) => ((loaded.count += 1), original()));
// Claude Code itself, answering its own readiness check: signed in when the environment it is started with holds a gateway's token.
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: ({ options }: { options: { env: Record<string, string> } }) => ({
    accountInfo: async () => (options.env.ANTHROPIC_AUTH_TOKEN === undefined ? {} : { tokenSource: "ANTHROPIC_AUTH_TOKEN" }),
  }),
}));

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const folder = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "workstation-doctor-")));
  roots.push(root);
  return root;
};
const codingEntry = async (root: string) => (await workstationReadiness(root)).find((check) => check.label === "Coding");

describe("doctor's coding row", () => {
  // First: a package once loaded stays loaded for the rest of the file.
  it("with coding off, checks no coding agent and loads none of their packages", async () => {
    const root = folder();
    vi.stubEnv("PATH", "");
    expect((await workstationReadiness(root)).map((check) => check.label)).toEqual(["Coding", "Web search", "GitHub"]);
    expect(loaded.count).toBe(0);
  }, 60_000);

  it("is ready in a repository, with git on the machine, beside a row per coding agent", async () => {
    const root = folder();
    execFileSync("git", ["init", "-q", root]);
    expect((await codingEntry(root))?.ready).toBe(true);
    expect(loaded.count).toBe(3);
  }, 60_000);

  it("is off with no git on the machine, saying git isn't installed and how to install it", async () => {
    const root = folder();
    vi.stubEnv("PATH", "");
    const entry = await codingEntry(root);
    expect(entry?.ready).toBe(false);
    expect(entry?.reason).toBe("git isn't installed");
    expect(entry?.remedy).toMatch(/xcode-select --install/);
  }, 60_000);

});

describe("doctor's coding agent rows", () => {
  // A gateway's token reaches a run only through the `pass` setting: checked without it, a setup that works reads as not signed in.
  it("check each agent with the keys the pass setting names", async () => {
    vi.stubEnv("HOME", folder());
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "gateway-token");
    const root = folder();
    execFileSync("git", ["init", "-q", root]);
    const claude = async () => (await workstationReadiness(root)).find((check) => check.harness === "claude-code");
    expect((await claude())?.reason).toMatch(/Claude Code has no credential/);
    mkdirSync(join(root, ".flow-state"));
    writeFileSync(join(root, ".flow-state", "settings.json"), JSON.stringify({ workstation: { pass: ["ANTHROPIC_AUTH_TOKEN"] } }));
    await grantTrust(root, [workstation]);
    expect(await claude()).toMatchObject({ ready: true, reason: null });
  }, 60_000);
});

describe("doctor's web search row", () => {
  const SEARCH_KEYS = ["PARALLEL_API_KEY", "TAVILY_API_KEY", "EXA_API_KEY", "PERPLEXITY_API_KEY", "SERPER_API_KEY", "BRAVE_SEARCH_API_KEY"];
  const webSearchEntry = async () => (await workstationReadiness(folder())).find((check) => check.label === "Web search");
  const noSearchKeys = () => SEARCH_KEYS.forEach((name) => vi.stubEnv(name, ""));

  // Researcher told the user "Web search has no provider here": the row says so before a task does, and where the key goes.
  it("with no search key, says Researcher can't search and that the key goes in .flow-state/.env", async () => {
    noSearchKeys();
    const entry = await webSearchEntry();
    expect(entry?.ready).toBe(false);
    expect(entry?.reason).toMatch(/can't search the web/);
    expect(entry?.remedy).toMatch(/\.flow-state\/\.env/);
  }, 60_000);

  it("is ready once any one search provider's key is set", async () => {
    noSearchKeys();
    vi.stubEnv("BRAVE_SEARCH_API_KEY", "a-key");
    expect((await webSearchEntry())?.ready).toBe(true);
  }, 60_000);

  it("does not count BRAVE_API_KEY, the name Brave's own pages use: the search tool reads BRAVE_SEARCH_API_KEY", async () => {
    noSearchKeys();
    vi.stubEnv("BRAVE_API_KEY", "a-key");
    expect((await webSearchEntry())?.ready).toBe(false);
  }, 60_000);
});

describe("doctor's GitHub row", () => {
  // The token only reads. Every coding task's push was refused while this row said GitHub worked. FIX-3567
  it("isn't ready when the folder's remote refuses the login git pushes with, though there is a token", async () => {
    vi.stubEnv("GITHUB_TOKEN", "a-token");
    const root = folder();
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args]);
    git("init", "-q");
    git("-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first");
    const github = async () => (await workstationReadiness(root)).find((check) => check.label === "GitHub");
    expect((await github())?.ready).toBe(true);

    git("remote", "add", "origin", "git@git.acme.test:acme/widgets.git");
    const bin = folder();
    writeFileSync(join(bin, "ssh"), "#!/bin/sh\necho 'ERROR: Permission to acme/widgets.git denied to someone-else.' >&2\nexit 1\n");
    chmodSync(join(bin, "ssh"), 0o755);
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
    expect(await github()).toMatchObject({ ready: false, reason: expect.stringContaining("denied to someone-else") });

    // With an account of their own, the agents' pushes never use that login.
    vi.stubEnv("WORKSTATION_AGENT_GITHUB_TOKEN", "agents-token");
    expect((await github())?.ready).toBe(true);
  }, 60_000);
});
