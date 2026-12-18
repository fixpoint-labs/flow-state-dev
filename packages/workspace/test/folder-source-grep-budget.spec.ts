/**
 * A grep's time limit is for matching, not reading: it stops a pattern that backtracks without
 * end. Reading files off a slow disk must not use it up, or a plain pattern is refused as too slow.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

let clockAhead = 0;
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  // Each file read takes three seconds by the clock, as on a slow disk.
  const readFile = (async (...args: Parameters<typeof real.readFile>) => {
    clockAhead += 3_000;
    return real.readFile(...args);
  }) as typeof real.readFile;
  return { ...real, readFile };
});

const { readFolderSource } = await import("../src/source-read");

const made: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("readFolderSource grep", () => {
  it("spends its time limit on matching alone, so slow reads never refuse a plain pattern", async () => {
    const root = mkdtempSync(join(tmpdir(), "folder-grep-budget-"));
    made.push(root);
    writeFileSync(join(root, "a.ts"), "export const slot = 1;\n");
    // Enough lines that matching takes more than a millisecond.
    writeFileSync(join(root, "b.ts"), `${"const filler = 0;\n".repeat(200_000)}export const slot = 2;\n`);
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() + clockAhead);

    const result = await readFolderSource(root, { kind: "grep", pattern: "slot" });

    expect(result.kind === "grep" && result.matches.map((match) => match.path)).toEqual(["a.ts", "b.ts"]);
  });
});
