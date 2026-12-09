/**
 * `atomicWriteFile`: the file is replaced whole, and a `mode` sets who may read the new file, so a
 * caller writing a secret never leaves it readable by others, not even for the moment before a
 * separate chmod.
 */
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { atomicWriteFile } from "../../src/internal";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
const folder = async () => {
  const dir = await mkdtemp(join(tmpdir(), "atomic-write-"));
  dirs.push(dir);
  return dir;
};

describe("atomicWriteFile", () => {
  it("writes the file with the mode it is given, replacing a file that was readable by others", async () => {
    const file = join(await folder(), "keys");
    await writeFile(file, "old", { mode: 0o644 });
    await atomicWriteFile(file, "new", { mode: 0o600 });
    expect(await readFile(file, "utf8")).toBe("new");
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });
});
