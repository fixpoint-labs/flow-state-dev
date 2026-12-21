/**
 * The plugins the walk's gate passes, as a host asks before it imports any
 * plugin's code: the same gate the walk runs, so code loads only from a tree
 * whose hash the host enabled, in a scope it reads, with a manifest it took.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fillFromFiles } from "../../src/folder/fill";
import { passedPlugins, treeHash, type FolderSources } from "../../src/folder/index";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A scope's `.flow-state/` holding `files`: only such a folder has plugins. */
function scope(files: Record<string, string>): string {
  const temp = mkdtempSync(join(tmpdir(), "fsd-passed-"));
  dirs.push(temp);
  const dir = join(temp, ".flow-state");
  mkdirSync(dir);
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

describe("passedPlugins", () => {
  it("lists only the plugin whose tree matches its enable, in a scope the gate reads", async () => {
    const folder = scope({ "plugins/good/package.json": "{}", "plugins/changed/package.json": "{}", "plugins/copied/package.json": "{}" });
    const good = await treeHash(join(folder, "plugins/good"));
    const changedHash = await treeHash(join(folder, "plugins/changed"));
    writeFileSync(join(folder, "plugins/changed/extra.md"), "added after the enable");
    const sources: FolderSources = {
      scopes: [{ path: folder, scope: "folder" }],
      trusted: () => true,
      enables: () => ({ good: { hash: good }, changed: { hash: changedHash } }),
      plugin: () => ({ fills: true }),
    };
    expect(await passedPlugins(sources)).toEqual([{ name: "good", path: join(folder, "plugins/good"), scope: "folder" }]);
  });

  it("stops passing a plugin once a regular Thumbs.db is added after its enable", async () => {
    const folder = scope({ "plugins/good/package.json": "{}", "plugins/good/kit/bundle.mjs": "require('./Thumbs.db')" });
    const enables = { good: { hash: await treeHash(join(folder, "plugins/good")) } };
    const sources: FolderSources = { scopes: [{ path: folder, scope: "folder" }], trusted: () => true, enables: () => enables, plugin: () => ({ fills: true }) };
    expect((await passedPlugins(sources)).map((root) => root.name)).toEqual(["good"]);
    writeFileSync(join(folder, "plugins/good/kit/Thumbs.db"), "globalThis.ran = true;");
    expect(await passedPlugins(sources)).toEqual([]);
    const { report } = await fillFromFiles([], sources);
    expect(report.notEnabled).toMatchObject([{ name: "good", reason: expect.stringMatching(/files changed since it was added/) }]);
  });

  it("lists nothing from a folder scope the host does not trust, or a manifest it refuses", async () => {
    const folder = scope({ "plugins/good/package.json": "{}" });
    const enables = { good: { hash: await treeHash(join(folder, "plugins/good")) } };
    const base = { scopes: [{ path: folder, scope: "folder" as const }], enables: () => enables };
    expect(await passedPlugins({ ...base, trusted: () => false, plugin: () => ({ fills: true }) })).toEqual([]);
    expect(await passedPlugins({ ...base, trusted: () => true, plugin: () => ({ fills: false, reason: "no" }) })).toEqual([]);
  });

  it("refuses a plugins/ entry with an ignored name that is a folder, rather than pass over it", async () => {
    const folder = scope({ "plugins/.DS_Store/package.json": "{}", "plugins/Thumbs.db": "a dropping" });
    const { problems, report } = await fillFromFiles([], { scopes: [{ path: folder, scope: "folder" }], trusted: () => true, enables: () => ({}), plugin: () => ({ fills: true }) });
    expect(problems.join("\n")).toMatch(/"\.DS_Store" is a directory/);
    expect(report.skipped).toEqual([]);
  });
});
