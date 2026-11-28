/**
 * `claudeCodeStateRemover`: removing a worktree takes Claude Code's project
 * folder for that path, and only when its transcripts prove the folder is
 * that path's. The folder names below are the ones a real Claude Code run
 * made (one short path, one past the 200-character cut); `/a/b` and `/a-b`
 * share a name, which is why the transcripts decide. Every assertion reads
 * the disk.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claudeCodeStateRemover } from "../src/sdk/state-remover";

let base: string;
let home: string;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "cc-remover-")));
  home = join(base, "home");
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

/** A transcript in `folder` whose lines record each of `cwds`, as a session that `cd`s does. */
function transcript(folder: string, session: string, cwds: readonly string[]): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${session}.jsonl`), cwds.map((cwd) => JSON.stringify({ type: "user", cwd, sessionId: session })).join("\n") + "\n");
}

const projects = () => join(home, ".claude", "projects");
const nameOf = (path: string) => path.replace(/[^a-zA-Z0-9]/g, "-");

describe("claudeCodeStateRemover", () => {
  it("takes the folder whose transcripts all ran in the removed path or below it", async () => {
    const removed = join(base, "runs", "tmp.dRTANB0aRz");
    const folder = join(projects(), nameOf(removed));
    transcript(folder, "s1", [removed, join(removed, "sub")]);
    transcript(join(folder, "s1", "subagents"), "agent-1", [removed]);

    expect(await claudeCodeStateRemover({ env: { HOME: home } })({ cwd: removed })).toEqual([]);
    expect(existsSync(folder)).toBe(false);
  });

  it("keeps a folder only another path shares the name of, and says nothing about it", async () => {
    const removed = join(base, "runs", "a", "b");
    const folder = join(projects(), nameOf(removed));
    transcript(folder, "s1", [join(base, "runs", "a-b")]);

    expect(await claudeCodeStateRemover({ env: { HOME: home } })({ cwd: removed })).toEqual([]);
    expect(existsSync(folder)).toBe(true);
  });

  it("keeps, and names, a folder that holds both paths' transcripts", async () => {
    const removed = join(base, "runs", "a", "b");
    const folder = join(projects(), nameOf(removed));
    transcript(folder, "s1", [removed]);
    transcript(folder, "s2", [join(base, "runs", "a-b")]);

    const left = await claudeCodeStateRemover({ env: { HOME: home } })({ cwd: removed });

    expect(left).toEqual([{ path: folder, reason: expect.stringContaining("another path's transcripts") }]);
    expect(existsSync(join(folder, "s1.jsonl"))).toBe(true);
  });

  it("keeps, and names, a folder no transcript in which names a working directory", async () => {
    const removed = join(base, "runs", "c");
    const folder = join(projects(), nameOf(removed), "memory");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "MEMORY.md"), "notes");

    const left = await claudeCodeStateRemover({ env: { HOME: home } })({ cwd: removed });

    expect(left).toEqual([{ path: join(projects(), nameOf(removed)), reason: expect.stringContaining("can't be told apart") }]);
    expect(existsSync(folder)).toBe(true);
  });

  it("finds a deep path's folder past the 200-character cut, and not a neighbour's under the same cut", async () => {
    const deep = join(base, ...Array.from({ length: 9 }, (_, i) => `segment-number-0${i}-abcdefghij`));
    const neighbour = `${deep}-other`;
    const ours = join(projects(), `${nameOf(deep).slice(0, 200)}-3qjwy5`);
    const theirs = join(projects(), `${nameOf(neighbour).slice(0, 200)}-7zzzzz`);
    expect(nameOf(deep).slice(0, 200)).toBe(nameOf(neighbour).slice(0, 200));
    transcript(ours, "s1", [deep]);
    transcript(theirs, "s2", [neighbour]);

    expect(await claudeCodeStateRemover({ env: { HOME: home } })({ cwd: deep })).toEqual([]);
    expect(existsSync(ours)).toBe(false);
    expect(existsSync(theirs)).toBe(true);
  });

  it("names a folder it can't read, and still judges the other candidates", async () => {
    const deep = join(base, ...Array.from({ length: 9 }, (_, i) => `segment-number-0${i}-abcdefghij`));
    const unreadable = join(projects(), `${nameOf(deep).slice(0, 200)}-aaaaaa`);
    const ours = join(projects(), `${nameOf(deep).slice(0, 200)}-bbbbbb`);
    mkdirSync(unreadable, { recursive: true });
    // A dangling link: reading what it points at throws.
    symlinkSync(join(base, "gone"), join(unreadable, "dangling"));
    transcript(ours, "s1", [deep]);

    const left = await claudeCodeStateRemover({ env: { HOME: home } })({ cwd: deep });

    expect(left).toEqual([{ path: unreadable, reason: expect.stringContaining("could not be read") }]);
    expect(existsSync(ours)).toBe(false);
  });

  it("looks in CLAUDE_CONFIG_DIR when the runs are given one", async () => {
    const config = join(base, "config");
    const removed = join(base, "runs", "d");
    const folder = join(config, "projects", nameOf(removed));
    transcript(folder, "s1", [removed]);

    await claudeCodeStateRemover({ env: { HOME: home, CLAUDE_CONFIG_DIR: config } })({ cwd: removed });

    expect(existsSync(folder)).toBe(false);
  });

  it("does nothing where Claude Code never ran", async () => {
    expect(await claudeCodeStateRemover({ env: { HOME: home } })({ cwd: join(base, "runs", "e") })).toEqual([]);
  });
});
