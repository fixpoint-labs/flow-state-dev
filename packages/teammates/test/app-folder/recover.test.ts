/**
 * Going back after a change that stops the server from starting (`server/recover.ts`): the settings
 * return to the last good start's text, every kit added since is turned off (and none that ran),
 * and the failure is kept for the Settings screen. With nothing to go back to, nothing changes, so
 * the supervisor doesn't start the same failure again.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readLastFailure } from "../../server/admin-ops.ts";
import { initAppFolder } from "../../server/init.ts";
import { createKit } from "../../server/kits/share.ts";
import { recordGoodStart, recoverFromFailedStart } from "../../server/recover.ts";
import { readSettings } from "../../server/settings.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function folder(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "teammates-recover-"));
  roots.push(root);
  const appDir = join(root, "app");
  await initAppFolder(appDir);
  return appDir;
}

describe("recoverFromFailedStart", () => {
  it("puts the settings back, turns off the kits added since, and keeps the failure", async () => {
    const appDir = await folder();
    await createKit(appDir, "standup");
    await recordGoodStart(appDir, ["standup"]);
    const good = readFileSync(join(appDir, "teammates.json"), "utf8");

    writeFileSync(join(appDir, "teammates.json"), JSON.stringify({ ...readSettings(appDir), name: "Broken" }));
    await createKit(appDir, "release-notes");
    await createKit(appDir, "triage");

    expect(await recoverFromFailedStart(appDir, "kits/triage/kit.ts: boom")).toBe(true);
    const settings = readSettings(appDir);
    expect(settings.name).toBe(JSON.parse(good).name);
    expect(settings.disabledKits).toEqual(["release-notes", "triage"]);
    expect(readLastFailure(appDir)).toMatchObject({ message: "kits/triage/kit.ts: boom", disabledKits: ["release-notes", "triage"] });

    // Undone once: the same failure again has nothing left to undo.
    expect(await recoverFromFailedStart(appDir, "kits/triage/kit.ts: boom")).toBe(false);
  });

  it("changes nothing without a good start to go back to", async () => {
    const appDir = await folder();
    const before = readFileSync(join(appDir, "teammates.json"), "utf8");
    expect(await recoverFromFailedStart(appDir, "boom")).toBe(false);
    expect(readFileSync(join(appDir, "teammates.json"), "utf8")).toBe(before);
    expect(readLastFailure(appDir)).toBeNull();
  });

  it("restores the settings alone when no kit is new", async () => {
    const appDir = await folder();
    await recordGoodStart(appDir, []);
    const good = readFileSync(join(appDir, "teammates.json"), "utf8");
    writeFileSync(join(appDir, "teammates.json"), "{ \"name\": \"x\", \"harness\": \"nope\" }");
    expect(await recoverFromFailedStart(appDir, "bad harness")).toBe(true);
    expect(readFileSync(join(appDir, "teammates.json"), "utf8")).toBe(good);
    expect(readLastFailure(appDir)?.disabledKits).toEqual([]);
  });
});
