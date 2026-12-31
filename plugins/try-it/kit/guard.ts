/**
 * Runs one command so that nothing it started outlives Workstation. A small process of its own stands
 * between the two, holding a pipe from Workstation: when the pipe closes, because the user pressed Stop or
 * Workstation ended in any way, a kill included, it ends the command and everything under it, and deletes
 * the copy it ran in.
 */
import { spawn, type ChildProcess } from "node:child_process";

/** The process between. It is handed to `node -e`, so it stands alone: plain JavaScript, nothing from this file. */
const BETWEEN = `
const { spawn, execFileSync } = require("node:child_process");
const { rmSync } = require("node:fs");
const [[file, ...args], copy] = JSON.parse(process.argv[1]);
const child = spawn(file, args, { stdio: ["ignore", "inherit", "inherit"] });
// All it has seen: one whose parent ended is under nothing any more, and may still start others.
const known = new Set();
const under = () => {
  const all = execFileSync("ps", ["-axo", "pid=,ppid=,pgid="], { encoding: "utf8" }).trim().split("\\n").map((line) => line.trim().split(/\\s+/).map(Number));
  const mine = new Set([process.pid, ...known]);
  for (let before = 0; before !== mine.size; ) {
    before = mine.size;
    for (const [pid, parent, group] of all) if (mine.has(parent) || mine.has(group)) mine.add(pid);
  }
  mine.delete(process.pid);
  return mine;
};
const send = (signal) => {
  try { for (const pid of under()) known.add(pid); } catch {}
  if (child.pid) known.add(child.pid);
  for (const pid of known) try { process.kill(pid, signal); } catch {}
};
const gone = () => [...known].every((pid) => { try { process.kill(pid, 0); return false; } catch { return true; } });
let code;
let ending = false;
let cut = false;
const end = () => {
  if (ending) return;
  ending = true;
  send("SIGTERM");
  const since = Date.now();
  const wait = setInterval(() => {
    if (!gone() && Date.now() - since < 3000) return;
    clearInterval(wait);
    send("SIGKILL");
    if (cut) try { process.chdir("/"); rmSync(copy, { recursive: true, force: true, maxRetries: 5 }); } catch {}
    process.exit(code ?? 0);
  }, 50);
};
const stop = () => { cut = true; end(); };
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, stop);
process.stdin.on("end", stop).on("error", stop).resume();
child.on("error", (error) => { console.error(error.code === "ENOENT" ? "There is no command named " + file + " on this computer." : error.message); process.exit(127); });
child.on("exit", (status) => { code = status ?? 1; end(); });
`;

export interface Guarded {
  readonly pid: number;
  /** How the command ended, once all it started has. */
  readonly ended: Promise<number>;
  stop(): Promise<void>;
}

/** Start `words` in `cwd`, inside the folder `copy`, with exactly `env`. `heard` gets what it prints. */
export function guarded(words: readonly string[], cwd: string, copy: string, env: Record<string, string>, heard: (text: string) => void): Guarded {
  // Its own group, so that a Ctrl-C meant for Workstation reaches it by the pipe alone.
  const child: ChildProcess = spawn(process.execPath, ["-e", BETWEEN, JSON.stringify([words, copy])], { cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
  child.stdin!.on("error", () => undefined);
  for (const stream of [child.stdout!, child.stderr!]) stream.setEncoding("utf8").on("data", heard);
  const ended = new Promise<number>((done) => {
    child.once("exit", (code) => done(code ?? 1));
    child.once("error", (error) => (heard(error.message), done(127)));
  });
  return { pid: child.pid ?? -1, ended, stop: async () => (child.stdin!.end(), void (await ended)) };
}
