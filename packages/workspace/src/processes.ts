/**
 * The long-running processes a host runs for its worktrees: a dev server a
 * user tests against, say. The host owns them, not the turn that wanted
 * one, so a process runs until someone stops it or its worktree is removed.
 *
 * An app declares what may run (`LocalWorkspaceHostOptions.processes`), by
 * name; the host starts one by that name in a worktree it lists. Each runs:
 *
 * - in the worktree, from the declared command, with no shell;
 * - in a process group of its own, detached, so it outlives the call (and
 *   the host process) that started it, and stopping the group stops what it
 *   started too;
 * - with the host's child environment (`./child-env`) plus the names the
 *   declaration passes, never the server's whole environment, and with a
 *   free loopback port as `PORT` when the declaration asks for one;
 * - writing its output to a log beside its record.
 *
 * The registry lives on disk under the host's root, so a restarted host and
 * `fsdev worktrees` read the same one:
 *
 * ```
 * <root>/.processes/declared.json   the names a host on this root declared, and their commands
 * <root>/.processes/<key>.json      one running process: its worktree, name, group, port and log
 * <root>/.processes/<key>.log       what it wrote
 * ```
 *
 * A record is kept only while its process is still the one it started: the
 * same id with the same start time, and not ended. Reading the registry drops
 * every other record, so a host restart lists the live ones again and
 * forgets the dead. A stop sends SIGTERM, then SIGKILL (`./process-group`).
 */
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { run, startDetached } from "./exec";
import { acquireLock, HOST_LOCK_BOUNDS, releaseLock } from "./lock";
import { stopProcessGroups } from "./process-group";

/** A command a host may run in its worktrees. See `LocalWorkspaceHostOptions.processes`. */
export interface WorkspaceProcess {
  /** The program and its arguments, run in the worktree without a shell. */
  command: readonly [string, ...string[]];
  /** Pick a free loopback port and pass it to the command as `PORT`. */
  port?: boolean;
  /**
   * Names of the host's environment the command may see, beyond the base
   * every child gets (`PATH`, `HOME`, locale, proxy and CA settings). Names
   * only: nothing else of the host's environment reaches it.
   */
  pass?: readonly string[];
}

/** One process a host runs for a worktree, as its record says. */
export interface HostProcess {
  /** The name it was declared under. */
  name: string;
  /** The worktree it runs in. */
  cwd: string;
  /** The worktree's place, as `ListedWorktree.place` names it. */
  place: readonly string[];
  /** Its process id, which is also its process group's. */
  pid: number;
  /** The port it was given as `PORT`; `null` when its declaration asked for none. */
  port: number | null;
  /** The file its output goes to. */
  log: string;
  /** When it started, as the process table says: with `pid`, which process it is. */
  startedAt: string;
}

/** The registry's directory under the host's root. Dot-prefixed, so no place is named over it. */
const PROCESSES_DIR = ".processes";
const DECLARED_FILE = "declared.json";
/** A declared name: it is part of a file name and of what a user types. */
const PROCESS_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
/** How long reading one process's start time may take. */
const PS_TIMEOUT_MS = 10_000;

/** Throw unless `name` can name a process. */
function assertProcessName(name: string): void {
  if (!PROCESS_NAME.test(name)) {
    throw new Error(`"${name}" can't name a process: lowercase letters, digits and dashes, starting with a letter or digit.`);
  }
}

/**
 * Write the names a host declares to the root, beside the ones other hosts
 * on it declared, so `fsdev worktrees` can start one by name.
 */
export function recordDeclaredProcesses(root: string, processes: Record<string, WorkspaceProcess>): void {
  for (const name of Object.keys(processes)) assertProcessName(name);
  const dir = join(root, PROCESSES_DIR);
  const known = declaredProcesses(root);
  const merged = JSON.stringify({ ...known, ...processes }, null, 2);
  if (merged === JSON.stringify(known, null, 2)) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, DECLARED_FILE), merged);
}

/** The processes hosts on `root` declared: what `fsdev worktrees --serve` starts by name. Empty when none did. */
export function declaredProcesses(root: string): Record<string, WorkspaceProcess> {
  try {
    return JSON.parse(readFileSync(join(root, PROCESSES_DIR, DECLARED_FILE), "utf8")) as Record<string, WorkspaceProcess>;
  } catch {
    return {};
  }
}

/** The record's file name, without its extension: the worktree's digest and the name. */
function keyOf(cwd: string, name: string): string {
  return `${createHash("sha256").update(cwd).digest("hex").slice(0, 16)}-${name}`;
}

/** When process `pid` started, as the process table says; `null` when there is none, or it has ended. */
async function startTime(pid: number): Promise<string | null> {
  try {
    const { stdout } = await run("ps", ["-o", "stat=", "-o", "lstart=", "-p", String(pid)], { cwd: "/", timeoutMs: PS_TIMEOUT_MS });
    const line = stdout.trim();
    if (line === "" || line.startsWith("Z")) return null;
    return line.replace(/^\S+\s+/, "");
  } catch {
    return null;
  }
}

/**
 * The processes recorded under `root` whose process is still the one they
 * started, for the worktree at `cwd` (every worktree's when omitted). Every
 * other record is dropped.
 */
export async function hostProcesses(root: string, cwd?: string): Promise<HostProcess[]> {
  const dir = join(root, PROCESSES_DIR);
  if (!existsSync(dir)) return [];
  const live: HostProcess[] = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".json") || file === DECLARED_FILE) continue;
    let record: HostProcess;
    try {
      record = JSON.parse(readFileSync(join(dir, file), "utf8")) as HostProcess;
    } catch {
      continue;
    }
    if (cwd !== undefined && record.cwd !== cwd) continue;
    if ((await startTime(record.pid)) === record.startedAt) live.push(record);
    else rmSync(join(dir, file), { force: true });
  }
  return live;
}

/**
 * Start `declaration` as `name` in the worktree at `cwd`, or hand back the one
 * already running there under that name.
 */
export async function startHostProcess(
  root: string,
  worktree: { cwd: string; place: readonly string[] },
  name: string,
  declaration: WorkspaceProcess,
): Promise<HostProcess> {
  assertProcessName(name);
  const dir = join(root, PROCESSES_DIR);
  mkdirSync(dir, { recursive: true });
  const key = keyOf(worktree.cwd, name);
  const lease = await acquireLock(join(dir, `${key}.lock`), HOST_LOCK_BOUNDS, { what: `the ${name} process of ${worktree.cwd}` });
  try {
    const running = (await hostProcesses(root, worktree.cwd)).find((entry) => entry.name === name);
    if (running !== undefined) return running;
    const port = declaration.port === true ? await freePort() : null;
    const log = join(dir, `${key}.log`);
    const logFd = openSync(log, "a");
    let pid: number;
    try {
      const [file, ...args] = declaration.command;
      pid = await startDetached(file, args, {
        cwd: worktree.cwd,
        logFd,
        ...(declaration.pass !== undefined ? { pass: declaration.pass } : {}),
        ...(port !== null ? { env: { PORT: String(port) } } : {}),
      });
    } finally {
      closeSync(logFd);
    }
    const startedAt = await startTime(pid);
    if (startedAt === null) throw new Error(`the ${name} process in ${worktree.cwd} ended as it started; its log is ${log}.`);
    const record: HostProcess = { name, cwd: worktree.cwd, place: worktree.place, pid, port, log, startedAt };
    writeFileSync(join(dir, `${key}.json`), JSON.stringify(record, null, 2));
    return record;
  } finally {
    releaseLock(lease);
  }
}

/**
 * Stop the processes running for the worktree at `cwd` (only `name`, when
 * given): SIGTERM to each group, then SIGKILL after the grace, then drop the
 * records. The ones stopped.
 */
export async function stopHostProcesses(root: string, cwd: string, name?: string): Promise<HostProcess[]> {
  const stopping = (await hostProcesses(root, cwd)).filter((entry) => name === undefined || entry.name === name);
  await stopProcessGroups(stopping.map((entry) => entry.pid));
  for (const entry of stopping) rmSync(join(root, PROCESSES_DIR, `${keyOf(entry.cwd, entry.name)}.json`), { force: true });
  return stopping;
}

/** A loopback port nothing listens on now: `preferred` when it is free, else one the system picks. */
export async function freePort(preferred?: number): Promise<number> {
  if (preferred !== undefined) {
    try {
      return await listenAndRelease(preferred);
    } catch {
      // Something holds it: another port will do.
    }
  }
  return listenAndRelease(0);
}

/** Listen on `port` on loopback and close at once: the port it got, or the bind error. */
function listenAndRelease(port: number): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });
}
