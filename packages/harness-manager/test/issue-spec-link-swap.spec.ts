/**
 * The spec brief's open, held against a link swapped in after its path check.
 *
 * `readIssueSpecSection` resolves the spec's real path and checks it stays in
 * the checkout before it opens it. A run that swaps the file for a link to a
 * host file between the two would have the host read that file into the next
 * brief, so the open must not follow a link. `realpath` is wrapped here to make
 * that swap at the one moment it matters.
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const swap = vi.hoisted(() => ({ file: "", target: "" }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const fs = await import("node:fs");
  return {
    ...actual,
    realpath: async (path: string) => {
      const real = await actual.realpath(path);
      if (real === swap.file) {
        fs.unlinkSync(real);
        fs.symlinkSync(swap.target, real);
      }
      return real;
    },
  };
});

const { readIssueSpecSection } = await import("../src/issue-spec");

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("the spec brief's open", () => {
  it("does not follow a link swapped in after the path check", async () => {
    const outside = mkdtempSync(join(tmpdir(), "harness-issue-swap-outside-"));
    const checkout = mkdtempSync(join(tmpdir(), "harness-issue-swap-"));
    dirs.push(outside, checkout);
    writeFileSync(join(outside, "secret"), "outside-secret");
    mkdirSync(join(checkout, "specs/issues/FIX-6"), { recursive: true });
    writeFileSync(join(checkout, "specs/issues/FIX-6/SPEC.md"), "the spec");
    swap.file = await (await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises")).realpath(
      join(checkout, "specs/issues/FIX-6/SPEC.md"),
    );
    swap.target = join(outside, "secret");

    const section = await readIssueSpecSection(checkout, "FIX-6");
    expect(section).not.toContain("outside-secret");
    expect(section).toContain("is not a regular file, so no spec was read");
  });
});
