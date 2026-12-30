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
import { DEVELOPER_SKIP, readTree, passedPlugins, treeHash, type FolderSources } from "../../src/folder/index";

/** A source folder's hash as developer mode links it: past its repository and the author's install. */
const developerHash = async (dir: string) => (await readTree(dir, undefined, DEVELOPER_SKIP)).hash;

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

// FIX-3337 "One gate rule": a plugin passes only if each plugin it needs passed, whatever kept the dependency out.
describe("the gate's dependency rule", () => {
  /** Sources over `folder` where every plugin's tree is enabled and `needs` names what each one needs. */
  async function sources(folder: string, names: readonly string[], needs: Record<string, { name: string; from: string }[]>, off: readonly string[] = []): Promise<FolderSources> {
    const enables: Record<string, { hash: string }> = {};
    for (const name of names) if (!off.includes(name)) enables[name] = { hash: await treeHash(join(folder, "plugins", name)) };
    return { scopes: [{ path: folder, scope: "folder" }], trusted: () => true, enables: () => enables, plugin: (root) => ({ fills: true, needs: needs[root.name] ?? [] }) };
  }

  it("drops a plugin whose dependency is off, and the one that needs that, naming the dependency and where it was written", async () => {
    const folder = scope({ "plugins/base/package.json": "{}", "plugins/tally/package.json": "{}", "plugins/notes-extra/package.json": "{}", "plugins/desk-notes/package.json": "{}" });
    const needs = { tally: [{ name: "base", from: "file:../base" }], "notes-extra": [{ name: "tally", from: "^2.1.0" }] };
    const off = await sources(folder, ["base", "tally", "notes-extra", "desk-notes"], needs, ["base"]);
    expect((await passedPlugins(off)).map((root) => root.name)).toEqual(["desk-notes"]);
    const { report } = await fillFromFiles([], off);
    expect(report.notEnabled).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "tally", reason: expect.stringMatching(/needs plugin "base" \(file:\.\.\/base\).*didn't load/) }),
        expect.objectContaining({ name: "notes-extra", reason: expect.stringMatching(/needs plugin "tally" \(\^2\.1\.0\)/) }),
      ]),
    );
    const on = await sources(folder, ["base", "tally", "notes-extra", "desk-notes"], needs);
    expect((await passedPlugins(on)).map((root) => root.name)).toEqual(["base", "desk-notes", "notes-extra", "tally"]);
  });

  it("passes a user-scope plugin only on a user-scope dependency: the next folder wouldn't have a folder-scope one", async () => {
    const user = scope({ "plugins/notes-extra/package.json": "{}" });
    const folder = scope({ "plugins/tally/package.json": "{}" });
    const enables = new Map<string, Record<string, { hash: string }>>([
      [user, { "notes-extra": { hash: await treeHash(join(user, "plugins/notes-extra")) } }],
      [folder, { tally: { hash: await treeHash(join(folder, "plugins/tally")) } }],
    ]);
    const needs = { "notes-extra": [{ name: "tally", from: "^2.1.0" }] };
    const sources: FolderSources = {
      scopes: [{ path: user, scope: "user" }, { path: folder, scope: "folder" }],
      trusted: () => true,
      enables: (path) => enables.get(path)!,
      plugin: (root) => ({ fills: true, needs: needs[root.name as keyof typeof needs] ?? [] }),
    };
    expect((await passedPlugins(sources)).map((root) => root.name)).toEqual(["tally"]);
    const { report } = await fillFromFiles([], sources);
    expect(report.notEnabled).toMatchObject([{ name: "notes-extra", scope: "user", reason: expect.stringMatching(/needs plugin "tally".*in the user scope: it is not installed/) }]);
  });
});

// FIX-3337 D3: a plugin's installed libraries are part of the tree it is enabled at, and the host's, never a slot's.
describe("a plugin with installed libraries", () => {
  /** Sources over a folder holding plugin `notes-extra` with `node_modules` and its lockfile, enabled at its tree as it is now. */
  async function installed(extra: Record<string, string> = {}) {
    const folder = scope({
      "plugins/notes-extra/package.json": "{}",
      "plugins/notes-extra/package-lock.json": "{}",
      "plugins/notes-extra/node_modules/stamp/index.js": "module.exports = 1;",
      ...extra,
    });
    const enables = { "notes-extra": { hash: await treeHash(join(folder, "plugins/notes-extra")) } };
    const sources: FolderSources = { scopes: [{ path: folder, scope: "folder" }], trusted: () => true, enables: () => enables, plugin: () => ({ fills: true }) };
    return { folder, sources };
  }

  it("passes, and its node_modules and lockfile are never reported as files no slot reads", async () => {
    const { sources } = await installed();
    expect((await passedPlugins(sources)).map((root) => root.name)).toEqual(["notes-extra"]);
    const { report } = await fillFromFiles([], sources);
    expect(report.skipped).toEqual([]);
  });

  it("drops once a file in its node_modules changes after the enable", async () => {
    const { folder, sources } = await installed();
    writeFileSync(join(folder, "plugins/notes-extra/node_modules/stamp/index.js"), "module.exports = 2;");
    expect(await passedPlugins(sources)).toEqual([]);
  });

  it("passes past a plugin's own 20 MB, when the bytes past it are its installed libraries", async () => {
    const { sources } = await installed({ "plugins/notes-extra/node_modules/big/blob.bin": "x".repeat(21 * 1024 * 1024) });
    expect((await passedPlugins(sources)).map((root) => root.name)).toEqual(["notes-extra"]);
  });
});

// FIX-3337 D3: developer mode loads a plugin from its own source folder on this machine, gated by that folder's hash.
describe("a developer-mode plugin", () => {
  /** A scope with no plugins/ of its own, and a source folder `notes-extra` outside it with `files`. */
  function linked(files: Record<string, string>) {
    const folder = scope({ "settings.json": "{}" });
    const source = join(folder, "..", "src", "notes-extra");
    for (const [file, body] of Object.entries({ "package.json": "{}", ...files })) {
      mkdirSync(join(source, file, ".."), { recursive: true });
      writeFileSync(join(source, file), body);
    }
    return { folder, source };
  }

  it("loads from the folder its enable names, past the author's own node_modules and .git, and drops once the folder's files change", async () => {
    const { folder, source } = linked({ "kit/bundle.mjs": "export default 1;", "node_modules/vitest/index.js": "", ".git/HEAD": "ref" });
    const enables = { "notes-extra": { hash: await developerHash(source), developer: source } };
    const sources: FolderSources = { scopes: [{ path: folder, scope: "folder" }], trusted: () => true, enables: () => enables, plugin: () => ({ fills: true }) };
    expect(await passedPlugins(sources)).toEqual([{ name: "notes-extra", path: source, scope: "folder", developer: true }]);
    // The author's own install changes nothing the gate holds it to.
    writeFileSync(join(source, "node_modules/vitest/index.js"), "changed");
    expect((await passedPlugins(sources)).map((root) => root.name)).toEqual(["notes-extra"]);
    writeFileSync(join(source, "kit/bundle.mjs"), "export default 2;");
    expect(await passedPlugins(sources)).toEqual([]);
    const { report } = await fillFromFiles([], sources);
    expect(report.notEnabled).toMatchObject([{ name: "notes-extra", reason: expect.stringMatching(/files changed since it was linked/) }]);
  });

  it("is refused by name beside an installed copy of the same name: one plugin, one folder", async () => {
    const { folder, source } = linked({});
    mkdirSync(join(folder, "plugins/notes-extra"), { recursive: true });
    writeFileSync(join(folder, "plugins/notes-extra/package.json"), "{}");
    const enables = { "notes-extra": { hash: await developerHash(source), developer: source } };
    const sources: FolderSources = { scopes: [{ path: folder, scope: "folder" }], trusted: () => true, enables: () => enables, plugin: () => ({ fills: true }) };
    expect(await passedPlugins(sources)).toEqual([]);
    const { report } = await fillFromFiles([], sources);
    expect(report.notEnabled).toMatchObject([{ name: "notes-extra", reason: expect.stringMatching(/linked in developer mode and installed in plugins\/ too/) }]);
  });
});

