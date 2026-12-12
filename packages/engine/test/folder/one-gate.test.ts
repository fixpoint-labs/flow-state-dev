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
  return { ...real, treeHash: vi.fn(real.treeHash) };
});

const hashed = vi.mocked(tree.treeHash);
const dirs: string[] = [];
afterEach(() => {
  hashed.mockClear();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A trusted folder scope holding two enabled plugins, each with one note. */
async function twoPlugins(): Promise<FolderSources> {
  const folder = mkdtempSync(join(tmpdir(), "fsd-one-gate-"));
  dirs.push(folder);
  for (const name of ["alpha", "beta"]) {
    mkdirSync(join(folder, "plugins", name, "notes"), { recursive: true });
    writeFileSync(join(folder, "plugins", name, "plugin.json"), "{}");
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

  it("takes the verdict the code was imported by: a tree changed in between is not judged twice, to a different answer", async () => {
    const sources = await twoPlugins();
    await passedPlugins(sources);
    writeFileSync(join(sources.scopes[0]!.path, "plugins/beta/notes/beta.md"), "changed after the gate");
    const walked = await fillFromFiles(notes, sources);
    // beta's code was imported on this gate's verdict, so its files fill with it: no plugin runs half-enabled.
    expect(walked.report.notEnabled).toEqual([]);
    expect(walked.fills.get("notes.entries")!.map((fill) => fill.origin.plugin)).toEqual(["alpha", "beta"]);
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
