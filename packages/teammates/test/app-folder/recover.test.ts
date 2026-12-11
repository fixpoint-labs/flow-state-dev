/**
 * Going back after a change that stops the server from starting (`server/recover.ts`): the folder's
 * settings return to the last good start's text. Only the settings: the failure is the app kit's to
 * record (`last-failure.json`, written by its `start` alone), so nothing here writes one. With nothing
 * to go back to, nothing changes.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { recordGoodStart, recoverFromFailedStart } from "../../server/recover.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A folder with `.flow-state/settings.json`, and its data root. */
function folder(settings = '{ "teammates": { "name": "Good" } }\n'): { root: string; dataRoot: string; file: string } {
  const root = mkdtempSync(join(tmpdir(), "teammates-recover-"));
  roots.push(root);
  mkdirSync(join(root, ".flow-state"));
  const file = join(root, ".flow-state", "settings.json");
  writeFileSync(file, settings);
  return { root, dataRoot: join(root, ".flow-state", "data", "teammates"), file };
}

describe("recoverFromFailedStart", () => {
  it("puts the settings back as they last started, and writes no failure record", async () => {
    const { root, dataRoot, file } = folder();
    await recordGoodStart(root, dataRoot);
    const good = readFileSync(file, "utf8");
    writeFileSync(file, '{ "teammates": { "name": "Broken" } }\n');

    expect(await recoverFromFailedStart(root, dataRoot)).toBe(true);
    expect(readFileSync(file, "utf8")).toBe(good);
    expect(existsSync(join(dataRoot, "last-failure.json"))).toBe(false);
    expect(readdirSync(dataRoot)).toEqual(["last-good.json"]);

    // Undone once: the same failure again has nothing left to undo.
    expect(await recoverFromFailedStart(root, dataRoot)).toBe(false);
  });

  it("changes nothing without a good start to go back to", async () => {
    const { root, dataRoot, file } = folder();
    const before = readFileSync(file, "utf8");
    expect(await recoverFromFailedStart(root, dataRoot)).toBe(false);
    expect(readFileSync(file, "utf8")).toBe(before);
  });
});
