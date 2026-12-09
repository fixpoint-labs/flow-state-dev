/**
 * What `teammates start` runs: the server in a child process (`main.ts`), started again when it exits
 * with {@link RESTART_EXIT_CODE}, the server's way to start over after its app folder changes.
 * SIGINT and SIGTERM reach the child, which drains and closes its stores before the supervisor
 * exits with it.
 */
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { extname } from "node:path";

/** The exit code that asks the supervisor to start the server again: `EX_TEMPFAIL`. */
const RESTART_EXIT_CODE = 75;

/** What the server process tells its supervisor. */
export type ServerMessage = { type: "ready"; url: string; port: number } | { type: "failed"; message: string };

/** The server process's module: `main.ts` beside this file in a checkout, `main.js` in an install. */
const SERVER_MAIN = fileURLToPath(new URL(`./main${extname(fileURLToPath(import.meta.url))}`, import.meta.url));

/**
 * The server process's Node flags: this process's own, and in a checkout, where `main.ts` is source,
 * tsx's loader by its full path, so it loads whatever folder the app is in.
 */
function serverExecArgv(): string[] {
  if (!SERVER_MAIN.endsWith(".ts")) return process.execArgv;
  return [...process.execArgv, "--import", import.meta.resolve("tsx")];
}

/** How to start the server, and what to do as it comes and goes. */
export interface SuperviseOptions {
  readonly appDir: string;
  readonly host?: string;
  readonly port?: number;
  /** Open the page in a browser the first time the server listens. */
  readonly open?: boolean;
  /** Each time the server listens: the first start and every restart. */
  readonly onReady?: (ready: { url: string; port: number; restart: boolean }) => void;
  /** Each time the server is started again. */
  readonly onRestarting?: () => void;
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
    const args = [options.appDir, ...(options.host === undefined ? [] : ["--host", options.host]), ...(options.port === undefined ? [] : ["--port", String(options.port)])];
    const start = () => {
      const restart = starts > 0;
      starts += 1;
      child = fork(SERVER_MAIN, [...args, ...(options.open === true && !restart ? ["--open"] : [])], { stdio: ["inherit", "inherit", "inherit", "ipc"], execArgv: serverExecArgv() });
      child.on("message", (message: ServerMessage) => {
        if (message.type === "ready") options.onReady?.({ url: message.url, port: message.port, restart });
      });
      child.on("exit", (code, signal) => {
        child = undefined;
        if (stopping) return resolveExit(0);
        if (code === RESTART_EXIT_CODE) {
          options.onRestarting?.();
          return start();
        }
        resolveExit(code ?? (signal === null ? 1 : 128));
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
