/**
 * The folder check a run's files are read through: a folder is the run's own
 * only when it really resolves inside the checkout.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { realFolderInCheckout } from "../src/run-files";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function checkout(): string {
  const dir = mkdtempSync(join(tmpdir(), "harness-run-files-"));
  dirs.push(dir);
  return dir;
}

describe("a run folder's place in its checkout", () => {
  // A child whose name merely starts with two dots is still inside; only a `..` segment leaves.
  it("accepts a folder whose name starts with two dots", async () => {
    const root = checkout();
    mkdirSync(join(root, "..notes"));
    expect(await realFolderInCheckout(root, join(root, "..notes"))).toBe(realpathSync(join(root, "..notes")));
  });

  it("refuses a folder that leaves the checkout", async () => {
    const root = checkout();
    const sibling = checkout();
    expect(await realFolderInCheckout(root, join(root, "..", basename(sibling)))).toBeUndefined();
  });

  it("refuses the checkout itself", async () => {
    const root = checkout();
    expect(await realFolderInCheckout(root, root)).toBeUndefined();
  });
});
