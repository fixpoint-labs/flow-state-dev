/**
 * Virtual bash adapter using `just-bash`.
 *
 * Provides a sandboxed bash environment with 60+ built-in commands (including
 * jq, sqlite3, awk, sed, rg), optional Python/JS runtimes, configurable
 * network access, and multiple filesystem backends (in-memory, overlay,
 * read-write).
 *
 * No real processes are spawned — all command execution happens through
 * just-bash's TypeScript-based bash emulator, eliminating shell injection risk.
 *
 * `just-bash` is a peer dependency and only loaded when this adapter is selected.
 */

import { posix } from "node:path";
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import type { Sandbox, CommandResult, NetworkConfig, ExecutionLimits } from "../types";

export interface JustBashOptions {
  /** Working directory inside the sandbox. */
  cwd?: string;
  /** Initial files to populate. */
  files?: Record<string, string>;
  /** Environment variables. */
  env?: Record<string, string>;
  /** Network/URL allowlisting for curl. */
  network?: NetworkConfig;
  /** Enable python3/python commands (WASM). */
  python?: boolean;
  /** Enable JS/TS execution (QuickJS WASM). */
  javascript?: boolean | { bootstrap?: string };
  /** Limits for recursion, loops, and command counts. */
  executionLimits?: ExecutionLimits;
  /**
   * How far commands reach. `read-only`: no command changes anything.
   * `contained`: a command changes nothing outside `cwd`, a symlink out of it
   * included. Unset or `full`: as without a level. Requires `cwd` under
   * `contained`.
   */
  access?: HarnessAccess;
}

/**
 * Creates a sandbox using `just-bash`.
 *
 * Falls back to a minimal in-memory filesystem if `just-bash` is not installed.
 */
export async function createJustBashSandbox(
  options?: JustBashOptions,
): Promise<Sandbox> {
  try {
    const { Bash, InMemoryFs } = await import(/* webpackIgnore: true */ "just-bash");
    const level = options?.access === "read-only" || options?.access === "contained" ? options.access : undefined;
    const inner = level === undefined ? undefined : new InMemoryFs();
    const guarded = inner === undefined ? undefined : guardWrites(inner, level!, options?.cwd);
    const bash = new Bash({
      ...(guarded === undefined ? {} : { fs: guarded.fs }),
      cwd: options?.cwd,
      files: options?.files,
      env: options?.env,
      network: options?.network,
      python: options?.python,
      javascript: options?.javascript,
      executionLimits: options?.executionLimits,
    });
    // The emulator lays out its own directories as it starts; the guard holds from here.
    guarded?.seal();

    return {
      async executeCommand(command: string): Promise<CommandResult> {
        let result: { stdout: string; stderr: string; exitCode: number };
        try {
          result = await bash.exec(command);
        } catch (error) {
          // The emulator throws a redirection's refused write out of `exec`
          // rather than failing the command. Under a level that refusal is the
          // command's answer, so it comes back as its failure.
          if (guarded === undefined) throw error;
          return { stdout: "", stderr: `bash: ${(error as Error).message}\n`, exitCode: 1 };
        }
        return {
          stdout: result.stdout,
          stderr: result.stderr,
          exitCode: result.exitCode,
        };
      },

      async readFile(filePath: string): Promise<string> {
        const result = await bash.exec(`cat "${filePath}"`);
        if (result.exitCode !== 0) {
          throw new Error(`File not found: ${filePath}`);
        }
        return result.stdout;
      },

      async writeFile(filePath: string, content: string): Promise<void> {
        if (guarded !== undefined) {
          // Under a level the host's own writes (the workspace's files) go to
          // the filesystem directly: past the guard under `read-only`, whose
          // write tool refuses the run's, and through it under `contained`.
          const target = level === "read-only" ? inner! : guarded.fs;
          await target.mkdir(posix.dirname(filePath), { recursive: true });
          await target.writeFile(filePath, content);
          return;
        }
        await bash.exec(`mkdir -p "$(dirname "${filePath}")"`);
        // Use heredoc to avoid shell escaping issues
        await bash.exec(
          `cat > "${filePath}" << 'FLOWSTATE_EOF'\n${content}\nFLOWSTATE_EOF`,
        );
      },
    };
  } catch {
    // just-bash not available — fall back to a basic in-memory filesystem
    return createInMemorySandbox(options?.files);
  }
}

/**
 * Minimal in-memory sandbox that tracks files in a Map.
 * Used as a fallback when `just-bash` is not installed.
 * Only supports basic file operations — bash commands return an error.
 */
function createInMemorySandbox(
  initialFiles?: Record<string, string>,
): Sandbox {
  const files = new Map<string, string>(
    initialFiles ? Object.entries(initialFiles) : [],
  );

  return {
    async executeCommand(command: string): Promise<CommandResult> {
      // Minimal command support for workspace walking
      if (command.startsWith("find ")) {
        const paths = Array.from(files.keys());
        return {
          stdout: paths.join("\n"),
          stderr: "",
          exitCode: 0,
        };
      }
      return {
        stdout: "",
        stderr: "In-memory sandbox: install just-bash for full bash support",
        exitCode: 1,
      };
    },

    async readFile(filePath: string): Promise<string> {
      const content = files.get(filePath);
      if (content === undefined) {
        throw new Error(`File not found: ${filePath}`);
      }
      return content;
    },

    async writeFile(filePath: string, content: string): Promise<void> {
      files.set(filePath, content);
    },
  };
}

// FIX-2997.
/** Every filesystem call that changes something, and which of its arguments are the paths it changes. */
const CHANGES: Readonly<Record<string, readonly number[]>> = {
  writeFile: [0],
  appendFile: [0],
  mkdir: [0],
  rm: [0],
  cp: [1],
  mv: [0, 1],
  chmod: [0],
  symlink: [1],
  link: [1],
  utimes: [0],
};

/** Where output is thrown away. A write there changes nothing, so every level allows it. */
const DISCARD = "/dev/null";

/** The structural shape of just-bash's filesystem this guard reads. */
interface GuardedFs {
  realpath(path: string): Promise<string>;
  lstat(path: string): Promise<unknown>;
}

/**
 * Wrap `inner` so a command's change is refused under `level`: every change
 * under `read-only`, one whose real path is outside `folder` under
 * `contained`. Holds once `seal` is called, after the emulator has laid out
 * its own directories.
 */
function guardWrites<T extends object>(inner: T, level: "read-only" | "contained", folder: string | undefined) {
  if (level === "contained" && folder === undefined) throw new Error("A contained just-bash sandbox needs its workspace folder (`cwd`).");
  const root = folder === undefined ? "/" : posix.normalize(folder);
  let sealed = false;
  const refuse = (path: string) => {
    const error = new Error(
      level === "read-only"
        ? `EROFS: this workspace is read-only, so nothing can change: ${path}`
        : `EACCES: this workspace is contained, so nothing outside ${root} can change: ${path}`,
    ) as Error & { code: string };
    error.code = level === "read-only" ? "EROFS" : "EACCES";
    return error;
  };
  const allowed = async (path: string): Promise<boolean> => {
    if (posix.normalize(path) === DISCARD) return true;
    if (level === "read-only") return false;
    const real = await realReach(inner as unknown as GuardedFs, path);
    return real !== null && (real === root || real.startsWith(root.endsWith("/") ? root : `${root}/`));
  };
  const fs = new Proxy(inner, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      const positions = typeof prop === "string" ? CHANGES[prop] : undefined;
      if (positions === undefined) return value.bind(target);
      return async (...args: unknown[]) => {
        if (sealed) {
          for (const at of positions) {
            const path = args[at];
            if (typeof path === "string" && !(await allowed(path))) throw refuse(path);
          }
        }
        return value.apply(target, args);
      };
    },
  });
  return { fs, seal: () => void (sealed = true) };
}

/**
 * Where a change at `path` lands: the real path of its nearest existing
 * ancestor, with the rest appended. `null` for a path through a symlink that
 * resolves nowhere, which could be made to land anywhere.
 */
async function realReach(fs: GuardedFs, path: string): Promise<string | null> {
  let probe = posix.normalize(path);
  const rest: string[] = [];
  for (;;) {
    try {
      return posix.join(await fs.realpath(probe), ...rest.reverse());
    } catch {
      // A name that is there but has no real path is a dangling symlink.
      if (await fs.lstat(probe).then(() => true, () => false)) return null;
    }
    if (probe === "/") return posix.join("/", ...rest.reverse());
    rest.push(posix.basename(probe));
    probe = posix.dirname(probe);
  }
}
