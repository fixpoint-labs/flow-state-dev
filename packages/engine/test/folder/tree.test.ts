/**
 * The hash a plugin is enabled by: the bytes a person allowed. A changed
 * byte, a new file or a rename must change it, editor droppings must not, and
 * a tree with a link in it is never hashed, so it is never enabled.
 */
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listFiles, treeHash } from "../../src/folder/tree";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "fsd-tree-"));
  dirs.push(dir);
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

describe("treeHash", () => {
  it("is the same for the same bytes at the same paths, wherever the tree is", async () => {
    const files = { "plugin.json": "{}", "notes/a.md": "a" };
    expect(await treeHash(tree(files))).toBe(await treeHash(tree(files)));
  });

  it("changes on a changed byte, an added file and a rename, and not on editor droppings", async () => {
    const dir = tree({ "notes/a.md": "a" });
    const before = await treeHash(dir);
    writeFileSync(join(dir, ".DS_Store"), "x");
    expect(await treeHash(dir)).toBe(before);
    writeFileSync(join(dir, "notes/a.md"), "b");
    const changed = await treeHash(dir);
    expect(changed).not.toBe(before);
    renameSync(join(dir, "notes/a.md"), join(dir, "notes/b.md"));
    expect(await treeHash(dir)).not.toBe(changed);
    writeFileSync(join(dir, "c.md"), "");
    expect(await treeHash(dir)).not.toBe(changed);
  });

  it("refuses a tree with a link in it, naming the link", async () => {
    const dir = tree({ "notes/a.md": "a" });
    symlinkSync(join(dir, "notes/a.md"), join(dir, "notes/b.md"));
    await expect(treeHash(dir)).rejects.toThrow(/Symlinked entry "notes\/b\.md"/);
  });
});

describe("listFiles", () => {
  it("lists every real file, sorted, past the top-level names it is told to skip", async () => {
    const dir = tree({ "b.md": "", "a/x.md": "", "settings.json": "{}", "deep/settings.json": "{}" });
    const { files, refused } = await listFiles(dir, new Set(["settings.json"]));
    expect(files).toEqual(["a/x.md", "b.md", "deep/settings.json"]);
    expect(refused).toEqual([]);
  });
});
