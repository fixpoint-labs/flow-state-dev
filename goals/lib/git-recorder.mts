/**
 * A shim `git` that records each start: put `dir` first on PATH, and a leg can
 * tell whether any git process ran by whether `started` exists (and read what
 * each was asked). The shim then runs this machine's real git.
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

/** The shim's folder, to put first on PATH, and the file each git start appends its arguments to. */
export interface GitRecorder {
  readonly dir: string;
  readonly started: string;
}

/** Install the shim under `tmp` (`tmp/shim/git`), recording to `tmp/git-started.txt`. */
export function gitStartRecorder(tmp: string): GitRecorder {
  const dir = join(tmp, "shim");
  const started = join(tmp, "git-started.txt");
  mkdirSync(dir, { recursive: true });
  const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(join(dir, "git"), `#!/bin/sh\necho "$@" >> "${started}"\nexec ${git} "$@"\n`);
  chmodSync(join(dir, "git"), 0o755);
  return { dir, started };
}
