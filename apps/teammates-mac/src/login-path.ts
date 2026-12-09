/**
 * The PATH a person's Terminal has. An app opened from the Dock or Finder starts with launchd's short
 * PATH (`/usr/bin:/bin:/usr/sbin:/sbin`), where git from Homebrew, the `claude`, `codex` and
 * `cursor-agent` commands, and a setup command's tools aren't. So the app asks the person's login
 * shell for its PATH once at start, as Terminal would set it up, and runs Teammates with that.
 */
import { execFile } from "node:child_process";

/** Around the PATH the shell prints, so a profile that prints its own lines can't be taken for it. */
const MARK = "__TEAMMATES_PATH__";

/** Where tools live on a Mac when the shell can't be asked: Homebrew on Apple silicon and Intel, then the system's. */
export const FALLBACK_PATH = ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/** The PATH between the marks in `output`, or `undefined` when the shell didn't print one. */
export function pathFromShellOutput(output: string): string | undefined {
  const start = output.indexOf(MARK);
  const end = output.indexOf(MARK, start + MARK.length);
  if (start === -1 || end === -1) return undefined;
  const path = output.slice(start + MARK.length, end).trim();
  return path === "" ? undefined : path;
}

/** `first`'s entries, then each of `rest`'s not already there: one PATH, nothing twice, nothing empty. */
export function joinPaths(...parts: ReadonlyArray<string | readonly string[] | undefined>): string {
  const seen: string[] = [];
  for (const part of parts) {
    if (part === undefined) continue;
    for (const entry of typeof part === "string" ? part.split(":") : part) if (entry !== "" && !seen.includes(entry)) seen.push(entry);
  }
  return seen.join(":");
}

/**
 * The login shell's PATH (`$SHELL -ilc`), or `undefined` when it doesn't answer within `timeoutMs`
 * or fails: a profile that waits for input, or a broken one, must not keep the app from starting.
 */
export function loginShellPath(shell: string, timeoutMs = 5000): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(shell, ["-ilc", `printf '%s%s%s' '${MARK}' "$PATH" '${MARK}'`], { timeout: timeoutMs, encoding: "utf8", env: { ...process.env, TERM: "dumb" } }, (error, stdout) => {
      resolve(error === null ? pathFromShellOutput(stdout) : pathFromShellOutput(stdout ?? ""));
    });
  });
}
