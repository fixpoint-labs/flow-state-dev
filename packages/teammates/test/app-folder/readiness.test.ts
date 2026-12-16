/**
 * `doctor`'s coding row: the coding state `start` resolves (`codingState`), for the folder `doctor`
 * opened. On in a repository with git; off with no git, saying git isn't installed and how to install it.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { teammatesReadiness } from "../../server/readiness.ts";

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
const codingRow = async (root: string) => (await teammatesReadiness(root).read()).find((check) => check.label === "Coding");

describe("doctor's coding row", () => {
  it("is ready in a repository, with git on the machine", async () => {
    const root = folder();
    execFileSync("git", ["init", "-q", root]);
    expect((await codingRow(root))?.ready).toBe(true);
  }, 60_000);

  it("is off with no git on the machine, saying git isn't installed and how to install it", async () => {
    const root = folder();
    vi.stubEnv("PATH", "");
    const row = await codingRow(root);
    expect(row?.ready).toBe(false);
    expect(row?.reason).toBe("git isn't installed");
    expect(row?.remedy).toMatch(/xcode-select --install/);
  }, 60_000);
});
