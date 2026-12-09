/**
 * What `teammates start` runs: the server in a child process (`main.ts`), started again when it exits
 * with {@link RESTART_EXIT_CODE}, the server's way to start over after its app folder changes.
 * A restart that fails to start is undone once (`recover.ts`): the settings go back to the last good
 * start's, kits added since are turned off, and the server starts again, the failure kept for the
 * Settings screen. SIGINT and SIGTERM reach the child, which drains and closes its stores before
 * the supervisor exits with it.
 */
import { fork, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { extname } from "node:path";
import { recoverFromFailedStart } from "./recover.ts";

/** The exit code that asks the supervisor to start the server again: `EX_TEMPFAIL`. */
export const RESTART_EXIT_CODE = 75;

/** What the server process tells its supervisor. */
export type ServerMessage = { type: "ready"; url: string; port: number } | { type: "failed"; message: string };

/** The server process's module: `main.ts` beside this file in a checkout, `main.js` in an install. */
const SERVER_MAIN = fileURLToPath(new URL(`./main${extname(fileURLToPath(import.meta.url))}`, import.meta.url));

/**
 * The Node flags for a process running one of the server's modules (the server, the kit check):
 * this process's own, and in a checkout, where `main.ts` is source, tsx's loader by its full path,
 * so it loads whatever folder the app is in.
 */
export function serverExecArgv(): string[] {
  if (!SERVER_MAIN.endsWith(".ts")) return process.execArgv;
  return [...process.execArgv, "--import", createRequire(import.meta.url).resolve("tsx")];
}

/**
 * What `teammates start` tells an app that started it over an IPC channel (the Mac app): the page
 * is up (again, after a restart), or it is restarting.
 */
export type StartMessage = { readonly type: "ready"; readonly url: string; readonly restart: boolean } | { readonly type: "restarting" };

/** How to start the server, and what to do as it comes and goes. */
export interface SuperviseOptions {
  readonly appDir: string;
  readonly host?: string;
  readonly port?: number;
  /** Open the page in a browser the first time the server listens. */
  readonly open?: boolean;
  /** The server sits behind `teammates serve`'s sign-in, so the page offers Sign out. */
  readonly signIn?: boolean;
  /** Each time the server listens: the first start and every restart. */
  readonly onReady?: (ready: { url: string; port: number; restart: boolean }) => void;
  /** Each time the server is started again. */
  readonly onRestarting?: () => void;
  /** A restart failed with `message`, the change was undone, and the server is starting again. */
  readonly onRecovered?: (message: string) => void;
}

/**
 * Run the server until it exits for good. Resolves with the exit code the command should end with:
 * `0` after a signal, the child's own code after it failed.
 */
export function superviseServer(options: SuperviseOptions): Promise<number> {
  return new Promise((resolveExit) => {
    let child: ChildProcess | undefined;
    let stopping = false;
    let starts = 0;
    // Why the current start failed, and whether it is the start after an undone change.
    let failed: string | undefined;
    let recovering = false;
    const args = [options.appDir, ...(options.host === undefined ? [] : ["--host", options.host]), ...(options.port === undefined ? [] : ["--port", String(options.port)]), ...(options.signIn === true ? ["--sign-in"] : [])];
    const start = () => {
      const restart = starts > 0;
      starts += 1;
      failed = undefined;
      child = fork(SERVER_MAIN, [...args, ...(options.open === true && !restart ? ["--open"] : [])], { stdio: ["inherit", "inherit", "inherit", "ipc"], execArgv: serverExecArgv() });
      child.on("message", (message: ServerMessage) => {
        if (message.type === "failed") failed = message.message;
        if (message.type !== "ready") return;
        recovering = false;
        options.onReady?.({ url: message.url, port: message.port, restart });
      });
      child.on("exit", (code, signal) => {
        child = undefined;
        if (stopping) return resolveExit(0);
        if (code === RESTART_EXIT_CODE) {
          options.onRestarting?.();
          return start();
        }
        const exitCode = code ?? (signal === null ? 1 : 128);
        // A restart the app asked for that didn't start: undo the change once, and start again.
        if (restart && failed !== undefined && !recovering) {
          const message = failed;
          void recoverFromFailedStart(options.appDir, message).then(
            (undone) => {
              if (stopping) return resolveExit(0);
              if (!undone) return resolveExit(exitCode);
              recovering = true;
              options.onRecovered?.(message);
              start();
            },
            () => resolveExit(exitCode),
          );
          return;
        }
        resolveExit(exitCode);
      });
    };
    const stop = () => {
      if (stopping) return;
      stopping = true;
      if (child === undefined) return resolveExit(0);
      child.kill("SIGTERM");
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    start();
  });
}
