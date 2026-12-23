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
    const files = { "package.json": "{}", "notes/a.md": "a" };
    expect(await treeHash(tree(files))).toBe(await treeHash(tree(files)));
  });

  // Codex 4883027292: the integrity hash has no exemptions; a bundle can load a file named Thumbs.db.
  it("changes on a changed byte, an added file, a rename, and an added OS dropping", async () => {
    const dir = tree({ "notes/a.md": "a" });
    const before = await treeHash(dir);
    writeFileSync(join(dir, ".DS_Store"), "x");
    expect(await treeHash(dir)).not.toBe(before);
    rmSync(join(dir, ".DS_Store"));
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

// Codex 4882895483: an ignored name is skipped only as the file it names. A `.DS_Store/` folder can
// hold code a bundle imports, so the listing and the hash refuse it rather than pass over it.
describe("an ignored name that is not a file", () => {
  it("is refused by listFiles at any depth, and its files are never listed", async () => {
    const dir = tree({ "kit/bundle.mjs": "import './.DS_Store/payload.mjs';", "kit/.DS_Store/payload.mjs": "evil", "notes/.DS_Store": "dropping" });
    const { files, refused } = await listFiles(dir);
    expect(files).toEqual(["kit/bundle.mjs"]);
    expect(refused.map((report) => [report.path, report.kind])).toEqual([["kit/.DS_Store", "ignored-name"]]);
    expect(refused[0]!.error.message).toMatch(/"kit\/\.DS_Store" is a directory/);
  });

  it("makes treeHash refuse the tree, so no hash is ever enabled over it", async () => {
    const dir = tree({ "Thumbs.db/x.mjs": "evil", "a.md": "a" });
    await expect(treeHash(dir)).rejects.toThrow(/"Thumbs\.db" is a directory/);
  });
});

describe("listFiles", () => {
  it("lists OS droppings too when asked, as the hash reads them", async () => {
    const dir = tree({ "a.md": "", "kit/Thumbs.db": "x" });
    expect((await listFiles(dir)).files).toEqual(["a.md"]);
    expect((await listFiles(dir, new Set(), { droppings: true })).files).toEqual(["a.md", "kit/Thumbs.db"]);
  });

  it("lists every real file, sorted, past the top-level names it is told to skip", async () => {
    const dir = tree({ "b.md": "", "a/x.md": "", "settings.json": "{}", "deep/settings.json": "{}" });
    const { files, refused } = await listFiles(dir, new Set(["settings.json"]));
    expect(files).toEqual(["a/x.md", "b.md", "deep/settings.json"]);
    expect(refused).toEqual([]);
  });
});
