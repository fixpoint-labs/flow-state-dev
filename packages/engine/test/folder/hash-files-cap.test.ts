/**
 * `hashFiles` with a size cap refuses a tree before reading past it: each file's
 * size is checked before its bytes are read, so one huge file (a clone has no
 * size check before it) is never read into the hash.
 */
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fillFromFiles } from "../../src/folder/fill";
import { hashFiles, treeHash } from "../../src/folder/tree";

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises") & { default: typeof import("node:fs/promises") }>();
  return { ...real, default: { ...real.default, readFile: vi.fn(real.default.readFile) } };
});

const read = vi.mocked(fs.readFile);
const dirs: string[] = [];
afterEach(() => {
  read.mockClear();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree(): string {
  const dir = mkdtempSync(join(tmpdir(), "fsd-hash-cap-"));
  dirs.push(dir);
  writeFileSync(join(dir, "a.md"), "small");
  writeFileSync(join(dir, "huge.bin"), "");
  truncateSync(join(dir, "huge.bin"), 64 * 1024 * 1024); // sparse: big on stat, cheap on disk
  return dir;
}

describe("hashFiles with maxBytes", () => {
  it("refuses with the caller's error before reading the file that would go over the cap", async () => {
    const dir = tree();
    const tooLarge = () => new Error("the caller's size error");
    await expect(hashFiles(dir, ["a.md", "huge.bin"], { maxBytes: 20 * 1024 * 1024, tooLarge })).rejects.toThrow("the caller's size error");
    const paths = read.mock.calls.map(([target]) => String(target));
    expect(paths).toEqual([join(dir, "a.md")]);
  });

  it("hashes a tree under the cap exactly as treeHash does, and totals its bytes", async () => {
    const dir = tree();
    rmSync(join(dir, "huge.bin"));
    const capped = await hashFiles(dir, ["a.md"], { maxBytes: 1024, tooLarge: () => new Error("over") });
    expect(capped).toMatchObject({ hash: await treeHash(dir), bytes: 5 });
    expect(capped.contents.get("a.md")!.toString()).toBe("small");
  });

  it("the walk's gate reads no enabled plugin past the cap that add enforces, refusing it unread", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "fsd-hash-cap-scope-"));
    dirs.push(tmp);
    // A `.flow-state/` folder: an app's own folder has no plugins.
    const scope = join(tmp, ".flow-state");
    const plugin = join(scope, "plugins/big");
    mkdirSync(plugin, { recursive: true });
    writeFileSync(join(plugin, "package.json"), "{}");
    writeFileSync(join(plugin, "huge.bin"), "");
    // Past the installed cap (a plugin's files with its libraries): the most add ever enables.
    truncateSync(join(plugin, "huge.bin"), 257 * 1024 * 1024);
    read.mockClear();
    const { report } = await fillFromFiles([], {
      scopes: [{ path: scope, scope: "folder" }],
      trusted: () => true,
      enables: () => ({ big: { hash: "any" } }),
      plugin: () => ({ fills: true }),
    });
    expect(report.notEnabled).toMatchObject([{ name: "big", reason: expect.stringMatching(/more than 256 MB/) }]);
    expect(read.mock.calls.map(([target]) => String(target))).not.toContain(join(plugin, "huge.bin"));
  });
});
