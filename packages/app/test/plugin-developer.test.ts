// FIX-3337 D3: developer mode loads a plugin from its own source folder on this machine. FSD runs nothing
// there (the author's npm install and tests are theirs); the folder is held to its hash at each start.
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEVELOPER_SKIP, readTree, passedPlugins } from "@flow-state-dev/engine/folder";
import { pluginVerdicts } from "@flow-state-dev/engine/internal";
import { addPlugin, checkPlugin, linkPlugin, packPlugin, readEnables, type LinkShown, type PluginShown } from "../src/host/index";
import { listPlugins } from "../src/admin/plugins";
import { turnOff } from "../src/admin/plugin-changes";
import { grantTrust, resolveTrust } from "../src/trust";
import { useSandbox } from "./helpers";

/** A source folder's hash as developer mode links it: past its repository and the author's install. */
const developerHash = async (dir: string) => (await readTree(dir, undefined, DEVELOPER_SKIP)).hash;

const box = useSandbox();
const HOST_RANGE = { "@flow-state-dev/core": ">=0.0.0" };
const user = () => join(box.home, ".flow-state");
const sources = () => ({ scopes: [{ path: user(), scope: "user" as const }], enables: readEnables, plugin: checkPlugin });

/** An author's source folder for plugin `name`, with the author's own install and repository beside its files. */
function sourceFolder(name: string, peers: Record<string, string> = {}, flowState: object = {}): string {
  const dir = join(box.root, "src", name);
  box.plant(dir, {
    "package.json": JSON.stringify({ name, version: "1.0.0", peerDependencies: { ...HOST_RANGE, ...peers }, scripts: { test: "vitest run" }, flowState }),
    "notes/hello.md": "hello\n",
    "node_modules/vitest/package.json": "{}",
    ".git/HEAD": "ref: refs/heads/main\n",
  });
  return dir;
}

const link = (dir: string, allow: () => boolean = () => true) => linkPlugin(dir, { workingRoot: box.root, principals: "single", scope: "user", allow });

describe("link, developer mode", () => {
  it("enables the source folder where it is at its hash, and the gate loads it from there as a developer plugin", async () => {
    const dir = sourceFolder("notes-extra");
    const linked = await link(dir);
    expect(linked).toMatchObject({ linked: true, name: "notes-extra", hash: await developerHash(dir) });
    expect((await readEnables(user()))["notes-extra"]).toMatchObject({ hash: await developerHash(dir), developer: dir });
    expect(await passedPlugins(sources())).toEqual([{ name: "notes-extra", path: dir, scope: "user", developer: true }]);
  });

  it("is held to the folder's hash at each start: an edit drops it until it is linked again; the author's own install doesn't", async () => {
    const dir = sourceFolder("notes-extra");
    await link(dir);
    writeFileSync(join(dir, "node_modules/vitest/package.json"), `{"version":"4.0.0"}`);
    expect((await passedPlugins(sources())).map((root) => root.name)).toEqual(["notes-extra"]);
    writeFileSync(join(dir, "notes/hello.md"), "edited\n");
    expect(await passedPlugins(sources())).toEqual([]);
    await link(dir);
    expect((await passedPlugins(sources())).map((root) => root.name)).toEqual(["notes-extra"]);
  });

  // Its node_modules is past the hash, so someone else who can write the folder could change what the kit runs.
  it("refuses a folder anyone else can write, at link and at each start; its own group's write is the owner's", async () => {
    const dir = sourceFolder("notes-extra");
    chmodSync(dir, 0o777);
    await expect(link(dir)).rejects.toThrow(/others can write it/);
    chmodSync(dir, 0o775);
    expect(await link(dir)).toMatchObject({ linked: true });
    expect((await passedPlugins(sources())).map((root) => root.name)).toEqual(["notes-extra"]);
    chmodSync(dir, 0o777);
    const { passed, notEnabled } = await pluginVerdicts(sources());
    expect(passed).toEqual([]);
    expect(notEnabled).toEqual([expect.objectContaining({ name: "notes-extra", reason: expect.stringMatching(/others can write it/) })]);
  });

  // The start hashes those files with the plugin's own, so a link that leaves them out is refused at every start.
  it("shows and hashes the files of the folder its package.json names, and a change to one drops it", async () => {
    const dir = sourceFolder("notes-extra", {}, { workingRoot: { "notes/agents.md": "AGENTS.md" } });
    box.plant(box.root, { ".flow-state/settings.json": "{}\n", "AGENTS.md": "Be brief.\n" });
    await grantTrust(box.root, []);
    const folder = () => ({ scopes: [{ path: join(box.root, ".flow-state"), scope: "folder" as const }], trusted: () => true, enables: readEnables, plugin: checkPlugin });
    let card: LinkShown | undefined;
    const linkHere = () => linkPlugin(dir, { workingRoot: box.root, principals: "single", scope: "folder", allow: (shown) => ((card = shown), true) });
    await linkHere();
    expect(card!.workingRootFiles).toEqual(["AGENTS.md"]);
    expect((await passedPlugins(folder())).map((root) => root.name)).toEqual(["notes-extra"]);
    box.plant(box.root, { "AGENTS.md": "Be long.\n" });
    expect(await passedPlugins(folder())).toEqual([]);
    await linkHere();
    expect((await passedPlugins(folder())).map((root) => root.name)).toEqual(["notes-extra"]);
  });

  it("refuses such a plugin in the user scope, as the start would", async () => {
    await expect(link(sourceFolder("notes-extra", {}, { workingRoot: { "notes/agents.md": "AGENTS.md" } }))).rejects.toThrow(/never the user scope/);
    expect(await readEnables(user())).toEqual({});
  });

  it("enables nothing when its card is refused", async () => {
    expect(await link(sourceFolder("notes-extra"), () => false)).toEqual({ linked: false });
    expect(await readEnables(user())).toEqual({});
  });

  it("is a folder dependency another plugin's add counts as installed, and the gate passes both", async () => {
    await link(sourceFolder("base"));
    const { file } = await packPlugin(sourceFolder("notes-extra", { base: "file:../base" }), join(box.root, "out"));
    let card: PluginShown | undefined;
    await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: (shown) => ((card = shown), true) });
    expect(card!.waiting).toEqual([]);
    expect((await passedPlugins(sources())).map((root) => root.name).sort()).toEqual(["base", "notes-extra"]);
  });
});

describe("the Plugins page, on a developer plugin", () => {
  const from = async () => ({ workingRoot: box.root, trust: await resolveTrust(box.root, []) });

  it("lists it marked developer, changed or not, and turning it off unlinks it, leaving its folder as it is", async () => {
    const dir = sourceFolder("notes-extra");
    await link(dir);
    expect((await listPlugins(await from())).find((plugin) => plugin.name === "notes-extra")).toMatchObject({ state: "ready", developer: true });
    writeFileSync(join(dir, "notes/hello.md"), "edited\n");
    expect((await listPlugins(await from())).find((plugin) => plugin.name === "notes-extra")).toMatchObject({ state: "refused", developer: true });
    await turnOff(await from(), "single", "user", "notes-extra");
    expect(await readEnables(user())).toEqual({});
    expect(existsSync(join(dir, "notes/hello.md"))).toBe(true);
  });
});

