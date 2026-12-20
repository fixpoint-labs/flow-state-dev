// FIX-3337 "Removal": removing the last plugin that needed a dependency offers it too, only when add
// brought it in as one; turning off or removing a plugin others need names the plugins that stop loading.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { removalOffer, removePlugin } from "../src/admin/plugin-changes";
import { addPlugin, packPlugin, readEnables } from "../src/host/index";
import { useSandbox } from "./helpers";
import { useStubRegistry } from "./stub-registry";

const box = useSandbox();
const registry = useStubRegistry(box);
const from = () => ({ workingRoot: box.root, trust: { trusted: false } });
const plugins = () => join(box.home, ".flow-state/plugins");

/** A plugin folder `name` needing `peers`, under the working root's `src/`. */
function source(name: string, version: string, peers: Record<string, string> = {}): string {
  const dir = join(box.root, "src", `${name}-${version}`);
  box.plant(dir, { "package.json": JSON.stringify({ name, version, peerDependencies: { "@flow-state-dev/core": ">=0.7.0 <0.8.0", ...peers }, flowState: {} }), [`notes/${name}.md`]: `${name}\n` });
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
