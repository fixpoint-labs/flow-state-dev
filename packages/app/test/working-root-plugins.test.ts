/**
 * A plugin whose `package.json` names working-root paths, through `add`, the
 * Turn on preview and a failed restart's put-back: each hashes as the gate
 * does, so `add` shows the files the gate checks and records the hash it
 * compares, a path off the allow-list is refused by `add` naming it, and the
 * user scope refuses such a plugin.
 */
import { existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { passedPlugins, treeHash } from "@flow-state-dev/engine/folder";
import { addPlugin, checkPlugin, grantTrust, packPlugin, readEnables } from "../src/host/index";
import { restartPutBack } from "../src/host/server/put-back";
import { readLastFailure } from "../src/host/server/last-failure";
import { useSandbox } from "./helpers";

const box = useSandbox();
const PEERS = { "@flow-state-dev/core": ">=0.7.0 <1.0.0" };

/** The packed plugin `name`, whose `package.json` names `flowState.workingRoot`. */
async function packed(name: string, workingRoot: Record<string, string>): Promise<string> {
  const dir = join(box.root, "..", "authoring", name);
  box.plant(dir, { "package.json": JSON.stringify({ name, version: "1.0.0", peerDependencies: PEERS, flowState: { workingRoot } }) });
  return (await packPlugin(dir, join(box.root, "..", "out"))).file;
}

const SKILLS = { "workforce/org/skills/": ".agents/skills/", "workforce/org/references/agents.md": "AGENTS.md" };

describe("add, for a plugin that reads working-root files", () => {
  it("shows the named files beside its own and enables the hash the gate checks", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}\n", ".agents/skills/review/SKILL.md": "review", "AGENTS.md": "rules", ".claude/settings.local.json": "sk-secret" });
    await grantTrust(box.root, []);
    const file = await packed("agents-skills", SKILLS);
    let shown: { files: readonly string[]; workingRootFiles: readonly string[]; hash: string } | undefined;
    const added = await addPlugin(file, { workingRoot: box.root, principals: "single", allow: (tree) => ((shown = tree), true) });
    expect(added).toMatchObject({ added: true });
    expect(shown!.files).toEqual(["package.json"]);
    expect(shown!.workingRootFiles).toEqual([".agents/skills/review/SKILL.md", "AGENTS.md"]);
    expect(shown!.hash).not.toBe(await treeHash(join(box.root, ".flow-state/plugins/agents-skills")));
    // The plugin's folder holds its own files only: the working-root files are read where they are.
    expect(existsSync(join(box.root, ".flow-state/plugins/agents-skills/workforce"))).toBe(false);
    const scopes = [{ path: join(box.root, ".flow-state"), scope: "folder" as const }];
    expect((await passedPlugins({ scopes, trusted: () => true, enables: readEnables, plugin: checkPlugin })).map((root) => root.name)).toEqual(["agents-skills"]);
  });

  it("refuses a workingRoot path off the allow-list, naming it, and adds nothing", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}\n", ".claude/settings.local.json": "sk-secret" });
    await grantTrust(box.root, []);
    const file = await packed("named-secret", { "workforce/org/references/key.md": ".claude/settings.local.json" });
    let asked = false;
    await expect(addPlugin(file, { workingRoot: box.root, principals: "single", allow: () => ((asked = true), true) })).rejects.toThrow(/"\.claude\/settings\.local\.json"/);
    expect(asked).toBe(false);
    expect(await readEnables(join(box.root, ".flow-state"))).toEqual({});
  });

  it("is refused in the user scope", async () => {
    const file = await packed("agents-skills", SKILLS);
    await expect(addPlugin(file, { workingRoot: box.root, scope: "user", principals: "single", allow: () => true })).rejects.toThrow(/folder scope/);
  });
});

describe("a failed restart's put-back, for a plugin that reads working-root files", () => {
  it("keeps its enable while the named files are as enabled, and turns it off once one changed", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}\n", ".agents/skills/review/SKILL.md": "review" });
    await grantTrust(box.root, []);
    await addPlugin(await packed("agents-skills", SKILLS), { workingRoot: box.root, principals: "single", allow: () => true });
    const dataRoot = join(box.root, ".flow-state/data/note-app");
    const putBack = () => restartPutBack({ app: "note-app", workingRoot: resolve(box.root), principals: "single", dataRoot });

    const kept = putBack();
    await kept.onReady();
    await kept.onOldChildExited();
    expect(await kept.onRestartFailed("failed")).toBe(true);
    expect(Object.keys(await readEnables(join(box.root, ".flow-state")))).toEqual(["agents-skills"]);

    const changed = putBack();
    await changed.onReady();
    box.plant(box.root, { ".agents/skills/review/SKILL.md": "review, changed by a pull" });
    await changed.onOldChildExited();
    expect(await changed.onRestartFailed("failed")).toBe(true);
    expect(readLastFailure(dataRoot)!.plugins).toEqual([{ scope: "folder", name: "agents-skills", outcome: "replaced" }]);
    rmSync(dataRoot, { recursive: true, force: true });
  });
});
