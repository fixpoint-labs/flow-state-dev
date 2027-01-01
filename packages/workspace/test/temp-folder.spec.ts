// FIX-3506.
/**
 * A run in an empty folder of its own (`{ kind: "folder" }`).
 *
 * Why it matters: what a run leaves in its folder may help a later one, so folders are kept. Nothing else ever
 * removes them, so they must not grow without end either, and one still in use, or whose run may be waiting for
 * a person, must never go.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { localWorkspaceHost } from "../src/index";
import { worktreeLockPath } from "../src/occupancy";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

it("keeps the newest 50 folders and what is in them, and never drops one in use or one a run may still wait in", async () => {
  const root = mkdtempSync(join(tmpdir(), "temp-folder-"));
  dirs.push(root);
  const host = localWorkspaceHost({ root, remotes: { allow: [] }, source: () => ({ kind: "folder" }) });
  const make = async (n: number) => (await host.provision({ kind: "folder" }, { place: [`run-${n}`] })).cwd;
  const days = (path: string, ago: number) => utimesSync(path, new Date(Date.now() - ago * 86_400_000), new Date(Date.now() - ago * 86_400_000));

  const old: string[] = [];
  for (let n = 0; n < 50; n++) old.push(await make(n));
  expect(readdirSync(old[0]!)).toEqual([]);
  writeFileSync(join(old[0]!, "idea.png"), "x");
  // One more than are kept, but all of them are from today.
  await make(50);
  expect(old.every((path) => existsSync(path))).toBe(true);

  // Three weeks on, a run may still be waiting for its answer: it holds no lock then.
  old.forEach((path) => days(path, 21));
  await make(52);
  expect(old.every((path) => existsSync(path))).toBe(true);

  // Now three too many. The first is the oldest, then the second: that one's run still holds it.
  old.forEach((path, n) => days(path, 100 - n));
  writeFileSync(worktreeLockPath(old[1]!), "held");
  // Asked for again, a folder comes back as it was left, and nothing goes for it.
  expect(await make(0)).toBe(old[0]);
  expect(readdirSync(old[0]!)).toEqual(["idea.png"]);
  await make(51);
  expect(old.filter((path) => !existsSync(path))).toEqual([old[2], old[3]]);
});
