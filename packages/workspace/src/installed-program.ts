/**
 * The user's own install of a program a package carries a copy of, when it is
 * the newer of the two: `newerInstalledProgram()`. A coding agent's package
 * pins its copy, and the copy knows no model released after it; the user's
 * install updates itself.
 */
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import { harnessEnv } from "@flow-state-dev/core/harness";
import { WORKSPACE_BASE_PASS } from "./child-env";

/** How long a program gets to say its version. */
const VERSION_TIMEOUT_MS = 5_000;

/** Each program's answer, kept until its file changes: an update is seen without a restart, and a program that didn't change isn't started again. */
const versions = new Map<string, Promise<string | null>>();

/**
 * The `name` on `env`'s `PATH`, or in `~/.local/bin` (which an app opened from
 * a desktop has no `PATH` to), when its `--version` is above `bundled` with
 * the same major number. The first one found is the one a terminal runs, so it
 * alone is asked.
 *
 * @param name The program: `claude`.
 * @param bundled The carried copy's version: `2.1.358`. `null` when it can't be told, which keeps the copy.
 * @param env The environment the program runs with. Asking its version uses only {@link WORKSPACE_BASE_PASS} of it.
 * @returns The program's path, or `null` to use the carried copy. Never throws.
 */
export async function newerInstalledProgram(name: string, bundled: string | null, env: Readonly<Record<string, string>>): Promise<string | null> {
  const carried = versionIn(bundled ?? "");
  if (carried === null) return null;
  const file = process.platform === "win32" ? `${name}.exe` : name;
  // A relative entry would be read from the server's own folder, not the user's choice of program.
  const dirs = [...(env.PATH ?? "").split(delimiter), ...(env.HOME ? [join(env.HOME, ".local", "bin")] : [])].filter(isAbsolute);
  for (const dir of dirs) {
    const path = join(dir, file);
    const found = await stat(path).then(async (at) => (at.isFile() && (await access(path, constants.X_OK).then(() => true)) ? at : null)).catch(() => null);
    if (found === null) continue;
    const key = `${path}\0${found.ino}\0${found.mtimeMs}\0${found.size}`;
    let reading = versions.get(key);
    if (reading === undefined) versions.set(key, (reading = readVersion(path, env)));
    const said = await reading;
    // No answer may be a busy machine, so it isn't kept.
    if (said === null) versions.delete(key);
    const own = versionIn(said ?? "");
    return own !== null && own[0] === carried[0] && isAbove(own, carried) ? path : null;
  }
  return null;
}

/** What `path --version` prints, or `null`. It is started with no credential: nothing is known about it yet, and it may be turned down. */
function readVersion(path: string, env: Readonly<Record<string, string>>): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(path, ["--version"], { env: harnessEnv({ pass: WORKSPACE_BASE_PASS, env }), timeout: VERSION_TIMEOUT_MS, killSignal: "SIGKILL", windowsHide: true }, (error, stdout) => resolve(error ? null : stdout)).stdin?.end();
  });
}

/** The release named in `text`, as three numbers: `codex-cli 0.180.0`. A prerelease names none. */
function versionIn(text: string): [number, number, number] | null {
  const match = /(?:^|\s)v?(\d+)\.(\d+)\.(\d+)(?=\s|$)/.exec(text);
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isAbove(a: [number, number, number], b: [number, number, number]): boolean {
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
}
