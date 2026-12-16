/**
 * `doctor`'s coding row: the coding state `start` resolves (`codingState`), for the folder `doctor`
 * opened. On in a repository with git; off with no git, saying git isn't installed and how to install it.
 * With coding off, `doctor` checks no coding agent and loads none of their packages.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { teammatesReadiness } from "../../server/readiness.ts";

// Each coding agent's package, counted as it is loaded.
const loaded = vi.hoisted(() => ({ count: 0 }));
vi.mock("@flow-state-dev/claude-code", async (original) => ((loaded.count += 1), original()));
vi.mock("@flow-state-dev/codex", async (original) => ((loaded.count += 1), original()));
vi.mock("@flow-state-dev/cursor", async (original) => ((loaded.count += 1), original()));

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const folder = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "teammates-doctor-")));
  roots.push(root);
  return root;
};
const codingEntry = async (root: string) => (await teammatesReadiness(root)).find((check) => check.label === "Coding");

describe("doctor's coding row", () => {
  // First: a package once loaded stays loaded for the rest of the file.
  it("with coding off, checks no coding agent and loads none of their packages", async () => {
    const root = folder();
    vi.stubEnv("PATH", "");
    expect((await teammatesReadiness(root)).map((check) => check.label)).toEqual(["Coding", "GitHub"]);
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
