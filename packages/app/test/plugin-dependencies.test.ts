// FIX-3337 D2: a plugin's plugin dependencies come with it on one allow, each installed once per app as a
// plugin of its own, at the one version every dependent's range accepts. The registry is stubbed: every
// request still goes through the public-URL guard, to registry.npmjs.org, and is answered from memory.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { treeHash } from "@flow-state-dev/engine/folder";
import { removePlugin } from "../src/admin/plugin-changes";
import { addPlugin, grantTrust, packPlugin, readEnables, type PluginShown } from "../src/host/index";
import { MAX_DEPENDENCIES } from "../src/host/plugins/dependencies";
import { createDependencyFetchers } from "../src/host/plugins/dependency-fetchers";
import { useSandbox } from "./helpers";
import { useStubRegistry } from "./stub-registry";

// The suite never reaches a real resolver: a Git dependency's host name resolves here, and "intranet.test" to a private address.
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async (hostname: string) => [{ address: hostname === "intranet.test" ? "10.0.0.5" : "140.82.112.3", family: 4 }]),
}));

const box = useSandbox();
const HOST_RANGE = { "@flow-state-dev/core": ">=0.7.0 <0.8.0" };

/** A plugin folder `name` at `version` needing `peers`, under the working root's `src/`. */
function source(name: string, version: string, peers: Record<string, string> = {}, files: Record<string, string> = {}): string {
  const dir = join(box.root, "src", `${name}-${version}`);
  box.plant(dir, {
    "package.json": JSON.stringify({ name, version, peerDependencies: { ...HOST_RANGE, ...peers }, flowState: {} }),
    [`notes/${name}.md`]: `${name} ${version}\n`,
    ...files,
  });
  return dir;
}

const registry = useStubRegistry(box);
const publish = (dir: string) => registry.publish(dir);

const user = () => join(box.home, ".flow-state");

describe("add, with a plugin dependency from npm", () => {
  it("shows the plugin and the highest version of its dependency its range accepts, on one allow, and enables both at the hashes shown", async () => {
    for (const version of ["2.0.0", "2.1.3", "3.0.0"]) await publish(source("tally", version));
    const { file } = await packPlugin(source("notes-extra", "1.0.0", { tally: "^2.1.0" }), join(box.root, "out"));
    const cards: PluginShown[] = [];
    const added = await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: (shown) => (cards.push(shown), true) });
    expect(added).toMatchObject({ added: true, name: "notes-extra" });
    expect(cards).toHaveLength(1);
    const [card] = cards;
    expect(card!.dependencies.map(({ name, version, pulledInBy }) => ({ name, version, pulledInBy }))).toEqual([{ name: "tally", version: "2.1.3", pulledInBy: ["notes-extra"] }]);
    const tally = join(user(), "plugins/tally");
    expect(readFileSync(join(tally, "notes/tally.md"), "utf8")).toBe("tally 2.1.3\n");
    expect(card!.dependencies[0]!.hash).toBe(await treeHash(tally));
    expect(await readEnables(user())).toMatchObject({
      "notes-extra": { hash: card!.hash },
      tally: { hash: card!.dependencies[0]!.hash, pulledInBy: ["notes-extra"], source: "npm:tally@2.1.3" },
    });
    expect((await readEnables(user()))["notes-extra"]).not.toHaveProperty("pulledInBy");
  });

  it("installs a dependency once: a second plugin whose range the installed copy satisfies reuses it, fetching nothing for it", async () => {
    for (const version of ["2.0.0", "2.1.3", "3.0.0"]) await publish(source("tally", version));
    const add = async (name: string, range: string) => {
      const { file } = await packPlugin(source(name, "1.0.0", { tally: range }), join(box.root, "out"));
      let card: PluginShown | undefined;
      await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: (shown) => ((card = shown), true) });
      return card!;
    };
    await add("notes-extra", "^2.1.0");
    const tallyHash = (await readEnables(user())).tally!.hash;
    registry.asked = [];
    const second = await add("desk-notes", "^2.0.0");
    expect(second.dependencies).toEqual([]);
    expect(registry.asked).toEqual([]);
    expect((await readEnables(user())).tally).toMatchObject({ hash: tallyHash, pulledInBy: ["notes-extra"] });
    expect(readdirSync(join(user(), "plugins")).sort()).toEqual(["desk-notes", "notes-extra", "tally"]);
  });
});

describe("add, choosing the one version of a dependency every plugin accepts", () => {
  /** Add plugin `name` needing tally at `range` to the user scope; `allow` answers the card. */
  async function add(name: string, range: string, allow: (shown: PluginShown) => boolean = () => true): Promise<{ card?: PluginShown; added: boolean }> {
    const { file } = await packPlugin(source(name, "1.0.0", { tally: range }), join(box.root, "out"));
    let card: PluginShown | undefined;
    const added = await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: (shown) => ((card = shown), allow(shown)) });
    return { ...(card === undefined ? {} : { card }), added: added.added };
  }

  it("replaces an installed copy with the highest version both ranges share, shown as a replacement on the same card", async () => {
    for (const version of ["2.1.3", "2.4.0", "3.0.0"]) await publish(source("tally", version));
    // Only 2.1.3 is out when notes-extra is added; 2.4.0 is published after.
    registry.packages.get("tally")!.delete("2.4.0");
    await add("notes-extra", "^2.1.0");
    const before = (await readEnables(user())).tally!.hash;
    await publish(source("tally", "2.4.0"));
    const { card } = await add("board-extra", "^2.3.0");
    expect(card!.dependencies).toMatchObject([{ name: "tally", version: "2.4.0", replaces: before, pulledInBy: ["board-extra"] }]);
    expect(readFileSync(join(user(), "plugins/tally/notes/tally.md"), "utf8")).toBe("tally 2.4.0\n");
    expect((await readEnables(user())).tally).toMatchObject({ hash: card!.dependencies[0]!.hash, pulledInBy: ["notes-extra", "board-extra"] });
  });

  it("refuses ranges that share no version, naming both plugins and both ranges, before anything is shown or changed", async () => {
    for (const version of ["2.1.3", "3.0.0"]) await publish(source("tally", version));
    await add("notes-extra", "^2.1.0");
    const enables = await readEnables(user());
    const tally = readFileSync(join(user(), "plugins/tally/notes/tally.md"), "utf8");
    let asked = false;
    await expect(add("desk-notes", "^3.0.0", () => ((asked = true), true))).rejects.toThrow(/no version of plugin "tally".*"desk-notes" needs \^3\.0\.0.*"notes-extra" needs \^2\.1\.0/);
    expect(asked).toBe(false);
    expect(await readEnables(user())).toEqual(enables);
    expect(readFileSync(join(user(), "plugins/tally/notes/tally.md"), "utf8")).toBe(tally);
    expect(existsSync(join(user(), "plugins/desk-notes"))).toBe(false);
  });
});

describe("add, keeping what is installed loading", () => {
  /** Add the plugin folder `dir` to `scope`, allowing whatever it shows; the card it showed. */
  async function addFolder(dir: string, scope: "user" | "folder" = "user"): Promise<PluginShown> {
    const { file } = await packPlugin(dir, join(box.root, "out"));
    let card: PluginShown | undefined;
    await addPlugin(file, { workingRoot: box.root, principals: "single", scope, allow: (shown) => ((card = shown), true) });
    return card!;
  }

  it("refuses a plugin added on its own at a version an installed plugin that needs it doesn't accept, naming that plugin and its range", async () => {
    await publish(source("tally", "2.1.3"));
    await addFolder(source("notes-extra", "1.0.0", { tally: "^2.1.0" }));
    const enables = await readEnables(user());
    await expect(addFolder(source("tally", "3.0.0"))).rejects.toThrow(/plugin "tally" 3\.0\.0.*"notes-extra" needs \^2\.1\.0/);
    expect(await readEnables(user())).toEqual(enables);
    expect(readFileSync(join(user(), "plugins/tally/notes/tally.md"), "utf8")).toBe("tally 2.1.3\n");
  });

  it("installs what a user-scope plugin it reuses needs in the user scope, where that plugin's start reads it", async () => {
    await publish(source("tally", "2.1.3"));
    await addFolder(source("board", "1.0.0", { tally: "^2.0.0" }));
    await removePlugin({ workingRoot: box.root, trust: { trusted: false } }, "single", "user", "tally");
    await grantTrust(box.root, []);
    const card = await addFolder(source("notes-extra", "1.0.0", { board: "^1.0.0" }), "folder");
    expect(card.dependencies.map(({ name, path }) => ({ name, path }))).toEqual([{ name: "tally", path: join(user(), "plugins/tally") }]);
    expect(existsSync(join(user(), "plugins/tally"))).toBe(true);
    expect(existsSync(join(box.root, ".flow-state/plugins/tally"))).toBe(false);
  });

  it("judges a conflict on the versions chosen now, not on what a version it moved off needed", async () => {
    // a@1.2.0 needs x@^2, but b needs a@~1.0.0: once a moves to 1.0.0, which needs x@^1, x@1 suits everyone.
    await publish(source("a", "1.0.0", { x: "^1.0.0" }));
    await publish(source("a", "1.2.0", { x: "^2.0.0" }));
    await publish(source("b", "1.0.0", { a: "~1.0.0", x: "^1.0.0" }));
    for (const version of ["1.0.0", "2.0.0"]) await publish(source("x", version));
    const card = await addFolder(source("notes-extra", "1.0.0", { a: "^1.0.0", b: "^1.0.0" }));
    expect(Object.fromEntries(card.dependencies.map(({ name, version }) => [name, version]))).toEqual({ a: "1.0.0", b: "1.0.0", x: "1.0.0" });
  });
});

describe("add, refusing a set it can't install whole", () => {
  it("refuses two plugins that need each other by name, before any tarball is fetched", async () => {
    await publish(source("board", "1.0.0", { "notes-extra": "^1.0.0" }));
    const { file } = await packPlugin(source("notes-extra", "1.0.0", { board: "^1.0.0" }), join(box.root, "out"));
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: () => true })).rejects.toThrow(/plugins "notes-extra" → "board" → "notes-extra" need each other/);
    expect(registry.asked.filter((url) => url.endsWith(".tgz"))).toEqual([]);
    expect(existsSync(join(user(), "plugins"))).toBe(false);
  });

  it("refuses a set past the count cap, naming it, before any tarball is fetched", async () => {
    const peers: Record<string, string> = {};
    for (let index = 0; index <= MAX_DEPENDENCIES; index++) {
      await publish(source(`part-${index}`, "1.0.0"));
      peers[`part-${index}`] = "^1.0.0";
    }
    const { file } = await packPlugin(source("notes-extra", "1.0.0", peers), join(box.root, "out"));
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: () => true })).rejects.toThrow(new RegExp(`more than ${MAX_DEPENDENCIES} plugins`));
    expect(registry.asked.filter((url) => url.endsWith(".tgz"))).toEqual([]);
  });

  it("writes nothing for the plugin or its dependency when the allow says no", async () => {
    await publish(source("tally", "2.1.3"));
    const { file } = await packPlugin(source("notes-extra", "1.0.0", { tally: "^2.1.0" }), join(box.root, "out"));
    expect(await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: () => false })).toEqual({ added: false });
    expect(existsSync(join(user(), "plugins"))).toBe(false);
    expect(await readEnables(user())).toEqual({});
  });

  it("enables none of the set when its enable write fails: neither the plugin nor its dependency is left installed", async () => {
    await publish(source("tally", "2.1.3"));
    const { file } = await packPlugin(source("notes-extra", "1.0.0", { tally: "^2.1.0" }), join(box.root, "out"));
    mkdirSync(user(), { recursive: true });
    const breakRecord = () => (writeFileSync(join(user(), "trust.json"), "not json"), true);
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: breakRecord })).rejects.toThrow(/trust\.json is not JSON/);
    expect(readdirSync(join(user(), "plugins"))).toEqual([]);
  });

  it("refuses a tarball that doesn't match the registry's integrity, installing nothing", async () => {
    await publish(source("tally", "2.1.3"));
    const real = registry.packages.get("tally")!.get("2.1.3")!;
    await publish(source("tally", "2.1.3", {}, { "notes/extra.md": "slipped in\n" }));
    const swapped = registry.packages.get("tally")!.get("2.1.3")!.tarball;
    // The packument names the first tarball's integrity; the tarball served is the second.
    registry.packages.get("tally")!.set("2.1.3", { ...real, served: swapped });
    const { file } = await packPlugin(source("notes-extra", "1.0.0", { tally: "^2.1.0" }), join(box.root, "out"));
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: () => true })).rejects.toThrow(/tally@2\.1\.3: its tarball doesn't match the registry's integrity/);
    expect(existsSync(join(user(), "plugins"))).toBe(false);
  });
});

describe("add, with a folder dependency", () => {
  it("never fetches it, and names it on the card while it isn't installed and on; the plugin still installs", async () => {
    const { file } = await packPlugin(source("notes-extra", "1.0.0", { base: "file:../base" }), join(box.root, "out"));
    let card: PluginShown | undefined;
    await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: (shown) => ((card = shown), true) });
    expect(card!.waiting).toEqual([{ name: "base", from: "file:../base", by: "notes-extra" }]);
    expect(card!.dependencies).toEqual([]);
    expect(registry.asked).toEqual([]);
    expect(readdirSync(join(user(), "plugins"))).toEqual(["notes-extra"]);
  });

  it("copies nothing when the folder dependency is installed and on", async () => {
    const { file: base } = await packPlugin(source("base", "1.0.0"), join(box.root, "out"));
    await addPlugin(base, { workingRoot: box.root, principals: "single", scope: "user", allow: () => true });
    const { file } = await packPlugin(source("notes-extra", "1.0.0", { base: "file:../base" }), join(box.root, "out"));
    let card: PluginShown | undefined;
    await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: (shown) => ((card = shown), true) });
    expect(card!).toMatchObject({ waiting: [], dependencies: [] });
    expect(readdirSync(join(user(), "plugins")).sort()).toEqual(["base", "notes-extra"]);
  });

  it("on a server for many people, doesn't count one installed only in the host user's own folder: that start never reads it", async () => {
    const { file: base } = await packPlugin(source("base", "1.0.0"), join(box.root, "out"));
    await addPlugin(base, { workingRoot: box.root, principals: "single", scope: "user", allow: () => true });
    const { file } = await packPlugin(source("notes-extra", "1.0.0", { base: "file:../base" }), join(box.root, "out"));
    await grantTrust(box.root, []);
    let card: PluginShown | undefined;
    await addPlugin(file, { workingRoot: box.root, principals: "multi", scope: "folder", allow: (shown) => ((card = shown), false) });
    expect(card!.waiting).toEqual([{ name: "base", from: "file:../base", by: "notes-extra" }]);
  });
});

describe("add, with a plugin dependency from Git", () => {
  it.each([
    ["a loopback literal", "git+https://127.0.0.1/acme/board.git#v1", /Git host "127\.0\.0\.1" is not a public host/],
    ["localhost", "git+ssh://git@localhost/acme/board.git#v1", /Git host "localhost" is not a public host/],
    ["a private literal", "git+https://10.0.0.7/acme/board.git", /Git host "10\.0\.0\.7" is not a public host/],
    ["a name that resolves to a private address", "git+https://intranet.test/acme/board.git#v1", /Git host "intranet\.test" is not a public host/],
    ["a ref that steps up", "git+https://github.com/acme/board.git#v1/../main", /"#v1\/\.\.\/main" is not a Git ref name/],
    ["a ref that is an option", "git+https://github.com/acme/board.git#--upload-pack=touch", /is not a Git ref name/],
    ["a ref with a colon", "git+https://github.com/acme/board.git#a:b", /is not a Git ref name/],
  ])("refuses %s by name, before anything is cloned or shown", async (_case, address, refused) => {
    const { file } = await packPlugin(source("notes-extra", "1.0.0", { board: address }), join(box.root, "out"));
    let asked = false;
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: () => ((asked = true), true) })).rejects.toThrow(refused);
    expect(asked).toBe(false);
    expect(existsSync(join(user(), "plugins"))).toBe(false);
  });

  it("refuses a dependency written as none of a range, a Git address and a folder, naming it", async () => {
    const { file } = await packPlugin(source("notes-extra", "1.0.0", { board: "github:acme/board" }), join(box.root, "out"));
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: () => true })).rejects.toThrow(/plugin dependency "board": "github:acme\/board" is not a version range, a git\+https:\/\/ or git\+ssh:\/\/ address, or a file: folder/);
  });
});

describe("the registry fetcher", () => {
  it("refuses a tarball asked for before the package's metadata was read, naming the plugin and version", async () => {
    await publish(source("tally", "2.1.3"));
    const fetchers = createDependencyFetchers(join(box.root, "work"), "https://registry.npmjs.org");
    await expect(fetchers.npm("tally", "2.1.3")).rejects.toThrow(/plugin dependency tally@2\.1\.3: its registry metadata wasn't read first/);
    expect(registry.asked).toEqual([]);
  });
});
