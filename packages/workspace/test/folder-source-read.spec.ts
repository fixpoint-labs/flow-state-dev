/**
 * `readFolderSource`: a folder on this machine read as kept files are. A package manager lays
 * packages side by side as links, so a link at the folder's top is read as its folder; a deeper
 * link, a hidden name and `node_modules` are never read, so a read stays in what the folder holds.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readFolderSource } from "../src/source-read";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** `packages/` holding `core` as a folder and `app` as a link to one beside it, plus what a read must skip. */
function layout() {
  const base = mkdtempSync(join(tmpdir(), "folder-source-"));
  made.push(base);
  const root = join(base, "packages");
  const write = (path: string, text: string) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  };
  write(join(root, "core", "src", "index.ts"), "export const slot = 1;\n");
  write(join(base, "elsewhere", "app", "src", "page.ts"), "export const slot = 2;\n");
  symlinkSync(join(base, "elsewhere", "app"), join(root, "app"));
  write(join(root, "core", "node_modules", "dep", "index.js"), "slot\n");
  write(join(root, "core", ".env"), "SLOT=secret\n");
  write(join(base, "secret.txt"), "slot\n");
  symlinkSync(join(base, "secret.txt"), join(root, "core", "src", "linked.txt"));
  return root;
}

describe("readFolderSource", () => {
  it("lists the folder's files and its top-level linked packages, never node_modules, hidden names or deeper links", async () => {
    const result = await readFolderSource(layout(), { kind: "glob" });
    expect(result).toMatchObject({ kind: "glob", paths: ["app/src/page.ts", "core/src/index.ts"] });
  });

  it("greps and reads the same files, and refuses a path that climbs out", async () => {
    const root = layout();
    const grep = await readFolderSource(root, { kind: "grep", pattern: "slot" });
    expect(grep.kind === "grep" && grep.matches.map((match) => match.path)).toEqual(["app/src/page.ts", "core/src/index.ts"]);
    expect(await readFolderSource(root, { kind: "read", path: "app/src/page.ts" })).toMatchObject({ status: "ok", content: "export const slot = 2;" });
    expect(await readFolderSource(root, { kind: "read", path: "core/src/linked.txt" })).toMatchObject({ status: "missing" });
    await expect(readFolderSource(root, { kind: "read", path: "../secret.txt" })).rejects.toThrow(/not a repository path/);
  });
});
