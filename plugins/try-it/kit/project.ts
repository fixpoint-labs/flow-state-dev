/** The user's project: its git folder, a branch of it, and a fresh copy of a branch. Read only: nothing here changes that folder. */
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { BlockContext } from "@flow-state-dev/core/types";
import { isStrictlyInside } from "@flow-state-dev/workspace";
import { guess, Refused, type Setup } from "../ui/rules";

const run = promisify(execFile);
const git = async (folder: string, ...args: string[]): Promise<string> => (await run("git", ["-C", folder, ...args], { maxBuffer: 1 << 24 })).stdout.trim();

/** The git folder Workstation is open on. */
export async function projectFolder(ctx: BlockContext): Promise<string> {
  const data = ctx.dataRoot;
  const at = data === undefined ? -1 : `${data}${sep}`.lastIndexOf(`${sep}.flow-state${sep}`);
  if (data === undefined || at === -1) throw new Refused("Workstation isn’t open on a folder, so there is no app to run.");
  const folder = resolve(data.slice(0, at) || sep);
  return git(folder, "rev-parse", "--show-toplevel").catch(() => {
    throw new Refused("This folder isn’t a git project, so there is no branch to run.");
  });
}

export interface Commit {
  readonly sha: string;
  readonly subject: string;
}
/** The newest commit of the local branch `branch`, or null when there is no such branch. */
export async function commitOf(folder: string, branch: string): Promise<Commit | null> {
  try {
    const sha = await git(folder, "rev-parse", "--verify", "--quiet", "--end-of-options", `refs/heads/${branch}^{commit}`);
    return { sha, subject: (await git(folder, "log", "-1", "--format=%s", sha)).slice(0, 200) };
  } catch {
    return null;
  }
}

/** What the project seems to start with. From the user's own folder, never from a branch: a branch must not choose what runs. */
export async function guessFor(folder: string): Promise<Setup> {
  const names = await readdir(folder);
  const scripts = await readFile(join(folder, "package.json"), "utf8").then((text) => (JSON.parse(text) as { scripts?: Record<string, unknown> }).scripts ?? {}).catch(() => ({}));
  const found = guess(scripts, names);
  // One that git holds is in the copy already, as the branch has it.
  const held = new Set((await git(folder, "ls-files", "--", ...found.files).catch(() => "")).split("\n"));
  return { ...found, files: found.files.filter((file) => !held.has(file)) };
}

/** A new folder with `sha` checked out, outside the project so that no tool in it finds the project's own files. */
export async function copyOf(folder: string, sha: string, files: readonly string[], made: (copy: string) => void): Promise<void> {
  const copy = await realpath(await mkdtemp(join(tmpdir(), "try-it-")));
  made(copy);
  const from = await git(folder, "rev-parse", "--path-format=absolute", "--git-common-dir");
  // `--shared`: it reads the project's history where it is, and has no file in common that it could change.
  await git(folder, "clone", "--quiet", "--shared", "--no-checkout", "--", from, copy);
  await git(copy, "checkout", "--quiet", "--detach", sha);
  // So that a push from the copy goes nowhere.
  await git(copy, "remote", "remove", "origin");
  for (const file of files) {
    const source = join(folder, file);
    if (!(await stat(source).then((found) => found.isFile(), () => false))) throw new Refused(`There is no file ${file} in your project to copy. Change the setup if it isn’t needed.`);
    const target = join(copy, file);
    // The branch chose what is in the copy: a folder there that is a link could lead the file somewhere else.
    const parent = await realpathOfNearest(dirname(target));
    if (parent !== copy && !isStrictlyInside(parent, copy)) throw new Refused(`${file} wasn’t copied: on this branch its folder is a link that leads out of the project.`);
    await mkdir(dirname(target), { recursive: true });
    await rm(target, { force: true, recursive: true });
    await copyFile(source, target, constants.COPYFILE_EXCL);
  }
}
/** The real place of `path`, or of the closest folder above it that exists. */
const realpathOfNearest = (path: string): Promise<string> => realpath(path).catch(() => realpathOfNearest(dirname(path)));
