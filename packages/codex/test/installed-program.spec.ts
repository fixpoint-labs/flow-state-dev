/**
 * `codexHarness({ preferInstalled: true })` starts the user's own `codex` when it is newer
 * than the SDK's, for a run and for what a settings screen asks, so a model it lists is one a run
 * can use. An older install, and a host that didn't ask, keep the SDK's.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { testBlock } from "@flow-state-dev/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { codexHarness } from "../src/harness";

/** Puts a `codex` at `version` first on the server's PATH, in a home of its own; returns what it was started with beside `--version`. */
function install(version: string): () => string[] {
  const dir = mkdtempSync(join(tmpdir(), "installed-codex-"));
  const log = join(dir, "starts");
  // A run's prompt is read before it ends, as Codex does: the SDK's write to one that is gone is an uncaught error.
  writeFileSync(join(dir, "codex"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi\necho "$*" >> "${log}"\nif [ "$1" = "exec" ]; then cat > /dev/null; fi\nexit 1\n`);
  chmodSync(join(dir, "codex"), 0o755);
  vi.stubEnv("PATH", `${dir}${delimiter}${process.env.PATH ?? ""}`);
  vi.stubEnv("HOME", dir);
  return () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
}

const feeds = { cwd: () => tmpdir(), worktree: () => tmpdir(), resume: () => undefined, onSession: () => undefined, onUsage: () => undefined } as never;

afterEach(() => vi.unstubAllEnvs());

describe.skipIf(process.platform === "win32")("codexHarness and the user's own codex", () => {
  it("runs, lists models and checks the sign-in with a newer one", async () => {
    const starts = install("0.999.0");
    const harness = codexHarness({ preferInstalled: true });
    await harness.models!();
    expect(starts()).toHaveLength(1);
    await harness.readiness!();
    const asked = starts().length;
    expect(asked).toBeGreaterThan(1);
    await testBlock(harness.agent(feeds) as never, { input: { prompt: "go" } as never });
    expect(starts().length).toBeGreaterThan(asked);
  }, 30_000);

  it("keeps the SDK's over an older one", async () => {
    const starts = install("0.1.0");
    await codexHarness({ preferInstalled: true }).models!();
    expect(starts()).toEqual([]);
  }, 30_000);

  it("keeps the SDK's when the host didn't ask for the user's", async () => {
    const starts = install("0.999.0");
    await codexHarness().models!();
    expect(starts()).toEqual([]);
  }, 30_000);
});
