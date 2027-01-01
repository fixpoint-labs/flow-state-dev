// FIX-3173: a plugin is a folder with a `package.json` (FIX-3337 D1); `pack` bundles its kit
// and archives it, and `add` enables exactly the tree it showed, in a scope it
// may write, from a source it judged before anything ran.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { treeHash } from "@flow-state-dev/engine/folder";
import { listPlugins } from "../src/admin/plugins";
import { addPlugin, checkPlugin, disablePlugin, enablePlugin, grantTrust, packPlugin, pluginIcons, pluginKits, readEnables, sharePlugin } from "../src/host/index";
import { pluginFiles } from "../src/host/plugins/pack";
import { clone } from "../src/host/plugins/fetch-tree";
import { useSandbox } from "./helpers";

// FIX-3237: a fault injected into one step of add's replace, by the destination it writes to.
const fault = vi.hoisted(() => ({ copyFile: undefined as ((dest: string) => boolean) | undefined, rename: undefined as ((dest: string) => boolean) | undefined }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const disk = (dest: unknown) => Object.assign(new Error(`ENOSPC: no space left on device, ${String(dest)}`), { code: "ENOSPC" });
  return {
    ...actual,
    copyFile: async (...args: Parameters<typeof actual.copyFile>) => {
      if (fault.copyFile?.(String(args[1]))) throw disk(args[1]);
      return actual.copyFile(...args);
    },
    rename: async (...args: Parameters<typeof actual.rename>) => {
      if (fault.rename?.(String(args[1]))) throw disk(args[1]);
      return actual.rename(...args);
    },
  };
});
afterEach(() => {
  fault.copyFile = undefined;
  fault.rename = undefined;
});

const box = useSandbox();
const APP = resolve(import.meta.dirname, "..");

/** The version of the `@flow-state-dev/<name>` this host has installed: what a range is judged against, so a release never dates these tests. */
const installedVersion = (name: string): string => (JSON.parse(readFileSync(join(APP, "node_modules/@flow-state-dev", name, "package.json"), "utf8")) as { version: string }).version;

/** A plugin folder, as its author lays it out, under the working root: `pkg` overrides its `package.json`'s top-level keys. */
function plugin(files: Record<string, string> = {}, pkg: Record<string, unknown> = {}): string {
  const dir = join(box.root, "release-notes");
  box.plant(dir, {
    "package.json": JSON.stringify({ name: "release-notes", version: "1.2.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {}, ...pkg }),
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

describe("package.json, as the walk's gate asks about it", () => {
  it("fills for a range that holds this FSD, and hands back what flowState requires", async () => {
    const dir = plugin({}, { peerDependencies: { "@flow-state-dev/core": `>=${installedVersion("core")} <9.0.0` }, flowState: { required: ["notes/hello.md"] } });
    expect(await checkPlugin({ name: "release-notes", path: dir, scope: "folder" })).toEqual({ fills: true, required: ["notes/hello.md"], needs: [] });
  });

  it("fills nothing for a range this FSD is outside, naming the range and the version", async () => {
    const dir = plugin({}, { peerDependencies: { "@flow-state-dev/core": ">=9.0.0" } });
    const answer = await checkPlugin({ name: "release-notes", path: dir, scope: "folder" });
    expect(answer.fills).toBe(false);
    expect(answer.reason).toContain(`not compatible: plugin "release-notes" runs on flow-state-dev >=9.0.0, and this is ${installedVersion("core")}`);
  });

  // FIX-3337 "Host kits": a peer on another @flow-state-dev/* package is the host's, checked against the version installed.
  it("checks a peer on another @flow-state-dev/* package against the host's installed version, and refuses one the host doesn't ship", async () => {
    const core = { "@flow-state-dev/core": ">=0.0.0" };
    const holds = plugin({}, { peerDependencies: { ...core, "@flow-state-dev/engine": `>=${installedVersion("engine")} <9.0.0` } });
    expect((await checkPlugin({ name: "release-notes", path: holds, scope: "folder" })).fills).toBe(true);
    const outside = plugin({}, { peerDependencies: { ...core, "@flow-state-dev/engine": ">=9.0.0" } });
    expect((await checkPlugin({ name: "release-notes", path: outside, scope: "folder" })).reason).toContain(`not compatible: plugin "release-notes" needs @flow-state-dev/engine >=9.0.0, and this host has ${installedVersion("engine")}`);
    const absent = plugin({}, { peerDependencies: { ...core, "@flow-state-dev/not-shipped": "*" } });
    expect((await checkPlugin({ name: "release-notes", path: absent, scope: "folder" })).reason).toMatch(/plugin "release-notes" needs @flow-state-dev\/not-shipped, which this host doesn't ship/);
  });

  // FIX-3337 "Version choice": the host range is npm's grammar, as an author writes any peer range.
  it("reads the host range as npm does: a caret range holds this FSD, and a caret on another minor doesn't", async () => {
    const holds = plugin({}, { peerDependencies: { "@flow-state-dev/core": `^${installedVersion("core")} || ^9.0.0` } });
    expect((await checkPlugin({ name: "release-notes", path: holds, scope: "folder" })).fills).toBe(true);
    const outside = plugin({}, { peerDependencies: { "@flow-state-dev/core": "^0.6.0" } });
    expect((await checkPlugin({ name: "release-notes", path: outside, scope: "folder" })).reason).toContain(`not compatible: plugin "release-notes" runs on flow-state-dev ^0.6.0, and this is ${installedVersion("core")}`);
  });

  it("reads package.json as npm's own file: its other keys and peer dependencies are the author's", async () => {
    const dir = plugin({}, {
      scripts: { test: "vitest run" },
      files: ["notes"],
      devDependencies: { vitest: "^4.0.0" },
      peerDependencies: { "@flow-state-dev/core": ">=0.0.0", tally: "^2.1.0" },
      type: "module",
      license: "MIT",
    });
    expect((await checkPlugin({ name: "release-notes", path: dir, scope: "folder" })).fills).toBe(true);
  });

  it("fills nothing for a flowState key FSD doesn't read, naming it, or a name other than its folder's", async () => {
    const unknownKey = plugin({}, { flowState: { workstation: ">=1" } });
    expect((await checkPlugin({ name: "release-notes", path: unknownKey, scope: "folder" })).reason).toMatch(/"workstation" is not a flowState key/);
    expect((await checkPlugin({ name: "other", path: plugin() , scope: "folder" })).reason).toMatch(/names "release-notes", not its folder's "other"/);
  });

  // FIX-3508: the app groups plugins by category, so a misspelled one is refused rather than filed under Other.
  it.each([
    ["one the app knows", "connectors", undefined],
    ["none", undefined, undefined],
    ["one it doesn't", "conectors", /category/],
  ])("reads the category a plugin names: %s", async (_what, category, refusal) => {
    const answer = await checkPlugin({ name: "release-notes", path: plugin({}, { flowState: { ...(category === undefined ? {} : { category }) } }), scope: "folder" });
    if (refusal === undefined) expect(answer.fills).toBe(true);
    else expect(answer).toMatchObject({ fills: false, reason: expect.stringMatching(refusal) });
  });

  // FIX-3266: a plugin has the person paste a key into a labelled box, so the variable it names must be a key's.
  it.each([
    ["a key by its own name", [{ name: "NOTES_API_KEY", title: "Notes", sentTo: "https://api.notes.example/v1" }, { name: "NOTES_TOKEN" }], undefined],
    ["a variable that isn't a key", [{ name: "WORKSTATION_CHECKS" }], /ends in _KEY, _TOKEN or _SECRET/],
    ["one no key file may set", [{ name: "GIT_TOKEN" }], /no key file may set this variable/],
    ["the secret a host's schedule is let in with", [{ name: "CRON_SECRET" }], /the host uses this variable for itself/],
    ["the secret a host's pushes are let in with", [{ name: "FSD_PUSH_SECRET" }], /the host uses this variable for itself/],
    ["a title that reorders the line it is shown in", [{ name: "NOTES_API_KEY", title: "Notes\u202eIAnepO" }], /no control or invisible characters/],
    ["a title that starts a line of its own", [{ name: "NOTES_API_KEY", title: "Notes\nOpenAI" }], /no control or invisible characters/],
    ["the same key twice", [{ name: "NOTES_API_KEY" }, { name: "NOTES_API_KEY" }], /a key is named once/],
    ["an address that isn't https", [{ name: "NOTES_API_KEY", sentTo: "http://api.notes.example" }], /sent to an https address/],
    ["a value beside the name", [{ name: "NOTES_API_KEY", value: "abc" }], /value/],
  ])("reads the keys a plugin asks for: %s", async (_what, keys, refusal) => {
    const answer = await checkPlugin({ name: "release-notes", path: plugin({}, { flowState: { keys } }), scope: "folder" });
    if (refusal === undefined) expect(answer.fills).toBe(true);
    else expect(answer).toMatchObject({ fills: false, reason: expect.stringMatching(refusal) });
  });
});

// FIX-3337 D1: a plugin.json is refused by name, never read as a fallback (pre-1.0, BP-034).
describe("a folder still on plugin.json", () => {
  it("fills nothing, naming plugin.json and where its fields go, even beside a package.json that would read", async () => {
    const dir = plugin({ "plugin.json": JSON.stringify({ name: "release-notes", version: "1.2.0", host: { "flow-state-dev": ">=0.0.0" } }) });
    const answer = await checkPlugin({ name: "release-notes", path: dir, scope: "folder" });
    expect(answer.fills).toBe(false);
    expect(answer.reason).toMatch(/plugin\.json.*package\.json.*flowState.*pack/s);
  });

  it("fills nothing with plugin.json alone: no package.json is made up from it", async () => {
    const dir = join(box.root, "old");
    box.plant(dir, { "plugin.json": JSON.stringify({ name: "old", version: "1.0.0", host: { "flow-state-dev": ">=0.0.0" } }) });
    expect((await checkPlugin({ name: "old", path: dir, scope: "folder" })).reason).toMatch(/plugin\.json.*flowState/s);
  });
});

// FIX-3337: a plugin dependency is a peer dependency that isn't a host package; the gate's answer names each.
describe("package.json's plugin dependencies, as the gate's answer names them", () => {
  it("names each peer that is not a host package, with how it was written, and no @flow-state-dev/* package", async () => {
    const dir = plugin({}, {
      peerDependencies: {
        "@flow-state-dev/core": ">=0.0.0",
        "@flow-state-dev/engine": "*",
        tally: "^2.1.0",
        board: "git+https://github.com/acme/board.git#v1",
        base: "file:../base",
      },
    });
    expect((await checkPlugin({ name: "release-notes", path: dir, scope: "folder" })).needs).toEqual([
      { name: "tally", from: "^2.1.0" },
      { name: "board", from: "git+https://github.com/acme/board.git#v1" },
      { name: "base", from: "file:../base" },
    ]);
  });

  it("fills nothing for a scoped plugin dependency, naming it: a plugin's name is never scoped", async () => {
    const dir = plugin({}, { peerDependencies: { "@flow-state-dev/core": ">=0.0.0", "@acme/tally": "^2.1.0" } });
    expect((await checkPlugin({ name: "release-notes", path: dir, scope: "folder" })).reason).toMatch(/"@acme\/tally" can't name a plugin/);
  });
});

describe("a package.json that isn't a plugin's", () => {
  it("fills nothing without a flowState key, saying a plugin's package.json has one", async () => {
    const dir = plugin({}, { flowState: undefined });
    expect((await checkPlugin({ name: "release-notes", path: dir, scope: "folder" })).reason).toMatch(/no "flowState" key.*not a plugin/s);
  });

  it("fills nothing without a host range in peerDependencies, naming @flow-state-dev/core", async () => {
    const dir = plugin({}, { peerDependencies: { tally: "^2.1.0" } });
    expect((await checkPlugin({ name: "release-notes", path: dir, scope: "folder" })).reason).toMatch(/peerDependencies.*@flow-state-dev\/core/);
  });

  it("fills nothing for a scoped package name, naming it", async () => {
    const dir = plugin({}, { name: "@acme/release-notes" });
    expect((await checkPlugin({ name: "release-notes", path: dir, scope: "folder" })).reason).toMatch(/"@acme\/release-notes" can't name a plugin/);
  });
});

describe("pack", () => {
  it("bundles kit/ with host libraries left as imports, writes config from its schema, and archives the folder", async () => {
    hostLibraries();
    const dir = plugin({ "kit/index.ts": KIT, "kit/label.ts": `export const label = "bundled";` });
    const packed = await packPlugin(dir, join(box.root, "out"));
    expect(packed.file).toBe(join(box.root, "out", "release-notes-1.2.0.fsd-plugin"));
    const bundle = readFileSync(join(dir, "kit/bundle.mjs"), "utf8");
    expect(bundle).toMatch(/from\s*"zod"/); // f:bundle: zod is the host's, not a copy
    expect(bundle).toContain('"bundled"'); // its own files are inside
    const config = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).flowState.config;
    expect(config.properties.setup["x-fsd-trustedOnly"]).toBe(true);
    expect(config.properties.model["x-fsd-trustedOnly"]).toBeUndefined();
  });

  // esbuild names a kit's default export from the path it was given, so a folder under a linked parent (macOS's /var) packed to other bytes than the same folder by its real path.
  it("packs a folder under a linked parent to the same bundle as by its real path", async () => {
    hostLibraries();
    const dir = plugin({ "kit/index.ts": KIT, "kit/label.ts": `export const label = "bundled";` });
    await packPlugin(dir, join(box.root, "out"));
    const byRealPath = readFileSync(join(dir, "kit/bundle.mjs"), "utf8");
    const parent = join(box.root, "linked-parent");
    symlinkSync(dirname(dir), parent);
    await packPlugin(join(parent, basename(dir)), join(box.root, "out"));
    expect(readFileSync(join(dir, "kit/bundle.mjs"), "utf8")).toBe(byRealPath);
  });

  // FIX-3337 "One module instance": a plugin dependency is the installed plugin's kit, so pack never bundles a copy of it.
  it("leaves an import of a plugin dependency an import, never a bundled copy, and loads the kit against the author's installed one", async () => {
    hostLibraries();
    const kit = `import tally from "tally";\nimport { defineKit } from "@flow-state-dev/core";\nexport default defineKit({ name: "release-notes", requires: [tally], install: () => ({ flows: [], tally: tally.kitName }) });\n`;
    const dir = plugin({ "kit/index.ts": kit }, { peerDependencies: { "@flow-state-dev/core": ">=0.0.0", tally: "^2.1.0" } });
    // tally in plugin form, where the author's npm install put it.
    box.plant(join(dir, "node_modules/tally"), {
      "package.json": JSON.stringify({ name: "tally", version: "2.1.3", type: "module", exports: { ".": "./kit/bundle.mjs" }, flowState: {} }),
      // Its built kit, as pack wrote it for tally's own author; no host import, so vitest's runner loads it as is.
      "kit/bundle.mjs": `export default Object.assign(() => ({ kitName: "tally" }), { kitName: "tally", marker: "TALLY_SOURCE_MARKER" });\n`,
    });
    await packPlugin(dir, join(box.root, "out"));
    const bundle = readFileSync(join(dir, "kit/bundle.mjs"), "utf8");
    expect(bundle).toMatch(/from\s*"tally"/);
    expect(bundle).not.toContain("TALLY_SOURCE_MARKER");
  });

  // FIX-3337: a plugin dependency that needs a plugin of its own (tally needs board) is read the way the start reads it.
  it("loads the kit against a plugin dependency that needs another, each resolved from where the author's npm install put it", () => {
    hostLibraries();
    const kit = `import tally from "tally";\nimport { defineKit } from "@flow-state-dev/core";\nexport default defineKit({ name: "release-notes", requires: [tally], install: () => ({ flows: [] }) });\n`;
    const dir = plugin({ "kit/index.ts": kit }, { peerDependencies: { "@flow-state-dev/core": ">=0.0.0", tally: "^2.1.0" } });
    const kitOf = (name: string, imports: string, requires: string) => `${imports}export default Object.assign(() => ({ kitName: "${name}" }), { kitName: "${name}", slots: {}, requires: [${requires}] });\n`;
    // As npm installs peers: flat, beside the plugin, each in plugin form.
    box.plant(join(dir, "node_modules/tally"), {
      "package.json": JSON.stringify({ name: "tally", version: "2.1.3", type: "module", exports: { ".": "./kit/bundle.mjs" }, peerDependencies: { "@flow-state-dev/core": ">=0.0.0", board: "^1.0.0" }, flowState: {} }),
      "kit/bundle.mjs": kitOf("tally", `import board from "board";\n`, "board"),
    });
    box.plant(join(dir, "node_modules/board"), {
      "package.json": JSON.stringify({ name: "board", version: "1.0.0", type: "module", exports: { ".": "./kit/bundle.mjs" }, peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }),
      "kit/bundle.mjs": kitOf("board", "", ""),
    });
    const packed = runPack(dir);
    expect(packed.stderr).toBe("");
    expect(JSON.parse(packed.stdout)).toEqual({ name: "release-notes" });
  });

  // FIX-3337 "peerDependencies and requires agree, both ways", through one rule: a plugin's kit is named after the plugin.
  describe("checks the kit against package.json", () => {
    /** A release-notes plugin whose kit is `kit`, needing `peers`, with tally's kit where the author's npm install put it. */
    function withTally(kit: string, peers: Record<string, string>): string {
      hostLibraries();
      const dir = plugin({ "kit/index.ts": kit }, { peerDependencies: { "@flow-state-dev/core": ">=0.0.0", ...peers } });
      box.plant(join(dir, "node_modules/tally"), {
        "package.json": JSON.stringify({ name: "tally", version: "2.1.3", type: "module", exports: { ".": "./kit/bundle.mjs" }, flowState: {} }),
        "kit/bundle.mjs": `export default Object.assign(() => ({ kitName: "tally" }), { kitName: "tally", slots: {}, requires: [] });\n`,
      });
      return dir;
    }
    const kitOf = (name: string, requires: string) => `${requires}import { defineKit } from "@flow-state-dev/core";\nexport default defineKit({ name: "${name}", requires: [${requires === "" ? "" : "tally"}], install: () => ({ flows: [] }) });\n`;

    it("refuses a kit not named after its plugin", async () => {
      await expect(packPlugin(withTally(kitOf("notes", ""), {}), join(box.root, "out"))).rejects.toThrow(/the kit is named "notes", not "release-notes": a plugin's kit is named after the plugin/);
    });

    it("refuses a plugin dependency that carries a kit the plugin's kit doesn't require", async () => {
      await expect(packPlugin(withTally(kitOf("release-notes", ""), { tally: "^2.1.0" }), join(box.root, "out"))).rejects.toThrow(/peerDependencies names plugin "tally", whose kit the plugin's kit doesn't require/);
    });

    it("refuses a kit requires entry no peer dependency provides", async () => {
      await expect(packPlugin(withTally(kitOf("release-notes", `import tally from "tally";\n`), {}), join(box.root, "out"))).rejects.toThrow(/the kit requires kit "tally", and no peer dependency provides it/);
    });

    it("packs a kit that requires each plugin dependency's kit, by its plugin's name", async () => {
      await expect(packPlugin(withTally(kitOf("release-notes", `import tally from "tally";\n`), { tally: "^2.1.0" }), join(box.root, "out"))).resolves.toMatchObject({ name: "release-notes" });
    });
  });

  // FIX-3337 D3: a library installs with npm at Add, so pack leaves it an import and loads the kit against the author's copy.
  it("leaves an import of a library an import, never a bundled copy, a subpath included", async () => {
    hostLibraries();
    const kit = `import stamp from "stamp";\nimport { part } from "stamp/part.mjs";\nimport { defineKit } from "@flow-state-dev/core";\nexport default defineKit({ name: "release-notes", install: () => ({ flows: [], stamp: stamp + part }) });\n`;
    const dependencies = { stamp: "^1.0.0" };
    const dir = plugin({ "kit/index.ts": kit }, { dependencies });
    box.plant(dir, {
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: { "": { name: "release-notes", dependencies }, "node_modules/stamp": { version: "1.0.0", resolved: "https://registry.npmjs.org/stamp/-/stamp-1.0.0.tgz", integrity: "sha512-AAAA" } },
      }),
    });
    box.plant(join(dir, "node_modules/stamp"), {
      "package.json": JSON.stringify({ name: "stamp", version: "1.0.0", type: "module", exports: { ".": "./index.mjs", "./part.mjs": "./part.mjs" } }),
      "index.mjs": `export default "STAMP_SOURCE_MARKER";\n`,
      "part.mjs": `export const part = "PART_SOURCE_MARKER";\n`,
    });
    const { file } = await packPlugin(dir, join(box.root, "out"));
    const bundle = readFileSync(join(dir, "kit/bundle.mjs"), "utf8");
    expect(bundle).toMatch(/from\s*"stamp"/);
    expect(bundle).toMatch(/from\s*"stamp\/part\.mjs"/);
    expect(bundle).not.toContain("STAMP_SOURCE_MARKER");
    // Its lockfile ships; its node_modules never does.
    const entries = execFileSync("tar", ["tzf", file], { encoding: "utf8" }).trim().split("\n");
    expect(entries).toContain("package-lock.json");
    expect(entries.some((entry) => entry.startsWith("node_modules"))).toBe(false);
  });

  // FIX-3238: `--out` defaults to the folder `pack` runs in, so `pack .` twice would put the first archive in the second.
  it("packs a folder into itself twice to the same archive: an earlier archive is never part of the tree", async () => {
    const dir = plugin();
    const first = await packPlugin(dir, dir);
    const firstBytes = readFileSync(first.file);
    const second = await packPlugin(dir, dir);
    const entries = execFileSync("tar", ["tzf", second.file], { encoding: "utf8" }).trim().split("\n");
    expect(entries).toEqual(["notes/hello.md", "package.json"]);
    expect(readFileSync(second.file).equals(firstBytes)).toBe(true);
    expect(await pluginFiles(dir)).toEqual(["notes/hello.md", "package.json"]);
  });

  // FIX-3337 D1: an author's source folder still on plugin.json is moved, once, by pack; the start never reads it.
  it("moves a source folder's plugin.json into its package.json, keeping the author's npm keys, and says so", async () => {
    const dir = join(box.root, "release-notes");
    box.plant(dir, {
      "plugin.json": JSON.stringify({
        name: "release-notes",
        version: "1.2.0",
        description: "Notes for each release",
        host: { "flow-state-dev": ">=0.0.0" },
        required: ["notes/hello.md"],
      }),
      "package.json": JSON.stringify({ name: "old-name", scripts: { test: "vitest run" }, peerDependencies: { base: "file:../base" } }),
      "notes/hello.md": "hello\n",
    });
    const packed = await packPlugin(dir, join(box.root, "out"));
    expect(existsSync(join(dir, "plugin.json"))).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))).toEqual({
      name: "release-notes",
      version: "1.2.0",
      description: "Notes for each release",
      scripts: { test: "vitest run" },
      peerDependencies: { base: "file:../base", "@flow-state-dev/core": ">=0.0.0" },
      flowState: { required: ["notes/hello.md"] },
    });
    expect(packed.moved).toMatch(/plugin\.json.*package\.json/);
    expect(execFileSync("tar", ["tzf", packed.file], { encoding: "utf8" }).trim().split("\n")).toEqual(["notes/hello.md", "package.json"]);
    // The archive is a plugin the start reads: added, its tree fills.
    const added = await addPlugin(packed.file, { workingRoot: box.root, principals: "single", scope: "user", allow });
    expect(await checkPlugin({ name: "release-notes", path: (added as { path: string }).path, scope: "user" })).toEqual({ fills: true, required: ["notes/hello.md"], needs: [{ name: "base", from: "file:../base" }] });
  });

  it("moves a plugin.json with no package.json beside it into a new one", async () => {
    const dir = join(box.root, "release-notes");
    box.plant(dir, { "plugin.json": JSON.stringify({ name: "release-notes", version: "1.2.0", host: { "flow-state-dev": ">=0.0.0" } }) });
    await packPlugin(dir, join(box.root, "out"));
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))).toEqual({
      name: "release-notes",
      version: "1.2.0",
      peerDependencies: { "@flow-state-dev/core": ">=0.0.0" },
      flowState: {},
    });
  });

  // FIX-3337 "What a plugin ships": package.json → files is npm's own field, so a plugin ships what npm would.
  it("archives only what package.json's files names, its package.json always, and never node_modules", async () => {
    const dir = plugin(
      { "test/notes.test.ts": "test", "docs/a.md": "a", "docs/b.txt": "b", "node_modules/stamp/index.js": "x" },
      { files: ["notes", "docs/*.md", "node_modules"] },
    );
    const packed = await packPlugin(dir, join(box.root, "out"));
    expect(execFileSync("tar", ["tzf", packed.file], { encoding: "utf8" }).trim().split("\n")).toEqual(["docs/a.md", "notes/hello.md", "package.json"]);
  });

  it("refuses a flowState.required file that files would leave out, naming it, and writes no archive", async () => {
    const dir = plugin({ "workers/a/WORKER.md": "a" }, { files: ["notes"], flowState: { required: ["notes/hello.md", "workers/a/WORKER.md"] } });
    await expect(packPlugin(dir, join(box.root, "out"))).rejects.toThrow(/"workers\/a\/WORKER\.md".*flowState\.required.*files/);
    expect(existsSync(join(box.root, "out"))).toBe(false);
  });

  // FIX-3368: the author hears about a bad icon, since a page only falls back to its own mark.
  it.each([
    ["missing", "icon.svg", undefined, /"icon\.svg" is flowState\.icon.*no such file/],
    ["past 32 KB", "icon.svg", `<svg xmlns="http://www.w3.org/2000/svg">${" ".repeat(33 * 1024)}</svg>`, /"icon\.svg".*34 KB.*at most 32 KB/],
    ["of another type", "icon.gif", "GIF89a", /"icon\.gif".*\.svg or a \.png/],
    ["not the PNG its name says", "icon.png", "<svg></svg>", /"icon\.png".*isn't a PNG/],
    ["an SVG a browser won't draw as an image", "icon.svg", "<svg></svg>", /"icon\.svg".*xmlns/],
    ["in a hidden folder", ".art/icon.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>', /"\.art\/icon\.svg".*path in the plugin/],
    ["outside the plugin", "../icon.svg", undefined, /"\.\.\/icon\.svg".*path in the plugin/],
  ])("refuses an icon that is %s, naming it, and writes no archive", async (_why, icon, content, message) => {
    const dir = plugin(content === undefined ? {} : { [icon]: content }, { flowState: { icon } });
    await expect(packPlugin(dir, join(box.root, "out"))).rejects.toThrow(message);
    expect(existsSync(join(box.root, "out"))).toBe(false);
  });

  it("packs the icon, and refuses one that files would leave out", async () => {
    const icon = { "art/icon.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>' };
    // A name with `./` isn't how the archive lists it.
    await expect(packPlugin(plugin(icon, { flowState: { icon: "./art/icon.svg" } }), join(box.root, "out"))).rejects.toThrow(/path in the plugin/);
    await expect(packPlugin(plugin(icon, { files: ["notes"], flowState: { icon: "art/icon.svg" } }), join(box.root, "out"))).rejects.toThrow(/"art\/icon\.svg" is flowState\.icon.*"files" leaves it out/);
    const packed = await packPlugin(plugin(icon, { flowState: { icon: "art/icon.svg" } }), join(box.root, "out"));
    expect(execFileSync("tar", ["tzf", packed.file], { encoding: "utf8" })).toContain("art/icon.svg");
  });

  // Pack moves plugin.json before it lists the folder; a link there must not write or read outside it.
  it("refuses a package.json that is a link before the move writes through it, and leaves the target as it was", async () => {
    const dir = plugin({ "plugin.json": JSON.stringify({ name: "release-notes", version: "1.2.0", host: { "flow-state-dev": ">=0.0.0" } }) });
    const outside = join(box.root, "outside.json");
    writeFileSync(outside, '{"keep":true}');
    rmSync(join(dir, "package.json"));
    symlinkSync(outside, join(dir, "package.json"));
    await expect(packPlugin(dir, join(box.root, "out"))).rejects.toThrow(/package\.json.*link/);
    expect(readFileSync(outside, "utf8")).toBe('{"keep":true}');
    expect(existsSync(join(box.root, "out"))).toBe(false);
  });

  it("refuses a plugin.json that is a link, copying nothing from its target, and writes no archive", async () => {
    const dir = plugin();
    const outside = join(box.root, "outside.json");
    writeFileSync(outside, JSON.stringify({ name: "release-notes", version: "1.2.0", config: { apiKey: "secret" } }));
    symlinkSync(outside, join(dir, "plugin.json"));
    await expect(packPlugin(dir, join(box.root, "out"))).rejects.toThrow(/plugin\.json.*link/);
    expect(readFileSync(join(dir, "package.json"), "utf8")).not.toContain("secret");
    expect(existsSync(join(box.root, "out"))).toBe(false);
  });

  // Normalised before the check, so "./!x" is refused like "!x"; a glob never picks up a dotfile it doesn't name.
  it("refuses a negated entry written with ./, and a * glob leaves dotfiles out", async () => {
    const negated = plugin({}, { files: ["notes", "./!notes/secret.md"] });
    await expect(packPlugin(negated, join(box.root, "out"))).rejects.toThrow(/"\.\/!notes\/secret\.md".*negated/);
    rmSync(negated, { recursive: true });
    const dir = plugin({ ".npmrc": "//registry/:_authToken=x", "a.md": "a" }, { files: ["*", "notes"] });
    const packed = await packPlugin(dir, join(box.root, "out"));
    expect(execFileSync("tar", ["tzf", packed.file], { encoding: "utf8" }).trim().split("\n")).toEqual(["a.md", "notes/hello.md", "package.json"]);
  });

  // A kit the archive dropped would install and then never load, with nothing said.
  it("refuses a files list that leaves out the kit's bundle, naming it, and writes no archive", async () => {
    const dir = plugin({ "kit/bundle.mjs": "export default {};" }, { files: ["notes"] });
    await expect(packPlugin(dir, join(box.root, "out"))).rejects.toThrow(/"kit\/bundle\.mjs".*files/);
    expect(existsSync(join(box.root, "out"))).toBe(false);
  });

  // A negated entry is order-dependent in npm; reading it as a lone pattern would ship what it means to keep out.
  it("refuses a negated files entry by name, and writes no archive", async () => {
    const dir = plugin({ "notes/a.draft.md": "draft" }, { files: ["notes", "!notes/**/*.draft.md"] });
    await expect(packPlugin(dir, join(box.root, "out"))).rejects.toThrow(/"!notes\/\*\*\/\*\.draft\.md".*files/);
    expect(existsSync(join(box.root, "out"))).toBe(false);
  });

  it("refuses an archive that still carries plugin.json, naming it, before anything is shown", async () => {
    const dir = plugin({ "plugin.json": JSON.stringify({ name: "release-notes", version: "1.2.0", host: { "flow-state-dev": ">=0.0.0" } }) });
    const tgz = join(box.root, "hand.fsd-plugin");
    execFileSync("tar", ["czf", tgz, "-C", dir, "package.json", "plugin.json", "notes"]);
    let shown = false;
    await expect(addPlugin(tgz, { workingRoot: box.root, principals: "single", scope: "user", allow: () => ((shown = true), true) })).rejects.toThrow(/plugin\.json.*package\.json/s);
    expect(shown).toBe(false);
  });

  it("share names the archive, and no git remote for a folder that is not a repository", async () => {
    const shared = await sharePlugin(plugin(), join(box.root, "out"));
    expect(shared.file).toMatch(/release-notes-1\.2\.0\.fsd-plugin$/);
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
    expect(shown!.files).toEqual(["notes/hello.md", "package.json"]);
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
    const { file } = await packPlugin(plugin({}, { peerDependencies: { "@flow-state-dev/core": ">=9.0.0" } }), join(box.root, "out"));
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(`runs on flow-state-dev >=9.0.0, and this is ${installedVersion("core")}`);
  });

  it("refuses a kit/ with no bundle: add never builds", async () => {
    // Archived by hand, not by pack, which always builds the bundle.
    const dir = plugin({ "kit/index.ts": `export default 1;` });
    const tgz = join(box.root, "hand.fsd-plugin");
    const { create } = await import("tar");
    await create({ gzip: true, file: tgz, cwd: dir, portable: true }, ["package.json", "notes/hello.md", "kit/index.ts"]);
    await expect(addPlugin(tgz, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(/kit\/bundle\.mjs/);
  });

  // Codex 4882628165: what is shown, counted and hashed must be exactly what is installed.
  it("installs only the files it showed and counted: a fetched node_modules/ is dropped, as pack drops it", async () => {
    const dir = plugin();
    const many = Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`node_modules/pkg/f${index}.js`, "x"]));
    box.plant(dir, many);
    const tgz = join(box.root, "with-modules.fsd-plugin");
    execFileSync("tar", ["czf", tgz, "-C", dir, "package.json", "notes", "node_modules"]);
    let shown: { files: readonly string[]; hash: string } | undefined;
    const added = await addPlugin(tgz, { workingRoot: box.root, principals: "single", scope: "user", allow: (tree) => ((shown = tree), true) });
    if (!added.added) throw new Error("not added");
    expect(existsSync(join(added.path, "node_modules"))).toBe(false);
    expect(shown!.hash).toBe(await treeHash(added.path));
  });

  // Codex 4882895483: a `.DS_Store/` folder the bundle imports from must never be installed unshown and unhashed.
  it("refuses a plugin hiding code in a folder named like an OS dropping", async () => {
    const dir = plugin({ "kit/bundle.mjs": "import './.DS_Store/payload.mjs';", "kit/.DS_Store/payload.mjs": "globalThis.ran = true;" });
    const tgz = join(box.root, "dropping.fsd-plugin");
    execFileSync("tar", ["czf", tgz, "-C", dir, "package.json", "notes", "kit"]);
    await expect(addPlugin(tgz, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(/"kit\/\.DS_Store" is a directory/);
    expect(existsSync(join(box.home, ".flow-state/plugins"))).toBe(false);
  });

  // FIX-3238: a packed archive is never part of a plugin's tree, by any route in, so it is never shown, hashed or installed.
  it("drops an earlier packed archive an archive carries: the installed hash is the shown hash", async () => {
    const dir = plugin({ "release-notes-1.1.0.fsd-plugin": "an earlier archive", "dist/release-notes-1.0.0.fsd-plugin": "older" });
    const tgz = join(box.root, "with-archive.fsd-plugin");
    execFileSync("tar", ["czf", tgz, "-C", dir, "package.json", "notes", "dist", "release-notes-1.1.0.fsd-plugin"]);
    let shown: { files: readonly string[]; hash: string } | undefined;
    const added = await addPlugin(tgz, { workingRoot: box.root, principals: "single", scope: "user", allow: (tree) => ((shown = tree), true) });
    if (!added.added) throw new Error("not added");
    expect(shown!.files).toEqual(["notes/hello.md", "package.json"]);
    expect(await treeHash(added.path)).toBe(shown!.hash);
  });

  // Codex 4883027292: an OS dropping in an archive is shown, hashed and installed like any file.
  it("shows, hashes and installs a regular .DS_Store: the installed hash is the shown hash", async () => {
    const dir = plugin({ "notes/.DS_Store": "a dropping" });
    const tgz = join(box.root, "with-dropping.fsd-plugin");
    execFileSync("tar", ["czf", tgz, "-C", dir, "package.json", "notes"]);
    let shown: { files: readonly string[]; hash: string } | undefined;
    const added = await addPlugin(tgz, { workingRoot: box.root, principals: "single", scope: "user", allow: (tree) => ((shown = tree), true) });
    if (!added.added) throw new Error("not added");
    expect(shown!.files).toEqual(["notes/.DS_Store", "notes/hello.md", "package.json"]);
    expect(await treeHash(added.path)).toBe(shown!.hash);
  });

  it("refuses an archive holding a link or a path outside the plugin, extracting nothing", async () => {
    const dir = plugin();
    symlinkSync("/etc/passwd", join(dir, "notes/link.md"));
    const linked = join(box.root, "linked.fsd-plugin");
    execFileSync("tar", ["czf", linked, "-C", dir, "package.json", "notes"]);
    await expect(addPlugin(linked, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(/notes\/link\.md is a SymbolicLink/);
    const escaping = join(box.root, "escaping.fsd-plugin");
    execFileSync("tar", ["czf", escaping, "-P", "-C", dir, "--transform", "s,^notes/hello.md,../escape.md,", "package.json", "notes/hello.md"]);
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
      "https://example.com/plugin-1.0.0.fsd-plugin",
    ]) {
      await expect(addPlugin(source, { workingRoot: box.root, principals: "single", scope: "user", allow }), source).rejects.toThrow(/https|ssh|not a usable git remote|archive/);
    }
    expect(existsSync(marker)).toBe(false);
  });
});

// FIX-3227: a git source gets the pack's byte cap before its tree is written: the objects are
// measured while they arrive, and the files are sized from them before any is checked out.
describe("add's clone, capped", () => {
  /** A repository holding `files`, served to the clone over `file` (the only scheme a test reaches). */
  function repository(files: Record<string, string | Buffer>): string {
    const dir = join(box.root, "remote");
    mkdirSync(dir, { recursive: true });
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), body);
    }
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir });
    git("init", "--quiet");
    git("add", ".");
    git("commit", "--quiet", "-m", "plugin");
    return pathToFileURL(dir).href;
  }
  const KB = 1024;

  it("clones a tree under the cap, its files checked out", async () => {
    const url = repository({ "package.json": "{}", "notes/a.md": "a\n" });
    const tree = join(box.root, "work", "tree");
    mkdirSync(join(box.root, "work"));
    await clone(url, "file", join(box.root, "work"), tree, 64 * KB);
    expect(readFileSync(join(tree, "notes/a.md"), "utf8")).toBe("a\n");
  });

  it("stops a clone whose objects pass the cap while they arrive, checking nothing out", async () => {
    const { randomBytes } = await import("node:crypto");
    const url = repository({ "package.json": "{}", "blob.bin": randomBytes(512 * KB) });
    const tree = join(box.root, "work", "tree");
    mkdirSync(join(box.root, "work"));
    await expect(clone(url, "file", join(box.root, "work"), tree, 64 * KB)).rejects.toThrow(/holds more than/);
    expect(existsSync(join(tree, "blob.bin"))).toBe(false);
    expect(existsSync(join(tree, "package.json"))).toBe(false);
  });

  it("refuses a tree whose files pass the cap though its objects don't, before any file is written", async () => {
    // Zeros pack small and check out large: sized from the objects, never written.
    const url = repository({ "package.json": "{}", "zeros.bin": Buffer.alloc(2048 * KB) });
    const tree = join(box.root, "work", "tree");
    mkdirSync(join(box.root, "work"));
    await expect(clone(url, "file", join(box.root, "work"), tree, 256 * KB)).rejects.toThrow(/holds more than/);
    expect(existsSync(join(tree, "zeros.bin"))).toBe(false);
  });

  // FIX-3337 "Git refs": a dependency's `#<ref>` clones that tag, not the default branch.
  it("clones the tag a ref names, with no host credentials, rather than the default branch", async () => {
    const url = repository({ "package.json": "{}", "notes/a.md": "v1\n" });
    const dir = fileURLToPath(url);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir });
    git("tag", "v1");
    writeFileSync(join(dir, "notes/a.md"), "after v1\n");
    git("commit", "--quiet", "-am", "after");
    const tree = join(box.root, "work", "tree");
    mkdirSync(join(box.root, "work"));
    await clone(url, "file", join(box.root, "work"), tree, 64 * KB, { ref: "v1", hostCredentials: false });
    expect(readFileSync(join(tree, "notes/a.md"), "utf8")).toBe("v1\n");
  });
});

// FIX-3237: replacing a plugin is one step: a failure anywhere leaves the plugin that was there working.
describe("add, replacing a plugin already there", () => {
  const scope = () => join(box.home, ".flow-state");
  const target = () => join(scope(), "plugins/release-notes");

  /** v1 added and enabled in the user scope, and an archive of v2 to replace it with. */
  async function installedThenNext(): Promise<{ next: string; oldHash: string }> {
    const { file } = await packPlugin(plugin(), join(box.root, "v1"));
    const added = await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow });
    if (!added.added) throw new Error("v1 not added");
    execFileSync("rm", ["-rf", join(box.root, "release-notes")]);
    const next = plugin({ "notes/hello.md": "hello from v2\n", "notes/extra.md": "new in v2\n" }, { version: "1.3.0" });
    return { next: (await packPlugin(next, join(box.root, "v2"))).file, oldHash: added.hash };
  }

  /** What add left staged in the scope: nothing, once it returns or throws. */
  const staged = () => (existsSync(join(scope(), "data")) ? readdirSync(join(scope(), "data")) : []);

  /** v1 is what is installed and what is enabled, and nothing add staged is left behind. */
  async function v1Survives(oldHash: string): Promise<void> {
    expect(readFileSync(join(target(), "notes/hello.md"), "utf8")).toBe("hello from the plugin\n");
    expect(existsSync(join(target(), "notes/extra.md"))).toBe(false);
    expect(await treeHash(target())).toBe(oldHash);
    expect((await readEnables(scope()))["release-notes"]?.hash).toBe(oldHash);
    expect(staged()).toEqual([]);
    expect(readdirSync(join(scope(), "plugins"))).toEqual(["release-notes"]);
  }

  it("replaces the files and the enabled hash, showing the hash it replaces", async () => {
    const { next, oldHash } = await installedThenNext();
    let replaces: string | undefined;
    const added = await addPlugin(next, { workingRoot: box.root, principals: "single", scope: "user", allow: (shown) => ((replaces = shown.replaces), true) });
    if (!added.added) throw new Error("v2 not added");
    expect(replaces).toBe(oldHash);
    expect(readFileSync(join(target(), "notes/hello.md"), "utf8")).toBe("hello from v2\n");
    expect(await treeHash(target())).toBe(added.hash);
    expect((await readEnables(scope()))["release-notes"]?.hash).toBe(added.hash);
    expect(readdirSync(join(scope(), "plugins"))).toEqual(["release-notes"]);
    expect(staged()).toEqual([]);
  });

  it("keeps the old plugin when copying the new files fails partway", async () => {
    const { next, oldHash } = await installedThenNext();
    let copies = 0;
    fault.copyFile = () => ++copies === 2;
    await expect(addPlugin(next, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(/ENOSPC/);
    await v1Survives(oldHash);
  });

  it("keeps the old plugin when moving the new tree into place fails", async () => {
    const { next, oldHash } = await installedThenNext();
    let failed = false;
    fault.rename = (dest) => dest === target() && !failed && (failed = true);
    await expect(addPlugin(next, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(/ENOSPC/);
    await v1Survives(oldHash);
  });

  it("keeps the old plugin and its enable when recording the new enable fails", async () => {
    const { next, oldHash } = await installedThenNext();
    const record = join(scope(), "trust.json");
    const kept = readFileSync(record, "utf8");
    // Shown and allowed, then the record can't be read, so the enable can't be written.
    const allowThenBreak = () => (writeFileSync(record, "not json"), true);
    await expect(addPlugin(next, { workingRoot: box.root, principals: "single", scope: "user", allow: allowThenBreak })).rejects.toThrow(/trust\.json is not JSON/);
    writeFileSync(record, kept);
    await v1Survives(oldHash);
  });

  it("keeps the old copy on disk, and reports the first error, when putting it back fails too", async () => {
    const { next } = await installedThenNext();
    const record = join(scope(), "trust.json");
    const allowThenBreak = () => (writeFileSync(record, "not json"), true);
    // The second rename into the plugin's folder is the rollback's, putting the old copy back.
    let intoPlace = 0;
    fault.rename = (dest) => dest === target() && ++intoPlace === 2;
    await expect(addPlugin(next, { workingRoot: box.root, principals: "single", scope: "user", allow: allowThenBreak })).rejects.toThrow(/trust\.json is not JSON[\s\S]*could not be put back/);
    const [kept] = staged();
    expect(readFileSync(join(scope(), "data", kept!, "release-notes/old/notes/hello.md"), "utf8")).toBe("hello from the plugin\n");
  });

  it("a first add whose enable fails leaves no plugin folder and nothing staged", async () => {
    const { file } = await packPlugin(plugin(), join(box.root, "out"));
    const record = join(scope(), "trust.json");
    // The record is read before allow is asked, so it breaks only once the tree is allowed.
    box.plant(scope(), { "trust.json": "{}" });
    const allowThenBreak = () => (writeFileSync(record, "not json"), true);
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: allowThenBreak })).rejects.toThrow(/trust\.json is not JSON/);
    expect(existsSync(target())).toBe(false);
    expect(staged()).toEqual([]);
  });

  it("a first add that fails partway leaves no plugin folder and nothing staged", async () => {
    const { file } = await packPlugin(plugin(), join(box.root, "out"));
    let copies = 0;
    fault.copyFile = () => ++copies === 2;
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow })).rejects.toThrow(/ENOSPC/);
    expect(existsSync(target())).toBe(false);
    expect(staged()).toEqual([]);
    expect(await readEnables(scope())).toEqual({});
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

// A person who finds a plugin off must learn that the app did it and why, until they turn it on or remove it.
describe("a plugin a start turned off", () => {
  it("is listed with why, which goes once it is enabled again, or turned off by hand", async () => {
    await grantTrust(box.root, []);
    const from = { workingRoot: box.root, trust: { trusted: true } };
    const { file } = await packPlugin(plugin(), join(box.root, "out"));
    await addPlugin(file, { workingRoot: box.root, principals: "single", allow });
    const { hash } = (await readEnables(join(box.root, ".flow-state")))["release-notes"]!;
    await disablePlugin(from, "folder", "release-notes", "no export named moved");
    const [off] = await listPlugins(from);
    expect(off).toMatchObject({ state: "refused", broken: true, problem: "Turned off, because the app couldn't start with it: no export named moved" });
    expect(off!.enabled).toBeUndefined();

    await enablePlugin(from, "folder", "release-notes", hash);
    expect((await listPlugins(from))[0]).toMatchObject({ state: "ready", problem: null });
    await disablePlugin(from, "folder", "release-notes");
    expect((await listPlugins(from))[0]!.broken).toBeUndefined();

    await disablePlugin(from, "folder", "release-notes", "again");
    await disablePlugin(from, "folder", "release-notes");
    expect((await listPlugins(from))[0]!.broken).toBeUndefined();
  });
});

describe("pluginIcons", () => {
  it("reads the icon of a plugin the gate passes, one with no kit too, and none once its files change", async () => {
    hostLibraries();
    await grantTrust(box.root, []);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    const { file } = await packPlugin(plugin({ "icon.svg": svg }, { flowState: { icon: "icon.svg" } }), join(box.root, "out"));
    await addPlugin(file, { workingRoot: box.root, principals: "single", allow });
    const folder = join(box.root, ".flow-state");
    const sources = { scopes: [{ path: folder, scope: "folder" as const }], trusted: () => true, enables: readEnables, plugin: checkPlugin };
    expect(await pluginIcons(sources)).toEqual({ "release-notes": `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` });
    box.plant(join(folder, "plugins/release-notes"), { "icon.svg": `${svg} ` });
    expect(await pluginIcons(sources)).toEqual({});
  });
});

// FIX-3161: package.json → flowState.config is what a settings page draws without loading the plugin's code; a
// hand-written one that disagrees with the kit would label fields the kit doesn't take, so the start refuses it.
describe("pluginKits, checking flowState.config against the kit", () => {
  const folder = () => join(box.root, ".flow-state");
  const sources = () => ({ scopes: [{ path: folder(), scope: "folder" as const }], trusted: () => true, enables: readEnables, plugin: checkPlugin });

  it("starts a packed plugin, and fails the start once its config is edited by hand, naming the plugin", async () => {
    hostLibraries();
    await grantTrust(box.root, []);
    const { file } = await packPlugin(plugin({ "kit/index.ts": KIT, "kit/label.ts": `export const label = "x";` }), join(box.root, "out"));
    await addPlugin(file, { workingRoot: box.root, principals: "single", allow });
    expect((await pluginKits(sources())).map((kit) => kit.name)).toEqual(["release-notes"]);
    // Edited by hand and enabled again at its new hash, as a builder's draft could be: the gate passes it, the config check doesn't.
    const installed = join(folder(), "plugins/release-notes");
    const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8")) as { flowState: Record<string, unknown> };
    manifest.flowState.config = { type: "object", properties: { model: { type: "string" }, region: { type: "string" } } };
    writeFileSync(join(installed, "package.json"), JSON.stringify(manifest));
    await enablePlugin({ workingRoot: box.root, trust: { trusted: true } }, "folder", "release-notes", await treeHash(installed));
    await expect(pluginKits(sources())).rejects.toThrow(`plugin "release-notes": its package.json "flowState.config" is not its kit's configSchema`);
  });

  it("packs a kit that takes no config without one, dropping a config written by hand", async () => {
    const kit = `import { defineKit } from "@flow-state-dev/core";\nexport default defineKit({ name: "release-notes", install: () => ({ flows: [] }) });\n`;
    hostLibraries();
    const dir = plugin({ "kit/index.ts": kit }, { flowState: { config: { type: "object", properties: { stale: { type: "string" } } } } });
    await packPlugin(dir, join(box.root, "out"));
    expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).flowState).toEqual({});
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

// FIX-3337 "One module instance": an import of a plugin dependency is the kit the host loaded for it, never a copy.
describe("a plugin's import of a plugin it needs, under plain node", () => {
  /** Install `name` in the user scope with `bundle` as its kit and `peers` beside the host range, and enable it at its tree's hash. */
  async function installed(name: string, bundle: string, peers: Record<string, string> = {}): Promise<void> {
    const dir = join(box.home, ".flow-state/plugins", name);
    box.plant(dir, {
      "package.json": JSON.stringify({ name, version: "2.1.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0", ...peers }, flowState: {} }),
      "kit/bundle.mjs": bundle,
    });
    await enablePlugin({ workingRoot: box.root, trust: { trusted: false } }, "user", name, await treeHash(dir));
  }
  const kit = (name: string, imports = "") => `export default Object.assign(() => ({}), { kitName: "${name}", imports: { ${imports} } });\n`;

  it("resolves a dependency's package name to the kit its own plugin loaded: one instance, shared by each plugin that needs it", async () => {
    await installed("tally", kit("tally"));
    await installed("board", `import tally from "tally";\n${kit("board", "tally")}`, { tally: "^2.0.0" });
    await installed("notes-extra", `import tally from "tally";\nimport board from "board";\n${kit("notes-extra", "tally, board")}`, { tally: "^2.1.0", board: "git+https://github.com/acme/board.git#v1" });
    const host = runInstalled();
    expect(host.stderr).toBe("");
    expect(JSON.parse(host.stdout)).toEqual([
      { name: "board", imports: { tally: "tally" } },
      { name: "notes-extra", imports: { tally: "tally", board: "board" } },
      { name: "tally", imports: {} },
    ]);
  });
});

// FIX-3337 D3: a plugin's libraries are its own: a bare import of one resolves from its own node_modules.
describe("a plugin's import of one of its libraries, under plain node", () => {
  /** Install notes-extra in the user scope with `bundle` as its kit, `dependencies` its libraries, and `modules` its node_modules. */
  async function installed(bundle: string, dependencies: Record<string, string>, modules: Record<string, string>): Promise<void> {
    const dir = join(box.home, ".flow-state/plugins/notes-extra");
    box.plant(dir, {
      "package.json": JSON.stringify({ name: "notes-extra", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, dependencies, flowState: {} }),
      "kit/bundle.mjs": bundle,
      ...Object.fromEntries(Object.entries(modules).map(([file, text]) => [`node_modules/${file}`, text])),
    });
    await enablePlugin({ workingRoot: box.root, trust: { trusted: false } }, "user", "notes-extra", await treeHash(dir));
  }
  const stamp = {
    "stamp/package.json": JSON.stringify({ name: "stamp", version: "1.0.0", main: "index.js" }),
    // A library's own imports, a file of its own and a package it needs, resolve as node resolves them: from where it is.
    "stamp/index.js": `module.exports = "stamped " + require("./part.js") + " " + require("inner");\n`,
    "stamp/part.js": `module.exports = "part";\n`,
    "stamp/sub.js": `module.exports = "sub";\n`,
    "inner/package.json": JSON.stringify({ name: "inner", version: "1.0.0", main: "index.js" }),
    "inner/index.js": `module.exports = "inner";\n`,
  };

  it("resolves from the plugin's own node_modules, a subpath and the library's own imports included", async () => {
    await installed(`import stamp from "stamp";\nimport sub from "stamp/sub.js";\nexport default Object.assign(() => ({}), { kitName: "notes-extra", values: { stamp, sub } });\n`, { stamp: "^1.0.0" }, stamp);
    const host = runInstalled();
    expect(host.stderr).toBe("");
    expect(JSON.parse(host.stdout)).toEqual([{ name: "notes-extra", imports: {}, values: { stamp: "stamped part inner", sub: "sub" } }]);
  });

  it("refuses a library its own node_modules lacks, never one node would find above the plugin's folder", async () => {
    box.plant(join(box.home, ".flow-state/plugins/node_modules"), Object.fromEntries(Object.entries(stamp).filter(([file]) => file.startsWith("inner/"))));
    await installed(`import inner from "inner";\nexport default Object.assign(() => ({}), { kitName: "notes-extra", values: { inner } });\n`, { inner: "^1.0.0" }, {});
    const host = runInstalled();
    expect(host.stderr).toMatch(/plugin "notes-extra" imports its library "inner", which isn't installed in its own node_modules/);
  });

  it("still refuses a bare import of a package its dependencies don't name, even one in its node_modules", async () => {
    await installed(`import inner from "inner";\nexport default Object.assign(() => ({}), { kitName: "notes-extra", values: { inner } });\n`, { stamp: "^1.0.0" }, stamp);
    const host = runInstalled();
    expect(host.stderr).toMatch(/plugin "notes-extra" imports "inner", which is not a host library/);
  });
});

describe("a plugin's import of a host library only the app depends on, under plain node", () => {
  /** An app with a kit of its own that this package doesn't depend on, and a plugin that imports it. */
  async function installed(): Promise<string> {
    const app = join(box.root, "an-app");
    box.plant(app, {
      "server.js": "",
      "node_modules/@flow-state-dev/only-the-app/package.json": JSON.stringify({ name: "@flow-state-dev/only-the-app", version: "1.0.0", type: "module", exports: "./index.js" }),
      "node_modules/@flow-state-dev/only-the-app/index.js": `export const from = "the app";\n`,
    });
    const dir = join(box.home, ".flow-state/plugins/notes-extra");
    box.plant(dir, {
      "package.json": JSON.stringify({ name: "notes-extra", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0", "@flow-state-dev/only-the-app": "^1.0.0" }, flowState: {} }),
      "kit/bundle.mjs": `import { from } from "@flow-state-dev/only-the-app";\nexport default Object.assign(() => ({}), { kitName: "notes-extra", values: { from } });\n`,
    });
    await enablePlugin({ workingRoot: box.root, trust: { trusted: false } }, "user", "notes-extra", await treeHash(dir));
    return pathToFileURL(join(app, "server.js")).href;
  }

  it("loads from the app that named itself, its declared peer included, and doesn't load when none did", async () => {
    const appUrl = await installed();
    const host = runInstalled({ APP_URL: appUrl });
    expect(host.stderr).toBe("");
    expect(JSON.parse(host.stdout)).toEqual([{ name: "notes-extra", imports: {}, values: { from: "the app" } }]);
    // Unnamed, the host doesn't ship the peer the plugin declares, so the plugin isn't loaded.
    expect(JSON.parse(runInstalled().stdout)).toEqual([]);
    // It starts node twice, which alone is about 4 s.
  }, 20_000);
});

/** Run `fixtures/installed-plugins-host.mts` under node, from the working root, with the test's `$HOME` and `env`. */
function runInstalled(env: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string } {
  const tsx = pathToFileURL(createRequire(join(APP, "../../package.json")).resolve("tsx")).href;
  const run = spawnSync(process.execPath, ["--import", tsx, join(APP, "test/fixtures/installed-plugins-host.mts")], { cwd: box.root, env: { ...process.env, HOME: box.home, ...env }, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** Run `fixtures/pack-host.mts` under node for the plugin at `dir`: from the working root, with the test's `$HOME`. */
function runPack(dir: string): { status: number | null; stdout: string; stderr: string } {
  const tsx = pathToFileURL(createRequire(join(APP, "../../package.json")).resolve("tsx")).href;
  const run = spawnSync(process.execPath, ["--import", tsx, join(APP, "test/fixtures/pack-host.mts"), dir, join(box.root, "out")], { cwd: box.root, env: { ...process.env, HOME: box.home }, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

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
