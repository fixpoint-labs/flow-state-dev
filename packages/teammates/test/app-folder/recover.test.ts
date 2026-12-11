/**
 * Going back after a change that stops the server from starting (`server/recover.ts`): the settings
 * return to the last good start's text, and the failure is kept for the Settings screen. With nothing
 * to go back to, nothing changes, so the supervisor doesn't start the same failure again.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initAppFolder } from "../../server/init.ts";
import { readLastFailure, recordGoodStart, recoverFromFailedStart } from "../../server/recover.ts";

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
  it("puts the settings back as they last started, and keeps the failure", async () => {
    const appDir = await folder();
    await recordGoodStart(appDir);
    const good = readFileSync(join(appDir, "teammates.json"), "utf8");
    writeFileSync(join(appDir, "teammates.json"), '{ "name": "x", "workdir": "/gone" }');

    expect(await recoverFromFailedStart(appDir, "workdir: /gone is not a folder")).toBe(true);
    expect(readFileSync(join(appDir, "teammates.json"), "utf8")).toBe(good);
    expect(readLastFailure(appDir)).toMatchObject({ message: "workdir: /gone is not a folder" });

    // Undone once: the same failure again has nothing left to undo.
    expect(await recoverFromFailedStart(appDir, "workdir: /gone is not a folder")).toBe(false);
  });

  it("changes nothing without a good start to go back to", async () => {
    const appDir = await folder();
    const before = readFileSync(join(appDir, "teammates.json"), "utf8");
    expect(await recoverFromFailedStart(appDir, "boom")).toBe(false);
    expect(readFileSync(join(appDir, "teammates.json"), "utf8")).toBe(before);
    expect(readLastFailure(appDir)).toBeNull();
  });
});
