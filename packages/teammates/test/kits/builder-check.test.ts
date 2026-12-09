/**
 * Kit Builder's check: what `teammates start` would make of the app folder's kits, run without
 * restarting the server or changing the folder. It reads each kit's `kit.json`, merges the team the
 * kits bring and loads its code, reads the merged tree as the workforce kit does, and builds the
 * screens; every problem names the kit file it came from, as `kits/<name>/…`. It runs in a process
 * of its own, so a kit file fixed since the last check is read afresh.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { folderFingerprint } from "../../server/admin-ops.ts";
import { initAppFolder } from "../../server/init.ts";
import { checkKits } from "../../server/kits/load.ts";
import { createKit } from "../../server/kits/share.ts";
import { GREETER, writeKit } from "./fixture.ts";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function appFolder(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "teammates-check-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const appDir = join(root, "app");
  await initAppFolder(appDir);
  return appDir;
}

/** A page that draws a heading, importing the UI SDK as a kit's screens do. */
const SCREENS = 'import { Card, defineScreens } from "@flow-state-dev/teammates/ui";\n\nfunction Page() {\n  return <Card title="Hi" />;\n}\n\nexport default defineScreens({ pages: [{ id: "hi", label: "Hi", component: Page }] });\n';

// Each check starts a process and loads the team in it: a few seconds each.
describe("Kit Builder's check", { timeout: 30_000 }, () => {
  it("passes a kit with a worker, a tool, code and a screen, and changes nothing in the folder", async () => {
    const appDir = await appFolder();
    writeKit(appDir, "greeter", { ...GREETER, "components.tsx": SCREENS });
    const before = folderFingerprint(appDir);
    expect(await checkKits(appDir, ["greeter"])).toEqual({ ok: true, problems: [], kits: ["greeter"] });
    expect(folderFingerprint(appDir), "the check writes nothing in the app folder").toBe(before);
  });

  it("names the kit file of each problem, as kits/<name>/…", async () => {
    const appDir = await appFolder();
    writeKit(appDir, "broken", {
      "workforce/blocks/leaky.ts": 'import pad from "left-pad";\nexport default pad;\n',
      "components.tsx": 'import "lodash";\nexport default {};\n',
    });
    const result = await checkKits(appDir, ["broken"]);
    expect(result.ok).toBe(false);
    expect(result.problems.join("\n")).toContain('kits/broken/workforce/blocks/leaky.ts imports "left-pad"');
    expect(result.problems.join("\n")).not.toContain(appDir);
  });

  it("names a screen that doesn't build, and a stray file the team would refuse", async () => {
    const appDir = await appFolder();
    writeKit(appDir, "screens", { "components.tsx": 'import "lodash";\nexport default {};\n', "workforce/teams/teammates/notes.txt": "stray" });
    const problems = (await checkKits(appDir, ["screens"])).problems.join("\n");
    expect(problems).toContain("kits/screens/components.tsx");
    expect(problems).toContain('"lodash"');
    expect(problems).toContain("kits/screens/workforce/teams/teammates/notes.txt");
  });

  // The team is built as a start builds it, so a worker that names a tool nothing registers fails here, not at the restart.
  it("names a worker whose tools line names a tool nothing registers", async () => {
    const appDir = await appFolder();
    writeKit(appDir, "typo", { "workforce/teams/teammates/workers/typo/WORKER.md": "---\nname: Typo\ndescription: Names a tool that isn't there.\ntools: [gret]\n---\n\nHi.\n" });
    const problems = (await checkKits(appDir, ["typo"])).problems.join("\n");
    expect(problems).toContain('names tool "gret"');
    expect(problems).toContain("teammates.typo");
  });

  it("names a kit.json that doesn't read", async () => {
    const appDir = await appFolder();
    writeKit(appDir, "bad-manifest", {}, { version: "one" });
    expect((await checkKits(appDir, ["bad-manifest"])).problems.join("\n")).toMatch(/kits\/bad-manifest\/kit\.json: "version"/);
  });

  it("reads a file fixed since the last check afresh", async () => {
    const appDir = await appFolder();
    const kit = await createKit(appDir, "fixed");
    writeFileSync(join(kit, "workforce", "blocks.ts"), "");
    writeFileSync(join(kit, "kit.ts"), "throw new Error('kit.ts broke');\n");
    expect((await checkKits(appDir, ["fixed"])).problems.join("\n")).toContain("kit.ts broke");
    writeFileSync(join(kit, "kit.ts"), 'import { defineKit, workforce } from "@flow-state-dev/teammates";\nexport default defineKit({ name: "fixed", requires: [workforce], contributes: () => ({}), install: () => ({ flows: [] }) });\n');
    rmSync(join(kit, "workforce", "blocks.ts"));
    expect(await checkKits(appDir, ["fixed"])).toEqual({ ok: true, problems: [], kits: ["fixed"] });
  });

  it("says when a kit is turned off, so a restart wouldn't load it", async () => {
    const appDir = await appFolder();
    await createKit(appDir, "quiet");
    writeFileSync(join(appDir, "teammates.json"), JSON.stringify({ disabledKits: ["quiet"] }));
    expect(await checkKits(appDir, ["quiet"])).toEqual({ ok: false, problems: [expect.stringMatching(/kits\/quiet is turned off/)], kits: [] });
  });
});
