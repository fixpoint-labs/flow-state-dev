/**
 * The one read of a file a run wrote. A run controls what's on disk, so each
 * refusal is a way it could make a reader see something it shouldn't (a file
 * outside the checkout through a link, a huge file, a file swapped after it was
 * listed): every one must come back as a reason, never as bytes.
 */
import { appendFileSync, mkdtempSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readRegularFileBounded } from "../src/regular-file";

const dirs: string[] = [];
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), "regular-file-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("readRegularFileBounded refuses what it must not read", () => {
  it("says missing for a path with nothing at it", async () => {
    expect(await readRegularFileBounded(join(scratch(), "gone.txt"), { maxBytes: 16 })).toBe("missing");
  });

  it("says not-regular for a link, never reading the file it reaches", async () => {
    const dir = scratch();
    writeFileSync(join(dir, "secret.txt"), "the secret\n");
    symlinkSync(join(dir, "secret.txt"), join(dir, "draft.txt"));
    expect(await readRegularFileBounded(join(dir, "draft.txt"), { maxBytes: 64 })).toBe("not-regular");
    // A folder opens without a link in the way; its stat refuses it.
    expect(await readRegularFileBounded(dir, { maxBytes: 64 })).toBe("not-regular");
  });

  it("says too-large one byte past the cap", async () => {
    const dir = scratch();
    writeFileSync(join(dir, "big.txt"), "x".repeat(17));
    expect(await readRegularFileBounded(join(dir, "big.txt"), { maxBytes: 16 })).toBe("too-large");
  });

  it("says changed for a file swapped or resized since it was listed", async () => {
    const dir = scratch();
    writeFileSync(join(dir, "listed.txt"), "listed\n");
    const listed = statSync(join(dir, "listed.txt"), { bigint: true });
    // Moved aside, the listed file keeps its inode: the new one can't reuse it.
    renameSync(join(dir, "listed.txt"), join(dir, "aside.txt"));
    writeFileSync(join(dir, "listed.txt"), "listed\n");
    expect(await readRegularFileBounded(join(dir, "listed.txt"), { maxBytes: 64, expectSize: listed.size, expectInode: listed })).toBe("changed");
    // The same file, grown in place since it was listed.
    const grown = statSync(join(dir, "aside.txt"), { bigint: true });
    appendFileSync(join(dir, "aside.txt"), "and more\n");
    expect(await readRegularFileBounded(join(dir, "aside.txt"), { maxBytes: 64, expectSize: grown.size, expectInode: grown })).toBe("changed");
  });
});
