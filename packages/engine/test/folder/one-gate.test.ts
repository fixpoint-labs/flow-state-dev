/**
 * The plugin gate runs once per start: a host that asks `passedPlugins` which
 * plugins' code to import, then starts the walk over the same sources, hashes
 * each plugin once, and the files the walk reads come from the check the code
 * was loaded by. A later walk over those sources (a restart) checks again.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SlotFiles } from "@flow-state-dev/core";
import * as tree from "../../src/folder/tree";
import { fillFromFiles, passedPlugins, type FileSlot, type FolderSources } from "../../src/folder/fill";

vi.mock("../../src/folder/tree", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/folder/tree")>();
  return { ...real, readPluginTree: vi.fn(real.readPluginTree) };
});

const hashed = vi.mocked(tree.readPluginTree);
const dirs: string[] = [];
afterEach(() => {
  hashed.mockClear();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A trusted folder scope holding two enabled plugins, each with one note. */
async function twoPlugins(): Promise<FolderSources> {
  const tmp = mkdtempSync(join(tmpdir(), "fsd-one-gate-"));
  dirs.push(tmp);
  // A `.flow-state/` folder: an app's own folder has no plugins.
  const folder = join(tmp, ".flow-state");
  for (const name of ["alpha", "beta"]) {
    mkdirSync(join(folder, "plugins", name, "notes"), { recursive: true });
    writeFileSync(join(folder, "plugins", name, "package.json"), "{}");
    writeFileSync(join(folder, "plugins", name, "notes", `${name}.md`), name);
  }
  const enables = {
    alpha: { hash: await tree.treeHash(join(folder, "plugins/alpha")) },
    beta: { hash: await tree.treeHash(join(folder, "plugins/beta")) },
  };
  hashed.mockClear();
  return { scopes: [{ path: folder, scope: "folder" }], trusted: () => true, enables: () => enables, plugin: () => ({ fills: true }) };
}

const notes: FileSlot[] = [{ key: "notes.entries", files: { pattern: "notes/*.md", read: (file) => ({ [file.path]: file.text }) } as SlotFiles<unknown> }];

describe("the plugin gate, once per start", () => {
  it("hashes each plugin once when the host asks which code to import, then starts the walk", async () => {
    const sources = await twoPlugins();
    const passed = await passedPlugins(sources);
    expect(passed.map((root) => root.name)).toEqual(["alpha", "beta"]);
    const walked = await fillFromFiles(notes, sources);
    expect(walked.fills.get("notes.entries")!.map((fill) => fill.origin.plugin)).toEqual(["alpha", "beta"]);
    expect(hashed).toHaveBeenCalledTimes(2);
  });

  it("fills a plugin's gated bytes, never an edit made after its hash: the content filled is the content hashed", async () => {
    const sources = await twoPlugins();
    await passedPlugins(sources);
    writeFileSync(join(sources.scopes[0]!.path, "plugins/beta/notes/beta.md"), "changed after the gate");
    const walked = await fillFromFiles(notes, sources);
    expect(walked.report.notEnabled).toEqual([]);
    expect(walked.fills.get("notes.entries")!.map((fill) => fill.value)).toEqual([{ "notes/alpha.md": "alpha" }, { "notes/beta.md": "beta" }]);
  });

  it("with no verdict kept, gates itself the same way: a file edited while the walk runs still fills its hashed bytes", async () => {
    const sources = await twoPlugins();
    const beta = join(sources.scopes[0]!.path, "plugins/beta/notes/beta.md");
    const editing: FileSlot[] = [
      {
        key: "notes.entries",
        files: {
          pattern: "notes/*.md",
          read: (file) => {
            // alpha is read before beta: edit beta between the gate's hash and the walk's read of it.
            if (file.plugin === "alpha") writeFileSync(beta, "edited mid-walk");
            return { [file.path]: file.text };
          },
        } as SlotFiles<unknown>,
      },
    ];
    const walked = await fillFromFiles(editing, sources);
    expect(walked.fills.get("notes.entries")!.map((fill) => fill.value)).toEqual([{ "notes/alpha.md": "alpha" }, { "notes/beta.md": "beta" }]);
    expect(hashed).toHaveBeenCalledTimes(2);
  });

  it("hands a neighbour from the gated bytes too", async () => {
    const sources = await twoPlugins();
    const alpha = join(sources.scopes[0]!.path, "plugins/alpha");
    writeFileSync(join(alpha, "notes/alpha.txt"), "beside");
    const enables = { alpha: { hash: await tree.treeHash(alpha) } };
    const withNeighbour: FolderSources = { ...sources, enables: () => enables };
    await passedPlugins(withNeighbour);
    writeFileSync(join(alpha, "notes/alpha.txt"), "edited after the gate");
    const slot: FileSlot[] = [{ key: "notes.entries", files: { pattern: "notes/*.md", read: async (file) => ({ [file.path]: await file.neighbour("alpha.txt") }) } as SlotFiles<unknown> }];
    const walked = await fillFromFiles(slot, withNeighbour);
    expect(walked.fills.get("notes.entries")!.map((fill) => fill.value)).toEqual([{ "notes/alpha.md": "beside" }]);
  });

  it("checks again on the next walk over the same sources: a restart sees a changed tree", async () => {
    const sources = await twoPlugins();
    await passedPlugins(sources);
    await fillFromFiles(notes, sources);
    writeFileSync(join(sources.scopes[0]!.path, "plugins/beta/notes/beta.md"), "changed before the restart");
    const restarted = await fillFromFiles(notes, sources);
    expect(restarted.report.notEnabled).toMatchObject([{ name: "beta", reason: expect.stringMatching(/files changed/) }]);
    expect(hashed).toHaveBeenCalledTimes(4);
  });

  it("checks again each time the host asks which code to import", async () => {
    const sources = await twoPlugins();
    await passedPlugins(sources);
    writeFileSync(join(sources.scopes[0]!.path, "plugins/beta/notes/beta.md"), "changed");
    expect((await passedPlugins(sources)).map((root) => root.name)).toEqual(["alpha"]);
    const walked = await fillFromFiles(notes, sources);
    expect(walked.report.notEnabled).toMatchObject([{ name: "beta" }]);
    expect(hashed).toHaveBeenCalledTimes(4);
  });
});
