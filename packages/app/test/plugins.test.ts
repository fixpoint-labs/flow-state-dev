// FIX-3173: a plugin is a folder with `plugin.json`; `pack` bundles its kit
// and archives it, and `add` enables exactly the tree it showed, in a scope it
// may write, from a source it judged before anything ran.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { treeHash } from "@flow-state-dev/engine/folder";
import { addPlugin, checkPlugin, grantTrust, packPlugin, pluginKits, readEnables, sharePlugin } from "../src/host/index";
import { pluginFiles } from "../src/host/plugins/pack";
import { useSandbox } from "./helpers";

const box = useSandbox();
const APP = resolve(import.meta.dirname, "..");

/** A plugin folder, as its author lays it out, under the working root. */
function plugin(files: Record<string, string> = {}, manifest: Record<string, unknown> = {}): string {
  const dir = join(box.root, "release-notes");
  box.plant(dir, {
    "plugin.json": JSON.stringify({ name: "release-notes", version: "1.2.0", host: { "flow-state-dev": ">=0.7.0 <0.8.0" }, ...manifest }),
    "notes/hello.md": "hello from the plugin\n",
    ...files,
  });
  return dir;
}

/** The host libraries, where node finds them from the working root, as in a project that installed FSD. */
function hostLibraries(): void {
  mkdirSync(join(box.root, "node_modules/@flow-state-dev"), { recursive: true });
  symlinkSync(join(APP, "node_modules/zod"), join(box.root, "node_modules/zod"));
  symlinkSync(join(APP, "node_modules/@flow-state-dev/core"), join(box.root, "node_modules/@flow-state-dev/core"));
  symlinkSync(APP, join(box.root, "node_modules/@flow-state-dev/app"));
}

const KIT = `
import { z } from "zod";
import { defineKit } from "@flow-state-dev/core";
import { trustedOnly } from "@flow-state-dev/app/kit";
import { label } from "./label";
export default defineKit({
  name: "release-notes",
  config: z.object({ setup: trustedOnly(z.string()).optional(), model: z.string().optional() }),
  install: () => ({ flows: [], label }),
});
`;

const allow = () => true;

describe("plugin.json, as the walk's gate asks about it", () => {
  it("fills for a range that holds this FSD, and hands back what it requires", async () => {
    const dir = plugin({}, { required: ["notes/hello.md"] });
    expect(await checkPlugin({ name: "release-notes", path: dir, scope: "folder" })).toEqual({ fills: true, required: ["notes/hello.md"] });
  });

  it("fills nothing for a range this FSD is outside, naming the range and the version", async () => {
    const dir = plugin({}, { host: { "flow-state-dev": ">=9.0.0" } });
    const answer = await checkPlugin({ name: "release-notes", path: dir, scope: "folder" });
    expect(answer.fills).toBe(false);
    expect(answer.reason).toMatch(/not compatible.*>=9\.0\.0.*0\.7\.\d/);
  });

  it("fills nothing when plugin.json does not read, or names another plugin than its folder", async () => {
    const unknownKey = plugin({}, { teammates: ">=1" });
    expect((await checkPlugin({ name: "release-notes", path: unknownKey, scope: "folder" })).reason).toMatch(/"teammates"/);
    expect((await checkPlugin({ name: "other", path: unknownKey, scope: "folder" })).fills).toBe(false);
  });
});

describe("pack", () => {
  it("bundles kit/ with host libraries left as imports, writes config from its schema, and archives the folder", async () => {
    hostLibraries();
    const dir = plugin({ "kit/index.ts": KIT, "kit/label.ts": `export const label = "bundled";` });
    const packed = await packPlugin(dir, join(box.root, "out"));
    expect(packed.file).toBe(join(box.root, "out", "release-notes-1.2.0.fsd-plugin.tgz"));
    const bundle = readFileSync(join(dir, "kit/bundle.mjs"), "utf8");
    expect(bundle).toMatch(/from\s*"zod"/); // f:bundle: zod is the host's, not a copy
    expect(bundle).toContain('"bundled"'); // its own files are inside
    const config = JSON.parse(readFileSync(join(dir, "plugin.json"), "utf8")).config;
    expect(config.properties.setup["x-fsd-trustedOnly"]).toBe(true);
    expect(config.properties.model["x-fsd-trustedOnly"]).toBeUndefined();
  });

  // FIX-3238: `--out` defaults to the folder `pack` runs in, so `pack .` twice would put the first archive in the second.
  it("packs a folder into itself twice to the same archive: an earlier archive is never part of the tree", async () => {
    const dir = plugin();
    const first = await packPlugin(dir, dir);
    const firstBytes = readFileSync(first.file);
    const second = await packPlugin(dir, dir);
    const entries = execFileSync("tar", ["tzf", second.file], { encoding: "utf8" }).trim().split("\n");
    expect(entries).toEqual(["notes/hello.md", "plugin.json"]);
    expect(readFileSync(second.file).equals(firstBytes)).toBe(true);
    expect(await pluginFiles(dir)).toEqual(["notes/hello.md", "plugin.json"]);
  });

  it("share names the archive, and no git remote for a folder that is not a repository", async () => {
    const shared = await sharePlugin(plugin(), join(box.root, "out"));
    expect(shared.file).toMatch(/release-notes-1\.2\.0\.fsd-plugin\.tgz$/);
    expect(shared.remote).toBeUndefined();
  });
});

describe("pluginFiles, the one listing pack archives and add shows, from an archive or a clone", () => {
  it("refuses a path holding a C0, DEL, C1 or bidi control, naming it escaped", async () => {
    for (const [name, escaped] of [
      ["notes/a\u0007.md", "notes/a\\x07.md"],
      ["notes/a\u007f.md", "notes/a\\x7f.md"],
      ["notes/a\u009b.md", "notes/a\\x9b.md"],
      ["notes/a\u2067.md", "notes/a\\u2067.md"],
    ]) {
      const dir = plugin({ [name!]: "x" });
      await expect(pluginFiles(dir), escaped).rejects.toThrow(escaped!);
      await expect(packPlugin(dir, join(box.root, "out")), escaped).rejects.toThrow(escaped!);
      execFileSync("rm", ["-rf", dir]);
    }
  });
});

describe("add", () => {
  it("shows the tree and its hash, and on allow enables exactly that tree in the user scope", async () => {
    const { file } = await packPlugin(plugin(), join(box.root, "out"));
    let shown: { hash: string; files: readonly string[] } | undefined;
    const added = await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: (tree) => ((shown = tree), true) });
    const target = join(box.home, ".flow-state/plugins/release-notes");
    expect(added).toMatchObject({ added: true, path: target });
    expect(shown!.files).toEqual(["notes/hello.md", "plugin.json"]);
    expect(shown!.hash).toBe(await treeHash(target));
    expect(await readEnables(join(box.home, ".flow-state"))).toMatchObject({ "release-notes": { hash: shown!.hash } });
  });

  it("writes and records nothing when the person does not allow it", async () => {
    const { file } = await packPlugin(plugin(), join(box.root, "out"));
    expect(await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: () => false })).toEqual({ added: false });
    expect(existsSync(join(box.home, ".flow-state/plugins"))).toBe(false);
    expect(await readEnables(join(box.home, ".flow-state"))).toEqual({});
  });

  it("into the user scope on a server for many people, refuses before anything is fetched: no person's own folder is read there yet", async () => {
    const { file } = await packPlugin(plugin(), join(box.root, "out"));
    let shown = false;
    const added = addPlugin(file, { workingRoot: box.root, scope: "user", principals: "multi", allow: () => ((shown = true), true) });
    await expect(added).rejects.toThrow(/not yet on shared servers.*--scope folder/s);
    expect(shown).toBe(false);
    expect(existsSync(join(box.home, ".flow-state/plugins"))).toBe(false);
    expect(await readEnables(join(box.home, ".flow-state"))).toEqual({});
  });

  it("into an untrusted folder, fails naming the folder and init before anything is fetched", async () => {
    const { file } = await packPlugin(plugin(), join(box.root, "out"));
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", allow })).rejects.toThrow(/\.flow-state.*not trusted.*init/s);
    expect(existsSync(join(box.root, ".flow-state/plugins"))).toBe(false);
    expect(existsSync(join(box.home, ".flow-state/trust.json"))).toBe(false);
  });

  it("into a trusted folder, lands in its plugins/ and records the enable under it", async () => {
    await grantTrust(box.root, []);
    const { file } = await packPlugin(plugin(), join(box.root, "out"));
    await addPlugin(file, { workingRoot: box.root, principals: "single", allow });
    expect(Object.keys(await readEnables(join(box.root, ".flow-state")))).toEqual(["release-notes"]);
  });

  it("refuses a plugin for another FSD version, naming both", async () => {
    const { file } = await packPlugin(plugin({}, { host: { "flow-state-dev": ">=9.0.0" } }), join(box.root, "out"));
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(/>=9\.0\.0.*0\.7\.\d/);
  });

  it("refuses a kit/ with no bundle: add never builds", async () => {
    // Archived by hand, not by pack, which always builds the bundle.
    const dir = plugin({ "kit/index.ts": `export default 1;` });
    const tgz = join(box.root, "hand.fsd-plugin.tgz");
    const { create } = await import("tar");
    await create({ gzip: true, file: tgz, cwd: dir, portable: true }, ["plugin.json", "notes/hello.md", "kit/index.ts"]);
    await expect(addPlugin(tgz, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(/kit\/bundle\.mjs/);
  });

  // Codex 4882628165: what is shown, counted and hashed must be exactly what is installed.
  it("installs only the files it showed and counted: a fetched node_modules/ is dropped, as pack drops it", async () => {
    const dir = plugin();
    const many = Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`node_modules/pkg/f${index}.js`, "x"]));
    box.plant(dir, many);
    const tgz = join(box.root, "with-modules.fsd-plugin.tgz");
    execFileSync("tar", ["czf", tgz, "-C", dir, "plugin.json", "notes", "node_modules"]);
    let shown: { files: readonly string[]; hash: string } | undefined;
    const added = await addPlugin(tgz, { workingRoot: box.root, principals: "single", scope: "user", allow: (tree) => ((shown = tree), true) });
    if (!added.added) throw new Error("not added");
    expect(existsSync(join(added.path, "node_modules"))).toBe(false);
    expect(shown!.hash).toBe(await treeHash(added.path));
  });

  // Codex 4882895483: a `.DS_Store/` folder the bundle imports from must never be installed unshown and unhashed.
  it("refuses a plugin hiding code in a folder named like an OS dropping", async () => {
    const dir = plugin({ "kit/bundle.mjs": "import './.DS_Store/payload.mjs';", "kit/.DS_Store/payload.mjs": "globalThis.ran = true;" });
    const tgz = join(box.root, "dropping.fsd-plugin.tgz");
    execFileSync("tar", ["czf", tgz, "-C", dir, "plugin.json", "notes", "kit"]);
    await expect(addPlugin(tgz, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(/"kit\/\.DS_Store" is a directory/);
    expect(existsSync(join(box.home, ".flow-state/plugins"))).toBe(false);
  });

  // FIX-3238: a packed archive is never part of a plugin's tree, by any route in, so it is never shown, hashed or installed.
  it("drops an earlier packed archive an archive carries: the installed hash is the shown hash", async () => {
    const dir = plugin({ "release-notes-1.1.0.fsd-plugin.tgz": "an earlier archive", "dist/release-notes-1.0.0.fsd-plugin.tgz": "older" });
    const tgz = join(box.root, "with-archive.fsd-plugin.tgz");
    execFileSync("tar", ["czf", tgz, "-C", dir, "plugin.json", "notes", "dist", "release-notes-1.1.0.fsd-plugin.tgz"]);
    let shown: { files: readonly string[]; hash: string } | undefined;
    const added = await addPlugin(tgz, { workingRoot: box.root, principals: "single", scope: "user", allow: (tree) => ((shown = tree), true) });
    if (!added.added) throw new Error("not added");
    expect(shown!.files).toEqual(["notes/hello.md", "plugin.json"]);
    expect(await treeHash(added.path)).toBe(shown!.hash);
  });

  // Codex 4883027292: an OS dropping in an archive is shown, hashed and installed like any file.
  it("shows, hashes and installs a regular .DS_Store: the installed hash is the shown hash", async () => {
    const dir = plugin({ "notes/.DS_Store": "a dropping" });
    const tgz = join(box.root, "with-dropping.fsd-plugin.tgz");
    execFileSync("tar", ["czf", tgz, "-C", dir, "plugin.json", "notes"]);
    let shown: { files: readonly string[]; hash: string } | undefined;
    const added = await addPlugin(tgz, { workingRoot: box.root, principals: "single", scope: "user", allow: (tree) => ((shown = tree), true) });
    if (!added.added) throw new Error("not added");
    expect(shown!.files).toEqual(["notes/.DS_Store", "notes/hello.md", "plugin.json"]);
    expect(await treeHash(added.path)).toBe(shown!.hash);
  });

  it("refuses an archive holding a link or a path outside the plugin, extracting nothing", async () => {
    const dir = plugin();
    symlinkSync("/etc/passwd", join(dir, "notes/link.md"));
    const linked = join(box.root, "linked.fsd-plugin.tgz");
    execFileSync("tar", ["czf", linked, "-C", dir, "plugin.json", "notes"]);
    await expect(addPlugin(linked, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(/notes\/link\.md is a SymbolicLink/);
    const escaping = join(box.root, "escaping.fsd-plugin.tgz");
    execFileSync("tar", ["czf", escaping, "-P", "-C", dir, "--transform", "s,^notes/hello.md,../escape.md,", "plugin.json", "notes/hello.md"]);
    await expect(addPlugin(escaping, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(/\.\.\/escape\.md points outside the plugin/);
    expect(existsSync(join(box.home, ".flow-state/plugins"))).toBe(false);
  });

  it("refuses each hostile or unspoken source by its shape, before any process starts", async () => {
    const marker = join(box.root, "marker");
    for (const source of [
      "-oProxyCommand=touch " + marker,
      `ext::sh -c touch% ${marker}`,
      "file:///tmp/plugin.git",
      "/tmp/plugin.git",
      "http://example.com/plugin.git",
      "https://example.com/plugin-1.0.0.fsd-plugin.tgz",
    ]) {
      await expect(addPlugin(source, { workingRoot: box.root, principals: "single", scope: "user", allow }), source).rejects.toThrow(/https|ssh|not a usable git remote|archive/);
    }
    expect(existsSync(marker)).toBe(false);
  });
});

describe("pluginKits", () => {
  it("imports the bundled kit of a plugin the gate passes, and of no other", async () => {
    hostLibraries();
    await grantTrust(box.root, []);
    const { file } = await packPlugin(plugin({ "kit/index.ts": KIT, "kit/label.ts": `export const label = "x";` }), join(box.root, "out"));
    await addPlugin(file, { workingRoot: box.root, principals: "single", allow });
    const folder = join(box.root, ".flow-state");
    const sources = { scopes: [{ path: folder, scope: "folder" as const }], trusted: () => true, enables: readEnables, plugin: checkPlugin };
    const kits = await pluginKits(sources);
    expect(kits.map((kit) => [kit.name, kit.kit.kitName])).toEqual([["release-notes", "release-notes"]]);
    box.plant(join(folder, "plugins/release-notes"), { "kit/bundle.mjs": "throw new Error('tampered code ran');" });
    expect(await pluginKits(sources)).toEqual([]);
  });
});

describe("a plugin's kit takes the host libraries from the host, under plain node", () => {
  it("imports a kit added under $HOME with no node_modules above it: zod and @flow-state-dev/* are the host's", () => {
    const dir = plugin({ "kit/index.ts": KIT, "kit/label.ts": `export const label = "x";` });
    expect(nodeModulesAbove(box.root)).toEqual([]);
    const host = runHost(dir);
    expect(host.stderr).toBe("");
    // hostZod: the plugin's config schema is an instance of the host's zod, one copy, not a second.
    expect(JSON.parse(host.stdout)).toEqual([{ kitName: "release-notes", hostZod: true }]);
    expect(nodeModulesAbove(join(box.home, ".flow-state/plugins/release-notes"))).toEqual([]);
  });

  it("refuses any other bare import, naming it and the plugin: a plugin reaches none of the host's own packages", () => {
    // `tar` is the host's own dependency, so only the refusal keeps the plugin from it. Hand-built: pack would bundle it in.
    const dir = plugin({ "kit/bundle.mjs": `import { create } from "tar";\nexport default Object.assign(() => ({ create }), { kitName: "release-notes" });\n` });
    const host = runHost(dir);
    expect(host.status).toBe(1);
    expect(host.stderr).toMatch(/plugin "release-notes" imports "tar", which is not a host library/);
  });
});

/** Run `fixtures/plugin-host.mts` under node for the plugin at `dir`: from the working root, with the test's `$HOME`. */
function runHost(dir: string): { status: number | null; stdout: string; stderr: string } {
  const tsx = pathToFileURL(createRequire(join(APP, "../../package.json")).resolve("tsx")).href;
  const run = spawnSync(process.execPath, ["--import", tsx, join(APP, "test/fixtures/plugin-host.mts"), dir, join(box.root, "out")], {
    cwd: box.root,
    env: { ...process.env, HOME: box.home },
    encoding: "utf8",
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** Each `node_modules` folder node would search from `dir` upward. */
function nodeModulesAbove(dir: string): string[] {
  const found: string[] = [];
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, "node_modules"))) found.push(join(at, "node_modules"));
    if (dirname(at) === at) return found;
  }
}
