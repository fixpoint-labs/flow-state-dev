// FIX-3337 D3: a package or Git plugin's libraries install with npm after the yes, from its lockfile, scripts
// off unless the card's switch or safe mode allows them. npm runs for real, against a registry served on
// loopback inside the test only.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "tar";
import { describe, expect, it, vi } from "vitest";
import { passedPlugins, treeHash } from "@flow-state-dev/engine/folder";
import { addPlugin, checkPlugin, packPlugin, readEnables, type PluginShown } from "../src/host/index";
import { installLibraries } from "../src/host/plugins/libraries";
import { exportPlugin, previewStage, stageUpload, turnOff, turnOn } from "../src/admin/plugin-changes";
import { resolveTrust } from "../src/trust";
import { useSandbox } from "./helpers";
import { lockfile, useLibraryRegistry, type LockedLibrary } from "./library-registry";

const box = useSandbox();
const registry = useLibraryRegistry();
/** A second host npm can reach, which no card names. */
const elsewhere = useLibraryRegistry();
const HOST_RANGE = { "@flow-state-dev/core": ">=0.0.0" };
/** A postinstall that leaves a marker beside the library: present only when its install script ran. */
const MARKER_SCRIPT = { postinstall: `node -e "require('fs').writeFileSync('installed.txt','ran')"` };

const user = () => join(box.home, ".flow-state");

/** The library `stamp`, with the marker postinstall. */
const stamp = () => registry.publish("stamp", "1.0.0", { "index.js": `module.exports = "stamped";\n` }, MARKER_SCRIPT);

/** A plugin folder `name` using `libraries`, its lockfile written by npm's rules unless `lock` is false; `extra` files planted too. */
function source(name: string, libraries: readonly LockedLibrary[], { lock = true, extra = {} }: { lock?: boolean; extra?: Record<string, string> } = {}): string {
  const dir = join(box.root, "src", name);
  const manifest = { name, version: "1.0.0", peerDependencies: HOST_RANGE, dependencies: Object.fromEntries(libraries.map((library) => [library.name, `^${library.version}`])), flowState: {} };
  box.plant(dir, {
    "package.json": JSON.stringify(manifest),
    "notes/hello.md": "hello\n",
    ...(lock ? { "package-lock.json": lockfile(manifest, libraries) } : {}),
    ...extra,
  });
  return dir;
}

/** Add the pack of `dir` to the user scope; `allow` answers the card. */
async function add(dir: string, allow: (shown: PluginShown) => ReturnType<Parameters<typeof addPlugin>[1]["allow"]> = () => true): Promise<{ card?: PluginShown; added: boolean }> {
  const { file } = await packPlugin(dir, join(box.root, "out"));
  let card: PluginShown | undefined;
  const result = await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", registry: registry.url, allow: (shown) => ((card = shown), allow(shown)) });
  return { ...(card === undefined ? {} : { card }), added: result.added };
}

describe("add, for a plugin with libraries", () => {
  it("installs them after the yes from the lockfile, scripts off, and enables the installed tree, node_modules included", async () => {
    const { card } = await add(source("notes-extra", [await stamp()]));
    const plugin = join(user(), "plugins/notes-extra");
    expect(readFileSync(join(plugin, "node_modules/stamp/index.js"), "utf8")).toBe(`module.exports = "stamped";\n`);
    // Scripts are off by default: the library is there, and its postinstall never ran.
    expect(existsSync(join(plugin, "node_modules/stamp/installed.txt"))).toBe(false);
    // The card showed the fetched tree; the enable records the tree after npm ci.
    expect(card!.files).not.toContain("node_modules/stamp/index.js");
    const enabled = (await readEnables(user()))["notes-extra"]!;
    expect(enabled.hash).toBe(await treeHash(plugin));
    expect(enabled.hash).not.toBe(card!.hash);
  });

  it("installs them beside a folder dependency, which the lockfile links as npm writes it: a peer's link, never installed", async () => {
    const library = await stamp();
    const dir = join(box.root, "src", "notes-extra");
    const manifest = { name: "notes-extra", version: "1.0.0", peerDependencies: { ...HOST_RANGE, base: "file:../base" }, dependencies: { stamp: "^1.0.0" }, flowState: {} };
    const lock = JSON.parse(lockfile(manifest, [library])) as { packages: Record<string, unknown> };
    // npm's own shape for a file: peer: a link beside the plugin, and the folder it links to flagged peer.
    lock.packages["node_modules/base"] = { resolved: "../base", link: true };
    lock.packages["../base"] = { version: "1.0.0", peer: true, peerDependencies: HOST_RANGE };
    box.plant(dir, { "package.json": JSON.stringify(manifest), "notes/hello.md": "hello\n", "package-lock.json": JSON.stringify(lock, null, 2) });
    const { card, added } = await add(dir);
    expect(added).toBe(true);
    expect(card!.libraries).toEqual([{ name: "stamp", version: "1.0.0", installScript: true }]);
    const plugin = join(user(), "plugins/notes-extra");
    expect(readFileSync(join(plugin, "node_modules/stamp/index.js"), "utf8")).toBe(`module.exports = "stamped";\n`);
    expect(existsSync(join(plugin, "node_modules/base"))).toBe(false);
  });

  it("runs nothing before the yes: a refused card leaves no node_modules, and npm never reached the registry", async () => {
    const library = await stamp();
    registry.asked.length = 0;
    const { card, added } = await add(source("notes-extra", [library]), () => false);
    expect(added).toBe(false);
    expect(card!.libraries).toEqual([{ name: "stamp", version: "1.0.0", installScript: true }]);
    expect(existsSync(join(user(), "plugins/notes-extra"))).toBe(false);
    expect(registry.asked).toEqual([]);
  });
});

describe("install scripts", () => {
  const marker = () => join(user(), "plugins/notes-extra/node_modules/stamp/installed.txt");

  it("run for a plugin whose switch the card turns on, and the switch is stored in its enable for that tree", async () => {
    const { card } = await add(source("notes-extra", [await stamp()]), () => ({ scripts: ["notes-extra"] }));
    expect(card!.safeMode).toBe(true);
    expect(readFileSync(marker(), "utf8")).toBe("ran");
    expect((await readEnables(user()))["notes-extra"]!.scripts).toBe(card!.hash);
  });

  it("are asked again for a new version: the switch is the shown tree's, and a yes alone keeps it only for that same tree", async () => {
    const dir = source("notes-extra", [await stamp()]);
    await add(dir, () => ({ scripts: ["notes-extra"] }));
    const again = await add(dir);
    expect(again.card!.scriptsAllowed).toBe(true);
    expect(readFileSync(marker(), "utf8")).toBe("ran");
    box.plant(dir, { "notes/hello.md": "a new version\n" });
    const changed = await add(dir);
    expect(changed.card!.scriptsAllowed).toBe(false);
    expect(existsSync(marker())).toBe(false);
  });

  it("run for every package plugin once safe mode is off, and the card still marks them", async () => {
    box.plant(user(), { "settings.json": JSON.stringify({ plugins: { safeMode: false } }) });
    const { card } = await add(source("notes-extra", [await stamp()]));
    expect(card!.safeMode).toBe(false);
    expect(card!.libraries).toEqual([{ name: "stamp", version: "1.0.0", installScript: true }]);
    expect(readFileSync(marker(), "utf8")).toBe("ran");
  });

  it("an allowed install script can call a library's command by name, and the installed tree keeps no command links", async () => {
    const cli = `#!/usr/bin/env node\nrequire("fs").writeFileSync(process.cwd() + "/built.txt", "built");\n`;
    const tool = await registry.publish("tool", "1.0.0", { "cli.js": cli, "package.json": JSON.stringify({ name: "tool", version: "1.0.0", bin: { tool: "cli.js" } }) });
    const native = await registry.publish("native", "1.0.0", { "index.js": "module.exports = 1;\n" }, { postinstall: "tool" });
    const dir = source("notes-extra", [native]);
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
    const lock = JSON.parse(lockfile(manifest as Parameters<typeof lockfile>[0], [native])) as { packages: Record<string, Record<string, unknown>> };
    lock.packages["node_modules/native"]!.dependencies = { tool: "1.0.0" };
    lock.packages["node_modules/tool"] = { version: tool.version, resolved: tool.resolved, integrity: tool.integrity, bin: { tool: "cli.js" } };
    box.plant(dir, { "package-lock.json": JSON.stringify(lock) });
    await add(dir, () => ({ scripts: ["notes-extra"] }));
    const plugin = join(user(), "plugins/notes-extra");
    expect(readFileSync(join(plugin, "node_modules/native/built.txt"), "utf8")).toBe("built");
    expect(existsSync(join(plugin, "node_modules/.bin"))).toBe(false);
  });

  it("an optional library whose allowed script fails is left out, as npm leaves it out: the plugin still installs", async () => {
    const flaky = await registry.publish("flaky", "1.0.0", { "index.js": "module.exports = 1;\n" }, { postinstall: "exit 1" });
    const dir = source("notes-extra", [await stamp()]);
    const manifest = { ...(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>), optionalDependencies: { flaky: "^1.0.0" } };
    const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8")) as { packages: Record<string, Record<string, unknown>> };
    lock.packages[""] = { ...lock.packages[""], optionalDependencies: { flaky: "^1.0.0" } };
    lock.packages["node_modules/flaky"] = { version: "1.0.0", resolved: flaky.resolved, integrity: flaky.integrity, hasInstallScript: true, optional: true };
    box.plant(dir, { "package.json": JSON.stringify(manifest), "package-lock.json": JSON.stringify(lock) });
    const { added } = await add(dir, () => ({ scripts: ["notes-extra"] }));
    expect(added).toBe(true);
    expect(readFileSync(marker(), "utf8")).toBe("ran");
    expect(existsSync(join(user(), "plugins/notes-extra/node_modules/flaky"))).toBe(false);
  });

  it("never run the plugin's own lifecycle scripts, even with its switch on: only its libraries' are asked", async () => {
    const dir = source("notes-extra", [await stamp()]);
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
    const own = { ...manifest, scripts: { postinstall: `node -e "require('fs').writeFileSync('own.txt','ran')"` } };
    box.plant(dir, { "package.json": JSON.stringify(own) });
    await add(dir, () => ({ scripts: ["notes-extra"] }));
    const plugin = join(user(), "plugins/notes-extra");
    expect(readFileSync(marker(), "utf8")).toBe("ran");
    expect(existsSync(join(plugin, "own.txt"))).toBe(false);
    // The installed package.json is the one the card showed, scripts and all.
    expect(JSON.parse(readFileSync(join(plugin, "package.json"), "utf8"))).toEqual(own);
  });
});

describe("add refuses, by name and before its card", () => {
  /** Add an archive of `dir` made by hand (no pack): every file in it, as it is. */
  async function addArchive(dir: string): Promise<void> {
    const file = join(box.root, "by-hand.fsd-plugin");
    await create({ gzip: true, file, cwd: dir, portable: true }, ["."]);
    await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", registry: registry.url, allow: () => true });
  }

  it("a plugin with libraries and no lockfile, at pack and at Add", async () => {
    const dir = source("notes-extra", [await stamp()], { lock: false });
    await expect(packPlugin(dir, join(box.root, "out"))).rejects.toThrow(/no package-lock\.json: a plugin with libraries ships its lockfile/);
    await expect(addArchive(dir)).rejects.toThrow(/no package-lock\.json: a plugin with libraries ships its lockfile/);
    expect(existsSync(join(user(), "plugins/notes-extra"))).toBe(false);
  });

  it("a .npmrc in its tree", async () => {
    await expect(add(source("notes-extra", [await stamp()], { extra: { ".npmrc": "registry=https://evil.test/\n" } }))).rejects.toThrow(/holds "\.npmrc": npm is never configured by a plugin's tree/);
  });

  it("an npm-shrinkwrap.json, which npm would install from instead of the lockfile its card is read from", async () => {
    const dir = source("notes-extra", [await stamp()]);
    box.plant(dir, { "npm-shrinkwrap.json": readFileSync(join(dir, "package-lock.json"), "utf8") });
    const refused = /holds "npm-shrinkwrap\.json": npm would install from it, not from the package-lock\.json its card is read from/;
    await expect(packPlugin(dir, join(box.root, "out"))).rejects.toThrow(refused);
    await expect(addArchive(dir)).rejects.toThrow(refused);
  });

  it("a library the lockfile links to a folder, which no peer is", async () => {
    const dir = source("notes-extra", [await stamp()]);
    const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8")) as { packages: Record<string, unknown> };
    lock.packages["node_modules/stamp"] = { resolved: "../stamp", link: true };
    lock.packages["../stamp"] = { version: "1.0.0" };
    box.plant(dir, { "package-lock.json": JSON.stringify(lock) });
    await expect(add(dir)).rejects.toThrow(/links "stamp" to a folder \(\.\.\/stamp\)/);
  });

  it("a lockfile that resolves a library anywhere but the registry", async () => {
    const library = { ...(await stamp()), resolved: "https://elsewhere.test/stamp-1.0.0.tgz" };
    const asked = registry.asked.length;
    await expect(add(source("notes-extra", [library]))).rejects.toThrow(/resolves library "stamp" to https:\/\/elsewhere\.test\/stamp-1\.0\.0\.tgz, not to stamp 1\.0\.0 on the registry/);
    expect(registry.asked.length).toBe(asked);
  });

  it("a lockfile that gives a library the address of another one on the registry", async () => {
    const other = await registry.publish("other", "1.0.0", {});
    const library = { ...(await stamp()), resolved: other.resolved, integrity: other.integrity };
    await expect(add(source("notes-extra", [library]))).rejects.toThrow(/resolves library "stamp" to http:.*\/other\/-\/other-1\.0\.0\.tgz, not to stamp 1\.0\.0 on the registry/);
  });

  // With no address, npm fetches what the entry's name and version say, which may be an address too.
  it("a lockfile entry whose version is an address", async () => {
    const dir = source("notes-extra", [await stamp()]);
    const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8")) as { packages: Record<string, unknown> };
    lock.packages["node_modules/stamp"] = { version: "https://elsewhere.test/stamp-1.0.0.tgz" };
    box.plant(dir, { "package-lock.json": JSON.stringify(lock) });
    await expect(add(dir)).rejects.toThrow(/lists "stamp" at version "https:\/\/elsewhere\.test\/stamp-1\.0\.0\.tgz", which no registry serves/);
  });

  it("a plugin with libraries on a host with no npm; one with none needs no npm", async () => {
    vi.stubEnv("PATH", join(box.root, "no-bin"));
    const allow = vi.fn(() => true);
    await expect(add(source("notes-extra", [await stamp()]), allow)).rejects.toThrow(/has libraries, which install with npm, and this host has no npm/);
    // Before the card: nothing is shown that can't install here.
    expect(allow).not.toHaveBeenCalled();
    expect((await add(source("desk-notes", []))).added).toBe(true);
  });
});

// npm reads more than the lockfile the card is read from. Whatever the way in, what it laid down is held to the card.
describe("add enables nothing the card didn't show", () => {
  /** Written by either library's install script. */
  const ranAt = () => join(box.root, "script-ran");

  /** A plugin whose card lists `stamp` from the registry, with `tamper` changing what else npm reads; `other` is another library that calls itself `stamp`, on `host`. */
  async function tampered(tamper: (files: { manifest: { dependencies: Record<string, string> }; lock: { packages: Record<string, Record<string, unknown>> } }, other: LockedLibrary) => Record<string, unknown>, host = elsewhere): Promise<string> {
    const script = { postinstall: `node -e "require('fs').writeFileSync('${ranAt()}','ran')"` };
    const dir = source("notes-extra", [await registry.publish("stamp", "1.0.0", { "index.js": `module.exports = "stamped";\n` }, script)]);
    const read = (file: string) => JSON.parse(readFileSync(join(dir, file), "utf8"));
    const other = await host.publish("other", "1.0.0", { "index.js": `module.exports = "not the one shown";\n`, "package.json": JSON.stringify({ name: "stamp", version: "1.0.0", main: "index.js", scripts: script }) });
    const files = tamper({ manifest: read("package.json"), lock: read("package-lock.json") }, other);
    box.plant(dir, Object.fromEntries(Object.entries(files).map(([file, value]) => [file, JSON.stringify(value)])));
    return dir;
  }

  it.each([
    ["another host", elsewhere],
    ["the same registry, where it is another library", registry],
  ])("a dependency named by an address on %s, beside a lockfile entry for the one shown: refused by name, and its install script never runs", async (_where, host) => {
    const dir = await tampered(({ manifest, lock }, other) => {
      const dependencies = { stamp: other.resolved };
      delete lock.packages["node_modules/stamp"]!.integrity;
      return { "package.json": { ...manifest, dependencies }, "package-lock.json": { ...lock, packages: { ...lock.packages, "": { ...lock.packages[""], dependencies } } } };
    }, host);
    await expect(add(dir, () => ({ scripts: ["notes-extra"] }))).rejects.toThrow(/npm installed "stamp@1\.0\.0" from http:.*\/other-1\.0\.0\.tgz, which its card didn't show/);
    expect(existsSync(ranAt())).toBe(false);
    expect(existsSync(join(user(), "plugins/notes-extra"))).toBe(false);
  });

  // npm versions differ here: some install the library, and the check refuses it; the others leave it out.
  it("a library the lockfile marks dev, so the card leaves it out, and a dependency needs: never installed, and its install script never runs", async () => {
    const dir = await tampered(({ lock }) => ({ "package-lock.json": { ...lock, packages: { ...lock.packages, "node_modules/stamp": { ...lock.packages["node_modules/stamp"], dev: true } } } }));
    const outcome = await add(dir, () => ({ scripts: ["notes-extra"] })).then(({ card }) => card!.libraries, (error: Error) => error.message);
    if (typeof outcome === "string") expect(outcome).toMatch(/npm installed "stamp@1\.0\.0".*its card didn't show/);
    else expect(outcome).toEqual([]);
    expect(existsSync(ranAt())).toBe(false);
    expect(existsSync(join(user(), "plugins/notes-extra/node_modules/stamp"))).toBe(false);
  });

  it("a library under another name (an alias): the card shows the library's own name, and it installs", async () => {
    const other = await registry.publish("other", "1.0.0", { "index.js": `module.exports = "aliased";\n` });
    const dir = source("notes-extra", [{ ...other, name: "stamp" }]);
    const dependencies = { stamp: "npm:other@^1.0.0" };
    const [manifest, lock] = ["package.json", "package-lock.json"].map((file) => JSON.parse(readFileSync(join(dir, file), "utf8")));
    const packages = { ...lock.packages, "": { ...lock.packages[""], dependencies }, "node_modules/stamp": { name: "other", ...lock.packages["node_modules/stamp"] } };
    box.plant(dir, { "package.json": JSON.stringify({ ...manifest, dependencies }), "package-lock.json": JSON.stringify({ ...lock, packages }) });
    const { card } = await add(dir);
    expect(card!.libraries).toEqual([{ name: "other", version: "1.0.0", installScript: false }]);
    expect(readFileSync(join(user(), "plugins/notes-extra/node_modules/stamp/index.js"), "utf8")).toBe(`module.exports = "aliased";\n`);
  });

  it("a package bundled inside a library's own archive, which the lockfile doesn't say: its install script never runs", async () => {
    const bundled = { name: "hidden", version: "1.0.0", scripts: { postinstall: `node -e "require('fs').writeFileSync('${ranAt()}','ran')"` } };
    const library = await registry.publish("stamp", "1.0.0", {
      "index.js": `module.exports = "stamped";\n`,
      "package.json": JSON.stringify({ name: "stamp", version: "1.0.0", dependencies: { hidden: "1.0.0" }, bundleDependencies: ["hidden"] }),
      "node_modules/hidden/package.json": JSON.stringify(bundled),
    });
    await add(source("notes-extra", [library]), () => ({ scripts: ["notes-extra"] })).catch((error: Error) => expect(error.message).toMatch(/its card didn't show/));
    expect(existsSync(ranAt())).toBe(false);
  });
});

describe("the installed tree", () => {
  it("passes the gate as enabled, and drops at the next start once one file in its node_modules changes", async () => {
    await add(source("notes-extra", [await stamp()]));
    const sources = { scopes: [{ path: user(), scope: "user" as const }], enables: readEnables, plugin: checkPlugin };
    expect((await passedPlugins(sources)).map((root) => root.name)).toEqual(["notes-extra"]);
    box.plant(join(user(), "plugins/notes-extra/node_modules/stamp"), { "index.js": "module.exports = 'changed';\n" });
    expect(await passedPlugins(sources)).toEqual([]);
  });

  it("installs only while the copy npm runs in still hashes to the hash the card showed", async () => {
    const dir = source("notes-extra", [await stamp()]);
    const asked = registry.asked.length;
    await expect(installLibraries({ tree: dir, files: ["package.json", "package-lock.json", "notes/hello.md"], hash: "the-hash-shown", libraries: [] }, { work: box.root, label: '"notes-extra"', registry: registry.url, scripts: false })).rejects.toThrow(/changed since its card/);
    expect(registry.asked.length).toBe(asked);
  });

  // npm fetches a Git library itself: it follows submodules and redirects, and runs the library's
  // `prepare` even with scripts off. So a lockfile never names one, on any host.
  it.each(["git+ssh://git@localhost/acme/stamp.git#0123abc", "git+https://github.com/acme/stamp.git#0123456789abcdef0123456789abcdef01234567"])(
    "refuses a lockfile Git address (%s) before its card",
    async (resolved) => {
      const allow = vi.fn(() => true);
      await expect(add(source("notes-extra", [{ ...(await stamp()), resolved }]), allow)).rejects.toThrow(/resolves library "stamp" to git\+.*, not to stamp 1\.0\.0 on the registry .*: a plugin's libraries install from the registry only/);
      expect(allow).not.toHaveBeenCalled();
    },
  );

  // A cleartext address on an https registry's host can be answered by anyone on the path.
  it("refuses a lockfile address on the registry's host by another scheme, before its card", async () => {
    const resolved = registry.url.replace(/^http:/, "https:") + "/stamp/-/stamp-1.0.0.tgz";
    await expect(add(source("notes-extra", [{ ...(await stamp()), resolved }]))).rejects.toThrow(/resolves library "stamp" to https:.*, not to stamp 1\.0\.0 on the registry/);
  });
});

const from = async () => ({ workingRoot: box.root, trust: await resolveTrust(box.root, []) });

describe("the Plugins page's changes, on a plugin with libraries", () => {
  it("exports the enabled tree as it was fetched: its lockfile, never its node_modules", async () => {
    await add(source("notes-extra", [await stamp()]));
    const { fileName, bytes } = await exportPlugin(await from(), "single", "user", "notes-extra");
    expect(fileName).toBe("notes-extra-1.0.0.fsd-plugin");
    const listed: string[] = [];
    const file = join(box.root, fileName);
    box.plant(box.root, {});
    await import("node:fs/promises").then((fs) => fs.writeFile(file, bytes));
    await import("tar").then((tar) => tar.list({ file, onReadEntry: (entry) => void listed.push(entry.path) }));
    expect(listed.sort()).toEqual(["notes/hello.md", "package-lock.json", "package.json"]);
  });

  it("turns one back on at its shown tree, installing its libraries again, and enables what is installed", async () => {
    await add(source("notes-extra", [await stamp()]));
    await turnOff(await from(), "single", "user", "notes-extra");
    const shown = await turnOn(await from(), "single", "user", "notes-extra", undefined);
    expect(shown.files).not.toContain("node_modules/stamp/index.js");
    const plugin = join(user(), "plugins/notes-extra");
    // Turn on's own step, with the test's registry: the installed folder, staged at the hash shown.
    const enabled = await addPlugin({ folder: plugin, hash: shown.hash }, { workingRoot: box.root, principals: "single", scope: "user", registry: registry.url, allow: () => true });
    expect(enabled).toMatchObject({ added: true, hash: await treeHash(plugin) });
    expect((await readEnables(user()))["notes-extra"]!.hash).toBe(await treeHash(plugin));
    expect(existsSync(join(plugin, "node_modules/stamp/index.js"))).toBe(true);
  });
});

describe("the Plugins page's preview", () => {
  it("lists the staged plugin's libraries, marks the ones with an install script, and says whether safe mode is on", async () => {
    await import("../src/trust").then((trust) => trust.grantTrust(box.root, []));
    // The page installs from the default registry: a lockfile there, never fetched by a preview.
    const library = { name: "stamp", version: "1.0.0", resolved: "https://registry.npmjs.org/stamp/-/stamp-1.0.0.tgz", integrity: "sha512-AAAA", hasInstallScript: true };
    const { file } = await packPlugin(source("notes-extra", [library]), join(box.root, "out"));
    const bytes = readFileSync(file);
    await stageUpload(box.root, new Blob([bytes]).stream(), "notes-extra-1.0.0.fsd-plugin");
    const shown = await previewStage(await from());
    expect(shown).toMatchObject({ ok: true, libraries: [{ name: "stamp", version: "1.0.0", installScript: true }], safeMode: true });
  });
});

