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
import { dirname } from "node:path";
import type { StartMessage } from "@flow-state-dev/teammates/desktop";
import { freePort } from "@flow-state-dev/workspace";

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

/**
 * How a child process ended: it exited, or it never ran. A spawn failure (a Node that isn't there
 * or can't execute) emits `error` and no `exit`, so waiting on `exit` alone would wait forever.
 */
function ended(child: ChildProcess): Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: Error }> {
  return new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
    child.once("error", (error) => {
      if (child.pid === undefined) resolve({ code: null, signal: null, error });
    });
  });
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
  /** The start in flight, which a second start joins and a stop cancels. */
  #starting: Promise<string> | undefined;

  constructor(private readonly options: ServerOptions) {}

  get state(): ServerState {
    return this.#state;
  }

  /** The port the server runs on, once it has started. */
  get port(): number | undefined {
    return this.#port;
  }

  /**
   * Start the server; resolves with the page's address once it is up, rejects if it exits first. A
   * start while one is in flight joins it, so there is only ever one server.
   */
  start(): Promise<string> {
    if (this.#starting !== undefined) return this.#starting;
    if (this.#child !== undefined) return Promise.reject(new Error("Teammates is already running."));
    const starting = this.#launch();
    const done = () => {
      if (this.#starting === starting) this.#starting = undefined;
    };
    this.#starting = starting;
    starting.then(done, done);
    return starting;
  }

  async #launch(): Promise<string> {
    this.#stopping = false;
    this.#set({ status: "starting" });
    this.#port ??= await freePort(this.options.preferredPort);
    if (this.#stopping) {
      this.#set({ status: "stopped" });
      throw new Error("Teammates was stopped before it started.");
    }
    this.#openLog();
    this.#tail = [];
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
      ended(child).then(({ code, signal, error }) => {
        this.#child = undefined;
        if (error !== undefined) this.#write(Buffer.from(`${error.message}\n`));
        this.#log?.end();
        this.#log = undefined;
        if (this.#stopping && error === undefined) {
          this.#set({ status: "stopped" });
          reject(new Error("Teammates was stopped before it started."));
          return;
        }
        const message =
          error !== undefined ? `Teammates couldn't start: ${error.message}` : signal === null ? `Teammates stopped (exit code ${code}).` : `Teammates stopped (${signal}).`;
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

  /**
   * Stop the server: SIGTERM, so it closes its stores, then SIGKILL past the grace period. A start
   * still finding its port is cancelled before it spawns anything.
   */
  stop(): Promise<void> {
    const child = this.#child;
    if (child === undefined) {
      if (this.#starting === undefined) return Promise.resolve();
      this.#stopping = true;
      return this.#starting.then(
        () => this.stop(),
        () => undefined,
      );
    }
    this.#stopping = true;
    const kill = setTimeout(() => child.kill("SIGKILL"), this.options.stopGraceMs ?? 8000);
    child.kill("SIGTERM");
    return ended(child).then(() => clearTimeout(kill));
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
