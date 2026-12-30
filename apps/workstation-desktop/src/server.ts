/**
 * The window's side of the one command every route runs: `flow-state init` for the first run and
 * `flow-state start`, each started over the launcher channel (`FSDEV_LAUNCHER=ipc`, the
 * app host's). Plain Node, no Electron, so it is tested on its own.
 *
 * - **Only a reported loopback page.** `start` reports the port its serving child bound, after the
 *   listen, as `ready`; the window loads that and nothing else. It never connects to a port to find
 *   out who is there, so a process that holds or takes a port is never loaded in the server's place.
 * - **The same address again.** What the page remembers (pins, theme, what is read) is kept by its
 *   address, so `start` is asked for a port it served on before. One that is taken is passed over.
 * - **Leaving the page.** `restarting`, `exited` and the channel closing each make the state not
 *   ready, and only the next `ready` makes it ready again.
 * - **Stopping.** `stop()` closes the channel; `start` then stops its server, drains and exits. A
 *   kill is only the fallback once that has had its time.
 * - **Trust.** `init` sends trust's question over the channel; the window asks it and the answer
 *   goes back. `init`'s `confirmTrust` is what grants it.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { request } from "node:http";
import { createServer } from "node:net";
import { LAUNCHER_ENV, type LauncherEvent } from "@flow-state-dev/app/host";
import { GOAL_CONTROL } from "./control.ts";

/** How long a stop waits for `start` to exit once the channel is closed, before it kills it. */
const STOP_TIMEOUT_MS = 30_000;

/** How much of the command's output is kept to show when it fails. */
const LOG_LIMIT = 64 * 1024;

/** Where the server is, as the window shows it. */
export type ServerState =
  | { readonly status: "starting" }
  | { readonly status: "ready"; readonly url: string; readonly origin: string }
  | { readonly status: "restarting" }
  /** The channel closed before `start` exited: the page is left now, and its exit code comes with `stopped`. */
  | { readonly status: "stopping" }
  | { readonly status: "stopped"; readonly code: number | null; readonly log: string };

/** How to run the command. */
export interface CommandOptions {
  /** The Node that runs it. */
  readonly node: string;
  /** The command's entry: the `workstation` package's `bin/flow-state.mjs`. */
  readonly command: string;
  /** The team folder. */
  readonly folder: string;
  /** Its environment, before the launcher variable is added ({@link launchEnv}). */
  readonly env: NodeJS.ProcessEnv;
  /** Each line of its output, for the log. */
  readonly onOutput?: (text: string) => void;
}

/** A started `start`. */
export interface RunningServer {
  readonly state: ServerState;
  /** Close the channel and wait for the command to exit; kill it if it outlasts the wait. */
  stop(): Promise<void>;
}

/**
 * The page a `ready` report names, or `undefined` for one the window must not load: not plain
 * HTTP on a loopback address, or a URL whose port isn't the port reported.
 */
export function reportedPage(event: Extract<LauncherEvent, { event: "ready" }>): { url: string; origin: string } | undefined {
  let url: URL;
  try {
    url = new URL(event.url);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" || !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)) return undefined;
  if (!Number.isInteger(event.port) || url.port !== String(event.port)) return undefined;
  return { url: url.href, origin: url.origin };
}

/**
 * The environment the command starts with: this process's, less Electron's own variables (they
 * would make the bundled Node act as Electron), with `first` put at the front of `PATH` (the
 * bundled Node's folder) and `toolPaths` added at its end.
 */
export function launchEnv(env: NodeJS.ProcessEnv, toolPaths: readonly string[], delimiter: string, first: readonly string[] = []): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) if (!/^(ELECTRON_|CHROME_)/.test(name) && name !== LAUNCHER_ENV) out[name] = value;
  const pathKey = Object.keys(out).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  const parts = (out[pathKey] ?? "").split(delimiter).filter(Boolean);
  out[pathKey] = [...first, ...parts.filter((dir) => !first.includes(dir)), ...toolPaths.filter((dir) => !parts.includes(dir) && !first.includes(dir))].join(delimiter);
  return out;
}

/** Start the command: `node <command> <args>` with the launcher channel. */
function command(o: CommandOptions, args: readonly string[], log: { text: string }): ChildProcess {
  const child = spawn(o.node, [o.command, ...args], {
    env: { ...o.env, [LAUNCHER_ENV]: "ipc" },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    windowsHide: true,
  });
  const keep = (chunk: Buffer) => {
    const text = String(chunk);
    log.text = (log.text + text).slice(-LOG_LIMIT);
    o.onOutput?.(text);
  };
  child.stdout?.on("data", keep);
  child.stderr?.on("data", keep);
  return child;
}

/** The launcher event a message carries, if it carries one. */
function eventOf(message: unknown): LauncherEvent | undefined {
  if (typeof message !== "object" || message === null || !("fsdevLauncher" in message)) return undefined;
  const event = (message as { fsdevLauncher: unknown }).fsdevLauncher;
  return typeof event === "object" && event !== null && "event" in event ? (event as LauncherEvent) : undefined;
}

/**
 * Run `flow-state init <folder>`: it makes the folder's settings and asks trust's question, which
 * `putQuestion` puts to the person with what the command said before it. Resolves with its exit code and
 * output. A spawn that fails resolves with code `null`.
 */
export function initFolder(
  o: CommandOptions & { readonly putQuestion: (question: string, said: readonly string[]) => Promise<boolean> },
): Promise<{ code: number | null; log: string }> {
  const log = { text: "" };
  const child = command(o, ["init", o.folder], log);
  child.on("message", (message) => {
    const event = eventOf(message);
    if (event?.event !== "ask") return;
    void o.putQuestion(event.question, event.said).then(
      (yes) => {
        if (child.connected) child.send({ fsdevLauncherAnswer: yes ? "yes" : "no" });
      },
      () => {
        if (child.connected) child.disconnect();
      },
    );
  });
  return new Promise((resolve) => {
    child.once("error", (error) => resolve({ code: null, log: `${log.text}${String(error)}\n` }));
    child.once("exit", (code) => resolve({ code, log: log.text }));
  });
}

/** Bind loopback `port` (`0` for any) and release it: the port bound, or a rejection when it can't be. */
function bindOnce(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      const bound = (probe.address() as { port: number }).port;
      probe.close(() => resolve(bound));
    });
  });
}

/** The first of `ports` that is free now, else `0`: `start` then picks one. */
async function firstFree(ports: readonly number[]): Promise<number> {
  for (const port of ports) {
    const free = await bindOnce(port).then(() => true, () => false);
    if (free) return port;
  }
  return 0;
}

/** Resolves once `/healthz` on `port` answers 200, for the `trust-healthz` control only. */
function healthy(port: number, alive: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const attempt = () => {
      if (!alive()) return;
      const req = request({ host: "127.0.0.1", port, path: "/healthz", timeout: 2_000 }, (res) => {
        res.resume();
        if (res.statusCode === 200) resolve();
        else setTimeout(attempt, 100);
      });
      req.on("timeout", () => req.destroy());
      req.on("error", () => setTimeout(attempt, 100));
      req.end();
    };
    attempt();
  });
}

/**
 * Start `flow-state start <folder> --port <port> --no-open` and follow its reports: `onChange` hears each
 * state. The port is the first of `ports` that is free, else `start`'s own pick. Under the `trust-healthz` control build, the window picks the port itself and counts a
 * `/healthz` answer as ready instead.
 */
export async function startServer(
  o: CommandOptions & {
    /** The ports this folder's page was served on before, the first one first. */
    readonly ports?: readonly number[];
    /** Each state, and with `ready` the start secret `start` reported: main's only, never put in the state. */
    readonly onChange: (state: ServerState, startSecret?: string) => void;
  },
): Promise<RunningServer> {
  const log = { text: "" };
  let state: ServerState = { status: "starting" };
  const set = (next: ServerState, startSecret?: string) => {
    state = next;
    o.onChange(next, startSecret);
  };
  const trustHealthz = GOAL_CONTROL === "trust-healthz";
  const port = (await firstFree(o.ports ?? [])) || (trustHealthz ? await bindOnce(0) : 0);
  const child = command(o, ["start", o.folder, "--port", String(port), "--no-open"], log);
  let exited = false;
  const done = new Promise<void>((resolve) => {
    // `exit`, not `close`: once the channel is closed first, `close` may never come.
    child.once("exit", (code) => {
      exited = true;
      set({ status: "stopped", code, log: log.text });
      resolve();
    });
    child.once("error", (error) => {
      if (child.pid !== undefined) return;
      exited = true;
      log.text += `${String(error)}\n`;
      set({ status: "stopped", code: null, log: log.text });
      resolve();
    });
  });
  if (trustHealthz) {
    // The control trusts the port it picked; it still takes the start secret `ready` carries, so it
    // fails only what it names (the page it loads), not the plugin leg.
    let secret: string | undefined;
    const page = { status: "ready" as const, url: `http://127.0.0.1:${port}/`, origin: `http://127.0.0.1:${port}` };
    child.on("message", (message) => {
      const event = eventOf(message);
      if (event?.event !== "ready" || exited) return;
      secret = event.startSecret;
      if (state.status === "ready") set(page, secret);
    });
    void healthy(port, () => !exited).then(() => set(page, secret));
  } else {
    child.on("message", (message) => {
      const event = eventOf(message);
      if (event === undefined || exited) return;
      if (event.event === "ready") {
        const page = reportedPage(event);
        if (page !== undefined) set({ status: "ready", ...page }, event.startSecret);
        else log.text += `The window didn't load ${event.url}: not a loopback page on the reported port.\n`;
      } else if (event.event === "restarting") set({ status: "restarting" });
      else if (event.event === "exited") set({ status: "stopped", code: event.code, log: log.text });
    });
  }
  // The channel closed before the exit: the server can stop answering, so the page goes now. The
  // exit that follows says how it ended.
  child.once("disconnect", () => {
    if (!exited && state.status !== "stopped") set({ status: "stopping" });
  });
  return {
    get state() {
      return state;
    },
    async stop() {
      if (exited) return;
      if (child.connected) child.disconnect();
      const late = setTimeout(() => child.kill(), STOP_TIMEOUT_MS);
      await done;
      clearTimeout(late);
    },
  };
}
