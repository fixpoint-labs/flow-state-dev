/**
 * The one place this package spawns a child process.
 *
 * Every call bounds itself with a wall clock, which is required rather than
 * defaulted: a `git ls-remote` that has not answered in a minute is broken,
 * while a first fetch of a large repository legitimately takes many, and one
 * number cannot be right for both. Making it required forces the caller to say
 * which kind of wait it is.
 *
 * No child inherits this process's whole environment: each starts from the
 * allowlist in `./child-env`, so a host's secrets reach one only when its
 * caller names them.
 *
 * Kept as a module of its own so a test can watch every process this package
 * starts — which is how "refused before any git process" is checked rather
 * than asserted.
 *
 * Exported from the package too: harness-manager re-exports it, and hosts
 * that run their own `gh` or `git` calls beside a run use it rather than a
 * copy of their own.
 */
import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { childEnv } from "./child-env";

const execFileAsync = promisify(execFile);

export interface RunOptions {
  cwd: string;
  /**
   * The wall clock, in milliseconds. `execFile` sends `SIGTERM` when it
   * elapses and the promise rejects, so the caller sees a failure rather than
   * a hang.
   */
  timeoutMs: number;
  /**
   * Variables to set on the child. It never inherits this process's whole
   * environment: it starts from `WORKSPACE_BASE_PASS` and `pass` (see
   * `./child-env`), and these are set over them, unfiltered: a credential
   * named here reaches the child whatever `pass` says.
   */
  env?: Record<string, string>;
  /**
   * Names the child may see from this process's environment beyond
   * `WORKSPACE_BASE_PASS`: `HOST_GIT_PASS` for the host's own git,
   * `HOST_REMOTE_PASS` for its remote calls. Nothing else of the host's is
   * passed.
   */
  pass?: readonly string[];
  /**
   * Pass the host's `GIT_CONFIG_KEY_<n>` pairs that can carry a credential
   * (`http.*`, `credential.*`, `url.*`, `remote.*`). Set only on the host's remote calls,
   * beside `HOST_REMOTE_PASS`; without it those pairs are dropped.
   */
  gitCredentials?: boolean;
  /**
   * Cancellation, where interrupting is safe. Never passed on a call that
   * makes a worktree: a `worktree add` killed halfway leaves a tree the next
   * provision has to disentangle. A listing that writes nothing has no such
   * problem.
   */
  signal?: AbortSignal;
  maxBuffer?: number;
  /** Written to the process's standard input, which is then closed. */
  input?: string | Uint8Array;
  /**
   * Each line of standard output, as it arrives, without its `\n`. Given,
   * the output is handed over line by line and never buffered, so
   * `maxBuffer` does not apply and the result's `stdout` is empty.
   */
  onLine?: (line: string) => void;
}

/** Run `file` with `args`, resolving with its output or rejecting on a non-zero exit. */
export async function run(
  file: string,
  args: string[],
  options: RunOptions,
): Promise<{ stdout: string; stderr: string }> {
  if (options.onLine !== undefined) return await runByLine(file, args, options, options.onLine);
  const pending = execFileAsync(file, args, {
    cwd: options.cwd,
    timeout: options.timeoutMs,
    maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
    env: childEnv(options),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  });
  if (options.input !== undefined) pending.child.stdin?.end(options.input);
  const result = await pending;
  return { stdout: String(result.stdout), stderr: String(result.stderr) };
}

/**
 * `run`, with standard output as bytes: for output that needn't be text, such
 * as a blob's content, which decoding would change. Line-by-line output
 * (`onLine`) doesn't apply.
 */
export async function runBytes(
  file: string,
  args: string[],
  options: Omit<RunOptions, "onLine">,
): Promise<{ stdout: Buffer; stderr: string }> {
  const pending = execFileAsync(file, args, {
    cwd: options.cwd,
    timeout: options.timeoutMs,
    maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
    env: childEnv(options),
    encoding: "buffer",
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  });
  if (options.input !== undefined) pending.child.stdin?.end(options.input);
  const result = await pending;
  return { stdout: result.stdout, stderr: result.stderr.toString("utf8") };
}

/** The most of a by-line run's standard error kept for its failure: the end of it, where the error is. */
const STDERR_KEPT = 64 * 1024;

/**
 * `run`, with standard output handed to `onLine` as it arrives. A failure
 * rejects the way `execFile`'s does: `code` is the exit code, `signal` the
 * signal that ended it, `killed` set when the wall clock did, and `stderr`
 * the last of what it wrote there.
 *
 * The command runs in a process group of its own (outside Windows), and the
 * wall clock kills that whole group: a command that starts children (a shell
 * script, a package manager's lifecycle scripts) can't outlive its budget
 * through them, or keep the run from settling by holding its output open.
 */
async function runByLine(
  file: string,
  args: string[],
  options: RunOptions,
  onLine: (line: string) => void,
): Promise<{ stdout: string; stderr: string }> {
  const ownGroup = process.platform !== "win32";
  const child = spawn(file, args, {
    cwd: options.cwd,
    env: childEnv(options),
    stdio: ["pipe", "pipe", "pipe"],
    detached: ownGroup,
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  });
  let timedOut = false;
  const stop = (): void => {
    try {
      if (ownGroup && child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      else child.kill("SIGKILL");
    } catch {
      // Already gone.
    }
    // A descendant that left the group can still hold the pipes; let go of them.
    child.stdout.destroy();
    child.stderr.destroy();
  };
  const clock = setTimeout(() => {
    timedOut = true;
    stop();
  }, options.timeoutMs);
  child.stdin.end(options.input);
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_KEPT);
  });
  let failed: unknown;
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on("line", (line) => {
    if (failed !== undefined) return;
    try {
      onLine(line);
    } catch (error) {
      failed = error;
      stop();
    }
  });
  const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((resolve, reject) => {
    child.once("error", reject);
    // `close`, not `exit`: every line has been handed over by then.
    child.once("close", (exitCode, exitSignal) => resolve([exitCode, exitSignal]));
  }).finally(() => clearTimeout(clock));
  if (failed !== undefined) throw failed;
  if (code !== 0 || timedOut) {
    throw Object.assign(new Error(`Command failed: ${file} ${args.join(" ")}\n${stderr}`), {
      code,
      signal,
      killed: timedOut || signal !== null,
      stderr,
    });
  }
  return { stdout: "", stderr };
}

/**
 * Git that talks to a remote. Minutes rather than seconds, because a first
 * fetch of a large repository is genuinely slow.
 */
export const GIT_TIMEOUT_MS = 600_000;

/**
 * Undoing a checkout a provision just made and is refusing: `worktree prune`
 * and `branch -D`, local bookkeeping that takes milliseconds.
 *
 * Its own budget rather than the provision's, because the case it exists for
 * is that budget running out. A caller holding a lock across provisioning has
 * to count it in the longest it can hold that lock.
 */
export const CHECKOUT_CLEANUP_TIMEOUT_MS = 60_000;

/** How a {@link runToEnd} process ended. */
export interface RunToEndResult {
  /** The exit code, or `null` when a signal ended it. */
  exitCode: number | null;
  /** The wall clock ran out and the process group was stopped. */
  timedOut: boolean;
  /** Standard output and standard error together, in arrival order: the last `keepChars` of it. */
  output: string;
}

/**
 * Run `file` with `args` to its end, whatever its exit code, keeping the end
 * of what it wrote.
 *
 * Unlike {@link run}, a non-zero exit resolves: the caller's question is what
 * happened, not whether it worked. The process gets a group of its own, so
 * the wall clock stops what it started too (a test runner's workers), not
 * only the process named. Its environment is {@link run}'s: the allowlist,
 * never this process's whole one. A file that cannot be started at all resolves as
 * exit code 127, with the reason as its output. An aborted `signal` stops
 * the group as the wall clock does, and reports it as timed out.
 */
export async function runToEnd(
  file: string,
  args: string[],
  options: { cwd: string; timeoutMs: number; keepChars: number; env?: Record<string, string>; pass?: readonly string[]; gitCredentials?: boolean; signal?: AbortSignal },
): Promise<RunToEndResult> {
  let output = "";
  const keep = (chunk: string) => {
    output = (output + chunk).slice(-options.keepChars);
  };
  return await new Promise<RunToEndResult>((resolve) => {
    let timedOut = false;
    let settled = false;
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: childEnv(options),
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    const stopGroup = () => {
      if (child.pid === undefined) return;
      try {
        if (process.platform === "win32") child.kill("SIGKILL");
        else process.kill(-child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    };
    const stop = () => {
      timedOut = true;
      stopGroup();
    };
    const timer = setTimeout(stop, options.timeoutMs);
    options.signal?.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const finish = (result: RunToEndResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", stop);
      resolve(result);
    };
    child.once("error", (error) => finish({ exitCode: 127, timedOut: false, output: `${output}${error.message}`.slice(-options.keepChars) }));
    // The group, once the leader exits: anything it left running goes with
    // it, on a clean exit too, so nothing it started outlives the call (the
    // caller may let the checkout go next). On `exit`, not `close`: a child
    // still holding the pipes would hold `close` back until the clock ran out.
    let exited: number | null | undefined;
    child.once("exit", (exitCode) => {
      exited = exitCode;
      clearTimeout(timer);
      stopGroup();
    });
    // `close` only collects the last of the output.
    child.once("close", (exitCode) => finish({ exitCode: exited !== undefined ? exited : exitCode, timedOut, output }));
  });
}

/**
 * Start `file` with `args` in a process group of its own, detached from this
 * process, with its output appended to the file open at `logFd`: it runs on
 * after the caller returns and after this process exits, until its group is
 * stopped (`stopProcessGroups`). Its environment is {@link run}'s: the
 * allowlist, never this process's whole one.
 *
 * @returns The process's id, which is also its group's.
 * @throws When the file can't be started (`ENOENT`, say).
 */
export async function startDetached(
  file: string,
  args: string[],
  options: { cwd: string; logFd: number; env?: Record<string, string>; pass?: readonly string[] },
): Promise<number> {
  const child = spawn(file, args, {
    cwd: options.cwd,
    env: childEnv(options),
    stdio: ["ignore", options.logFd, options.logFd],
    detached: true,
  });
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  child.unref();
  return child.pid!;
}
