// FIX-3337 "Removal": removing the last plugin that needed a dependency offers it too, only when add
// brought it in as one; turning off or removing a plugin others need names the plugins that stop loading.
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { removalOffer, removePlugin, turnOff } from "../src/admin/plugin-changes";
import { listPlugins } from "../src/admin/plugins";
import { readPluginManifest } from "../src/host/plugins/manifest";
import { addPlugin, packPlugin, readEnables } from "../src/host/index";
import { scopeFolderOf } from "../src/scopes";
import { enablePlugin } from "../src/trust";
import { useSandbox } from "./helpers";
import { useStubRegistry } from "./stub-registry";

// Each manifest read counted, so a list is held to one read of each plugin's package.json.
vi.mock("../src/host/plugins/manifest", async (original) => {
  const actual = await original<typeof import("../src/host/plugins/manifest")>();
  return { ...actual, readPluginManifest: vi.fn(actual.readPluginManifest) };
});

const box = useSandbox();
const registry = useStubRegistry(box);
const from = () => ({ workingRoot: box.root, trust: { trusted: false } });
const plugins = () => join(box.home, ".flow-state/plugins");

/** A plugin folder `name` needing `peers`, under the working root's `src/`. */
function source(name: string, version: string, peers: Record<string, string> = {}): string {
  const dir = join(box.root, "src", `${name}-${version}`);
  box.plant(dir, { "package.json": JSON.stringify({ name, version, peerDependencies: { "@flow-state-dev/core": ">=0.0.0", ...peers }, flowState: {} }), [`notes/${name}.md`]: `${name}\n` });
  return dir;
}

/** Add `name` needing `peers` to the user scope, allowing whatever it pulls in. */
async function add(name: string, peers: Record<string, string> = {}): Promise<void> {
  const { file } = await packPlugin(source(name, "1.0.0", peers), join(box.root, "out"));
  await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: () => true });
}

describe("removing a plugin that pulled others in", () => {
  it("offers a dependency add pulled in once nothing else needs it, never one added on its own, and names who stops loading", async () => {
    await registry.publish(source("tally", "2.1.3"));
    await add("base");
    await add("notes-extra", { tally: "^2.1.0", base: "file:../base" });
    await add("desk-notes");
    expect(await removalOffer(from(), "user", "notes-extra")).toEqual({ stopsLoading: [], offers: ["tally"] });
    expect(await removalOffer(from(), "user", "tally")).toEqual({ stopsLoading: ["notes-extra"], offers: [] });
    expect(await removalOffer(from(), "user", "base")).toEqual({ stopsLoading: ["notes-extra"], offers: [] });

    await removePlugin(from(), "single", "user", "notes-extra", ["tally"]);
    expect(existsSync(join(plugins(), "notes-extra"))).toBe(false);
    expect(existsSync(join(plugins(), "tally"))).toBe(false);
    expect(Object.keys(await readEnables(join(box.home, ".flow-state"))).sort()).toEqual(["base", "desk-notes"]);
  });

  it("never offers a dependency another installed plugin still needs, and refuses removing one the offer didn't name", async () => {
    await registry.publish(source("tally", "2.1.3"));
    await add("base");
    await add("notes-extra", { tally: "^2.1.0", base: "file:../base" });
    await add("board-extra", { tally: "^2.0.0" });
    expect(await removalOffer(from(), "user", "notes-extra")).toEqual({ stopsLoading: [], offers: [] });
    await expect(removePlugin(from(), "single", "user", "notes-extra", ["base"])).rejects.toThrow(/"base" isn't offered with "notes-extra"/);
    expect(existsSync(join(plugins(), "notes-extra"))).toBe(true);
    expect(existsSync(join(plugins(), "base"))).toBe(true);
  });
});

describe("what removing a plugin offers, with a plugin turned off", () => {
  it("never offers a dependency a plugin that is installed but off still needs", async () => {
    await registry.publish(source("tally", "2.1.3"));
    await add("notes-extra", { tally: "^2.1.0" });
    await add("board-extra", { tally: "^2.0.0" });
    await turnOff(from(), "single", "user", "board-extra");
    expect(await removalOffer(from(), "user", "notes-extra")).toEqual({ stopsLoading: [], offers: [] });
  });
});

describe("listing plugins with what removing each does", () => {
  // That server loads no person's own folder, so nothing in one stops loading.
  it("leaves out the operator's own folder on a server for many people", async () => {
    const operator = { workingRoot: box.root, trust: { trusted: true }, principal: { userId: "owner", orgId: "acme" }, principals: "multi" as const };
    const put = async (scope: "user" | "folder", name: string) => {
      cpSync(join(plugins(), name), join(scopeFolderOf(operator, scope)!, "plugins", name), { recursive: true });
      await enablePlugin(operator, scope, name, (await readEnables(join(box.home, ".flow-state")))[name]!.hash);
    };
    await add("base");
    await add("notes-extra", { base: "file:../base" });
    await put("folder", "base");
    await put("user", "notes-extra");
    const listed = await listPlugins(operator);
    expect(listed.map(({ name, scope, state }) => ({ name, scope, state }))).toEqual([{ name: "base", scope: "folder", state: "ready" }]);
    expect(listed[0]!.stopsLoading).toBeUndefined();
    expect(await removalOffer(operator, "folder", "base")).toEqual({ stopsLoading: [], offers: [] });
  });

  it("reads each installed plugin's manifest once per list, however many plugins it lists", async () => {
    await registry.publish(source("tally", "2.1.3"));
    await add("base");
    await add("notes-extra", { tally: "^2.1.0", base: "file:../base" });
    await add("desk-notes");
    const read = vi.mocked(readPluginManifest);
    read.mockClear();
    const listed = await listPlugins(from());
    expect(listed.map((plugin) => plugin.name)).toEqual(["base", "desk-notes", "notes-extra", "tally"]);
    expect(listed.find((plugin) => plugin.name === "tally")?.stopsLoading).toEqual(["notes-extra"]);
    // Four plugins, four reads: one snapshot for the list, not one per row.
    expect(read.mock.calls.filter(([dir]) => dir.startsWith(plugins())).length).toBe(4);
  });
});
