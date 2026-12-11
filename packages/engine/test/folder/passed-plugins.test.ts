/**
 * The plugins the walk's gate passes, as a host asks before it imports any
 * plugin's code: the same gate the walk runs, so code loads only from a tree
 * whose hash the host enabled, in a scope it reads, with a manifest it took.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { passedPlugins, treeHash, type FolderSources } from "../../src/folder/index";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scope(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "fsd-passed-"));
  dirs.push(dir);
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

describe("passedPlugins", () => {
  it("lists only the plugin whose tree matches its enable, in a scope the gate reads", async () => {
    const folder = scope({ "plugins/good/plugin.json": "{}", "plugins/changed/plugin.json": "{}", "plugins/copied/plugin.json": "{}" });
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

  it("lists nothing from a folder scope the host does not trust, or a manifest it refuses", async () => {
    const folder = scope({ "plugins/good/plugin.json": "{}" });
    const enables = { good: { hash: await treeHash(join(folder, "plugins/good")) } };
    const base = { scopes: [{ path: folder, scope: "folder" as const }], enables: () => enables };
    expect(await passedPlugins({ ...base, trusted: () => false, plugin: () => ({ fills: true }) })).toEqual([]);
    expect(await passedPlugins({ ...base, trusted: () => true, plugin: () => ({ fills: false, reason: "no" }) })).toEqual([]);
  });
});
