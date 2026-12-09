/**
 * The Teammates server the app runs: `teammates start <app folder> --port <port> --no-open` on the
 * bundled Node, over an IPC channel `start` reports on (`StartMessage`). Its output goes to the log
 * file, and its last lines are kept for the window to show when it fails. `start` supervises the
 * server itself (the page's Restart, and undoing a change that stops it), so this only starts it,
 * restarts it from the menu, and stops it when the app quits; if the app dies first, `start` sees
 * its channel close and stops on its own.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, type WriteStream } from "node:fs";
import { createServer } from "node:net";
import { dirname } from "node:path";
import type { StartMessage } from "../../../packages/teammates/server/supervise.ts";

/** What the server is doing, as the window shows it. */
export type ServerState =
  | { readonly status: "stopped" }
  | { readonly status: "starting" }
  | { readonly status: "ready"; readonly url: string }
  | { readonly status: "restarting"; readonly url: string }
  | { readonly status: "failed"; readonly message: string; readonly log: string };

/** How the server is run. */
export interface ServerOptions {
  readonly node: string;
  readonly teammates: string;
  readonly appDir: string;
  readonly logFile: string;
  /** The server's environment: the login shell's PATH, and nothing of the window's. */
  readonly env: NodeJS.ProcessEnv;
  /** The port to use when it is free, so the page keeps its address (and what it stored) between launches. */
  readonly preferredPort?: number;
  /** Told every change of state. */
  readonly onChange?: (state: ServerState) => void;
  /** How long a stop waits for the server to close its stores before it is killed. */
  readonly stopGraceMs?: number;
}

/** How much of the log the window shows when the server fails. */
const TAIL_LINES = 40;

/** A log over this size is moved aside (to `.1.log`) when the server starts. */
const LOG_LIMIT = 5 * 1024 * 1024;

/** `preferred` when nothing listens on it on loopback, else a free port the system picks. */
export function freePort(preferred?: number): Promise<number> {
  const listen = (port: number) =>
    new Promise<number | undefined>((resolve) => {
      const probe = createServer();
      probe.once("error", () => resolve(undefined));
      probe.listen(port, "127.0.0.1", () => {
        const address = probe.address();
        probe.close(() => resolve(typeof address === "object" && address !== null ? address.port : undefined));
      });
    });
  return (async () => (preferred !== undefined ? await listen(preferred) : undefined) ?? (await listen(0)) ?? 0)();
}

/** The Teammates server, started and stopped by the app. */
export class TeammatesServer {
  #state: ServerState = { status: "stopped" };
  #child: ChildProcess | undefined;
  #log: WriteStream | undefined;
  #tail: string[] = [];
  #port: number | undefined;
  /** Set while a stop or a restart is what ended the process, so its exit isn't a failure. */
  #stopping = false;

  constructor(private readonly options: ServerOptions) {}

  get state(): ServerState {
    return this.#state;
  }

  /** The port the server runs on, once it has started. */
  get port(): number | undefined {
    return this.#port;
  }

  /** Start the server; resolves with the page's address once it is up, rejects if it exits first. */
  async start(): Promise<string> {
    if (this.#child !== undefined) throw new Error("Teammates is already running.");
    this.#port ??= await freePort(this.options.preferredPort);
    this.#openLog();
    this.#tail = [];
    this.#stopping = false;
    this.#set({ status: "starting" });
    const child = spawn(this.options.node, [this.options.teammates, "start", this.options.appDir, "--port", String(this.#port), "--no-open"], {
      env: { ...this.options.env, NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    this.#child = child;
    child.stdout!.on("data", (chunk: Buffer) => this.#write(chunk));
    child.stderr!.on("data", (chunk: Buffer) => this.#write(chunk));
    return new Promise<string>((resolve, reject) => {
      child.on("message", (message: StartMessage) => {
        if (message.type === "ready") {
          this.#set({ status: "ready", url: message.url });
          resolve(message.url);
        } else if (message.type === "restarting") {
          this.#set({ status: "restarting", url: this.#state.status === "ready" ? this.#state.url : "" });
        }
      });
      child.once("error", (error) => {
        this.#write(Buffer.from(`${error.message}\n`));
      });
      child.once("exit", (code, signal) => {
        this.#child = undefined;
        this.#log?.end();
        this.#log = undefined;
        if (this.#stopping) {
          this.#set({ status: "stopped" });
          reject(new Error("Teammates was stopped before it started."));
          return;
        }
        const message = signal === null ? `Teammates stopped (exit code ${code}).` : `Teammates stopped (${signal}).`;
        this.#set({ status: "failed", message, log: this.#tail.join("\n") });
        reject(new Error(message));
      });
    });
  }

  /** Stop the server and start it again, on the same port. */
  async restart(): Promise<string> {
    await this.stop();
    return this.start();
  }

  /** Stop the server: SIGTERM, so it closes its stores, then SIGKILL past the grace period. */
  stop(): Promise<void> {
    const child = this.#child;
    if (child === undefined) return Promise.resolve();
    this.#stopping = true;
    return new Promise((resolve) => {
      const kill = setTimeout(() => child.kill("SIGKILL"), this.options.stopGraceMs ?? 8000);
      child.once("exit", () => {
        clearTimeout(kill);
        resolve();
      });
      child.kill("SIGTERM");
    });
  }

  #set(state: ServerState): void {
    this.#state = state;
    this.options.onChange?.(state);
  }

  #openLog(): void {
    const file = this.options.logFile;
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file) && statSync(file).size > LOG_LIMIT) renameSync(file, file.replace(/\.log$/, ".1.log"));
    this.#log = createWriteStream(file, { flags: "a" });
    this.#log.write(`\n--- ${new Date().toISOString()} teammates start ${this.options.appDir} ---\n`);
  }

  #write(chunk: Buffer): void {
    this.#log?.write(chunk);
    const lines = chunk.toString("utf8").split("\n").filter((line) => line.trim() !== "");
    this.#tail.push(...lines);
    if (this.#tail.length > TAIL_LINES) this.#tail.splice(0, this.#tail.length - TAIL_LINES);
  }
}
