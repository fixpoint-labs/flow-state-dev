/**
 * A spawn hook for the Agent SDK that keeps hold of the Claude Code process, so
 * an aborted run can wait for that process to actually exit.
 *
 * Off Windows the process leads its own group, so a stop reaches what the
 * agent started too: abort sends the group `SIGTERM`, {@link TrackedProcess.kill}
 * `SIGKILL`. On Windows both reach the one process.
 *
 * Needed because the SDK ends its stream ~2s after abort whether or not the
 * process has gone, and the process writes the transcript until it exits: a
 * run resumed in that window finds no conversation. Otherwise it spawns as the
 * SDK's default does, keeping its own bounded stderr tail since a custom spawn
 * loses the SDK's. A grouped process misses a terminal's Ctrl-C and ends when
 * its stdin closes.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { signalProcessGroup } from "@flow-state-dev/workspace/internal";

/** What the SDK hands `spawnClaudeCodeProcess`. Declared here so the SDK stays an optional peer. */
export interface ClaudeCodeSpawnOptions {
  command: string;
  args: string[];
  cwd?: string;
  env: Record<string, string | undefined>;
  signal: AbortSignal;
}

/** The most stderr kept for error messages — the end of it, where a crash says why. */
const STDERR_TAIL_CHARS = 4_000;

/** One run's spawned process, observed. */
export interface TrackedProcess {
  /** The hook to pass as the SDK's `spawnClaudeCodeProcess`. */
  spawn: (options: ClaudeCodeSpawnOptions) => ChildProcess;
  /**
   * Resolves once the spawned process has exited. `null` when nothing was
   * spawned through {@link TrackedProcess.spawn} — a scripted `query`, or an
   * SDK that never reached its spawn.
   */
  exited: () => Promise<void> | null;
  /**
   * Send the spawned process's group `SIGKILL` (off Windows; the process
   * alone on Windows), and resolve once the process has exited. The group is
   * signalled even when the process has already exited, since what it started
   * can outlive it. Resolves at once when nothing was spawned or the process
   * never started.
   */
  kill: () => Promise<void>;
  /** The end of what the process wrote to stderr, trimmed; `""` when nothing. */
  stderrTail: () => string;
}

/** Whether the process gets its own group (`detached`), which is every platform but Windows. */
const OWN_GROUP = process.platform !== "win32";

/**
 * What node's `signal` spawn option does, aimed at the group: on abort, send
 * the group `SIGTERM` and emit the `AbortError` node would, so the SDK sees
 * the abort it expects. Node's option would signal only the one pid.
 */
function forwardAbortToGroup(child: ChildProcess, signal: AbortSignal): void {
  const onAbort = () => {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
    if (!signalProcessGroup(child.pid, "SIGTERM")) return;
    const error = new Error("The operation was aborted", { cause: signal.reason });
    error.name = "AbortError";
    child.emit("error", Object.assign(error, { code: "ABORT_ERR" }));
  };
  if (signal.aborted) {
    process.nextTick(onAbort);
    return;
  }
  signal.addEventListener("abort", onAbort, { once: true });
  child.once("exit", () => signal.removeEventListener("abort", onAbort));
}

/** Create a {@link TrackedProcess} for one run. */
export function trackProcess(): TrackedProcess {
  let exited: Promise<void> | null = null;
  let child: ChildProcess | null = null;
  let gone = false;
  let tail = "";
  return {
    spawn: (options) => {
      const spawned = spawn(options.command, options.args, {
        cwd: options.cwd,
        env: options.env,
        // Windows has no process group to signal: node's own abort handling.
        ...(OWN_GROUP ? { detached: true } : { signal: options.signal }),
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      child = spawned;
      if (OWN_GROUP) forwardAbortToGroup(spawned, options.signal);
      // Read, so a chatty process can never block on a full pipe.
      spawned.stderr?.setEncoding("utf8");
      spawned.stderr?.on("data", (chunk: string) => {
        tail = (tail + chunk).slice(-STDERR_TAIL_CHARS);
      });
      // `close` would also wait for grandchildren holding the pipes open;
      // `exit` is the process itself, which is what owns the transcript.
      //
      // `error` stands in only when the process never started (a missing
      // executable has no `pid` and never exits). It is NOT an exit otherwise:
      // node also emits `error` the moment the forwarded `signal` aborts, which
      // is before the process it is killing has gone.
      exited = new Promise<void>((resolve) => {
        spawned.once("exit", () => {
          gone = true;
          resolve();
        });
        spawned.on("error", () => {
          if (spawned.pid === undefined) {
            gone = true;
            resolve();
          }
        });
      });
      return spawned;
    },
    exited: () => exited,
    kill: async () => {
      if (child === null || exited === null || child.pid === undefined) return;
      if (OWN_GROUP) signalProcessGroup(child.pid, "SIGKILL");
      else if (!gone) child.kill("SIGKILL");
      await exited;
    },
    stderrTail: () => tail.trim(),
  };
}
