/**
 * `cursorStateRemover`: removing a worktree takes the state Cursor kept for
 * that path and no other. Stores are placed where the installed SDK's own
 * `getDefaultSdkStateRoot` names them (with `HOME` pointed at a scratch home),
 * never by a rule copied here, so a change to the SDK's layout fails these
 * tests rather than passing them against a stale guess. Every assertion
 * reads the disk.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { getDefaultSdkStateRoot } from "@cursor/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cursorStateRemover } from "../src/state-remover";
import { cursorShortLink, cursorWorkingDirectory } from "../src/workspace-alias";

let base: string;
let home: string;
const saved = { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR };

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "cursor-remover-")));
  home = join(base, "home");
  mkdirSync(home);
  process.env.TMPDIR = join(base, "tmp");
  mkdirSync(process.env.TMPDIR);
});

afterEach(() => {
  process.env.HOME = saved.HOME;
  if (saved.TMPDIR === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = saved.TMPDIR;
  rmSync(base, { recursive: true, force: true });
});

/** Seed one agent's state the way a Cursor run in `workspace` leaves it under `inHome`: its store, and its transcript. */
function seedAgent(workspace: string, inHome: string, agentId: string): { store: string; transcript: string } {
  process.env.HOME = inHome;
  const store = getDefaultSdkStateRoot(workspace);
  process.env.HOME = saved.HOME;
  mkdirSync(join(store, "agents", `agent-${createHash("sha256").update(agentId).digest("hex")}`), { recursive: true });
  writeFileSync(join(store, "index.db"), "sqlite");
  const transcript = join(dirname(dirname(store)), "agent-transcripts", agentId);
  mkdirSync(transcript, { recursive: true });
  writeFileSync(join(transcript, `${agentId}.jsonl`), "{}\n");
  return { store, transcript };
}

describe.skipIf(process.platform === "win32")("cursorStateRemover", () => {
  it("takes a removed path's store and transcripts, and keeps a path that flattens to the same project folder", async () => {
    const removed = join(base, "runs", "a", "b");
    const neighbour = join(base, "runs", "a-b");
    const ours = seedAgent(removed, home, "agent-1111");
    const theirs = seedAgent(neighbour, home, "agent-2222");
    // Both paths share one project folder: only the store and transcripts inside tell them apart.
    expect(dirname(dirname(ours.store))).toBe(dirname(dirname(theirs.store)));

    const left = await cursorStateRemover({ env: { HOME: home } })({ cwd: removed });

    expect(left).toEqual([]);
    expect(existsSync(ours.store)).toBe(false);
    expect(existsSync(ours.transcript)).toBe(false);
    expect(existsSync(theirs.store)).toBe(true);
    expect(existsSync(theirs.transcript)).toBe(true);

    await cursorStateRemover({ env: { HOME: home } })({ cwd: neighbour });
    // With both gone, nothing is left in the shared project folder, so it goes too.
    expect(existsSync(dirname(dirname(ours.store)))).toBe(false);
  });

  it("looks under the runs' own HOME, not this process's", async () => {
    const removed = join(base, "runs", "x");
    const elsewhere = seedAgent(removed, home, "agent-3333");
    process.env.HOME = join(base, "server-home");

    await cursorStateRemover({ env: { HOME: home } })({ cwd: removed });

    expect(existsSync(elsewhere.store)).toBe(false);
  });

  it("takes a deep path's store through its short link, and the link, but not a link repointed elsewhere", async () => {
    const deep = join(base, "r".repeat(100), "u".repeat(100), "n".repeat(60));
    mkdirSync(deep, { recursive: true });
    const link = await cursorWorkingDirectory(deep);
    expect(link).not.toBe(deep);
    const ours = seedAgent(link, home, "agent-4444");
    rmSync(deep, { recursive: true });

    await cursorStateRemover({ env: { HOME: home } })({ cwd: deep });

    expect(existsSync(ours.store)).toBe(false);
    expect(existsSync(link)).toBe(false);

    const other = join(base, "r".repeat(100), "u".repeat(100), "m".repeat(60));
    const otherLink = (await cursorShortLink(other))!;
    symlinkSync(join(base, "somewhere-else"), otherLink);
    await cursorStateRemover({ env: { HOME: home } })({ cwd: other });
    expect(lstatSync(otherLink).isSymbolicLink()).toBe(true);
  });

  it("still takes a deep path's short link when the SDK can't be loaded, and names the store", async () => {
    const deep = join(base, "r".repeat(100), "u".repeat(100), "k".repeat(60));
    mkdirSync(deep, { recursive: true });
    const link = await cursorWorkingDirectory(deep);
    seedAgent(link, home, "agent-6666");
    rmSync(deep, { recursive: true });

    const left = await cursorStateRemover({
      env: { HOME: home },
      importSdk: async () => {
        throw new Error("Cannot find module '@cursor/sdk'");
      },
    })({ cwd: deep });

    expect(left).toEqual([{ path: join(home, ".cursor", "projects"), reason: expect.stringContaining("could not be loaded") }]);
    expect(() => lstatSync(link)).toThrow();
  });

  it("names Cursor's state as left behind when the SDK can't be loaded to say where it is", async () => {
    seedAgent(join(base, "runs", "y"), home, "agent-5555");
    const left = await cursorStateRemover({
      env: { HOME: home },
      importSdk: async () => {
        throw new Error("Cannot find module '@cursor/sdk'");
      },
    })({ cwd: join(base, "runs", "y") });

    expect(left).toEqual([{ path: join(home, ".cursor", "projects"), reason: expect.stringContaining("could not be loaded") }]);
  });

  it("does nothing where Cursor never ran", async () => {
    expect(await cursorStateRemover({ env: { HOME: home } })({ cwd: join(base, "runs", "z") })).toEqual([]);
  });
});

