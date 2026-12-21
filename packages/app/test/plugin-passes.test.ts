// FIX-3190: `add` and `pack` list a plugin's tree once, and `add` reads each
// file once for its size and its hash, so what is shown, counted, hashed and
// installed is one listing.
import { execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { list } from "tar";
import { describe, expect, it, vi } from "vitest";
import * as folder from "@flow-state-dev/engine/folder";
import { addPlugin, packPlugin } from "../src/host/index";
import { useSandbox } from "./helpers";

vi.mock("@flow-state-dev/engine/folder", async (importOriginal) => {
  const real = await importOriginal<typeof import("@flow-state-dev/engine/folder")>();
  return { ...real, listFiles: vi.fn(real.listFiles), treeHash: vi.fn(real.treeHash), readPluginTree: vi.fn(real.readPluginTree) };
});

const listed = vi.mocked(folder.listFiles);
const hashed = vi.mocked(folder.treeHash);
const passed = vi.mocked(folder.readPluginTree);
const box = useSandbox();
const APP = resolve(import.meta.dirname, "..");
const allow = () => true;

/** A plugin folder, as its author lays it out, under the working root. */
function plugin(files: Record<string, string> = {}): string {
  const dir = join(box.root, "release-notes");
  box.plant(dir, {
    "package.json": JSON.stringify({ name: "release-notes", version: "1.2.0", peerDependencies: { "@flow-state-dev/core": ">=0.7.0 <0.8.0" }, flowState: {} }),
    "notes/hello.md": "hello from the plugin\n",
    ...files,
  });
  return dir;
}

describe("add, in one pass over the tree", () => {
  it("lists the fetched tree once and hashes it from that listing, never walking it again", async () => {
    const { file } = await packPlugin(plugin(), join(box.root, "out"));
    listed.mockClear();
    hashed.mockClear();
    const added = await addPlugin(file, { workingRoot: box.root, scope: "user", principals: "single", allow });
    expect(added).toMatchObject({ added: true });
    expect(listed).toHaveBeenCalledTimes(1);
    expect(hashed).not.toHaveBeenCalled();
  });

  // A clone has no size check before it: the cap holds inside the one pass, refusing before a file past it is read.
  it("hands its size cap and its own size error to the one pass", async () => {
    const { file } = await packPlugin(plugin(), join(box.root, "out"));
    passed.mockClear();
    await addPlugin(file, { workingRoot: box.root, scope: "user", principals: "single", allow });
    expect(passed).toHaveBeenCalledTimes(1);
    const options = passed.mock.calls[0]![1]?.cap;
    expect(options?.maxBytes).toBe(20 * 1024 * 1024);
    expect(options?.tooLarge().message).toBe(`${file} holds more than 20 MB; a plugin holds at most that.`);
  });

  // The enable must be the hash of exactly the files installed: a second walk with other rules would record another tree's.
  it("enables the hash of the files it installs, when the listing passes over an entry the drop left behind", async () => {
    const dir = plugin({ ".GIT/config": "[core]\n" });
    const tgz = join(box.root, "upper-git.fsd-plugin");
    execFileSync("tar", ["czf", tgz, "-C", dir, "package.json", "notes", ".GIT"]);
    let shown: { files: readonly string[]; hash: string } | undefined;
    const added = await addPlugin(tgz, { workingRoot: box.root, scope: "user", principals: "single", allow: (tree) => ((shown = tree), true) });
    if (!added.added) throw new Error("not added");
    expect(shown!.files).toEqual(["notes/hello.md", "package.json"]);
    expect(await folder.treeHash(added.path)).toBe(shown!.hash);
  });
});

describe("pack, in one listing", () => {
  it("lists the plugin once and archives the bundle the rebuild wrote", async () => {
    mkdirSync(join(box.root, "node_modules/@flow-state-dev"), { recursive: true });
    symlinkSync(join(APP, "node_modules/zod"), join(box.root, "node_modules/zod"));
    symlinkSync(join(APP, "node_modules/@flow-state-dev/core"), join(box.root, "node_modules/@flow-state-dev/core"));
    const dir = plugin({ "kit/index.ts": `import { defineKit } from "@flow-state-dev/core";\nexport default defineKit({ name: "release-notes", install: () => ({ flows: [] }) });\n` });
    listed.mockClear();
    const { file } = await packPlugin(dir, join(box.root, "out"));
    expect(listed).toHaveBeenCalledTimes(1);
    const entries: string[] = [];
    await list({ file, onEntry: (entry) => void entries.push(entry.path) });
    expect(entries.sort()).toEqual(["kit/bundle.mjs", "kit/index.ts", "notes/hello.md", "package.json"]);
  });
});
