/**
 * `claudeCodeHarness({ preferInstalled: true })` starts the user's own `claude` when it is newer
 * than the SDK's, for a run and for what a settings screen asks, so a model it lists is one a run
 * can use. An older install, and a host that didn't ask, keep the SDK's.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { testBlock } from "@flow-state-dev/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claudeCodeHarness } from "../../src/sdk/harness";

/** Puts a `claude` at `version` first on the server's PATH, in a home of its own; returns what it was started with beside `--version`. */
function install(version: string): () => string[] {
  const dir = mkdtempSync(join(tmpdir(), "installed-claude-"));
  const log = join(dir, "starts");
  writeFileSync(join(dir, "claude"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi\necho "$*" >> "${log}"\nexit 1\n`);
  chmodSync(join(dir, "claude"), 0o755);
  vi.stubEnv("PATH", `${dir}${delimiter}${process.env.PATH ?? ""}`);
  vi.stubEnv("HOME", dir);
  return () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
}

const feeds = { cwd: () => tmpdir(), worktree: () => tmpdir(), resume: () => undefined, onSession: () => undefined, onUsage: () => undefined } as never;

afterEach(() => vi.unstubAllEnvs());

describe.skipIf(process.platform === "win32")("claudeCodeHarness and the user's own claude", () => {
  it("runs, lists models and checks the sign-in with a newer one", async () => {
    const starts = install("2.999.0");
    const harness = claudeCodeHarness({ preferInstalled: true });
    await harness.models!();
    expect(starts()).toHaveLength(1);
    await harness.readiness!();
    const asked = starts().length;
    expect(asked).toBeGreaterThan(1);
    await testBlock(harness.agent(feeds) as never, { input: { prompt: "go" } as never });
    expect(starts().length).toBeGreaterThan(asked);
  }, 30_000);

  it("keeps the SDK's over an older one", async () => {
    const starts = install("2.0.1");
    await claudeCodeHarness({ preferInstalled: true }).models!();
    expect(starts()).toEqual([]);
  }, 30_000);

  it("keeps the SDK's when the host didn't ask for the user's", async () => {
    const starts = install("2.999.0");
    await claudeCodeHarness().models!();
    expect(starts()).toEqual([]);
  }, 30_000);
});
