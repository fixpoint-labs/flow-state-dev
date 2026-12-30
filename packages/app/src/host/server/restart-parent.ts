/**
 * The app host's one restart parent: the command re-runs itself as a child on
 * fixed ports, restarts it on exit 75 always and on a file change only under
 * `--watch` (`node --watch`, loopback only), opens the browser once, and stops
 * a child by asking it to close over their channel, with SIGTERM only as the
 * fallback. A `--watch` child's pages reload when the next child answers.
 * A host with a sign-in has the parent make the cookie key once and hand it,
 * with the password's hash, to each child that asks, over the IPC channel: a
 * restart signs no one out, and no child's environment holds the hash.
 *
 * The parent tells whatever launched it (a desktop window, over its own IPC
 * channel) the port each serving child bound, when it restarts and when it
 * ends; the launcher closing that channel stops the command. With
 * {@link RestartSupervision}, a restart a child asked for is supervised until
 * the next child is ready, and one that fails is undone from the parent's own
 * copies (`put-back.ts`).
 */
// FIX-3227: the supervised restart; the launcher channel and cooperative stop are FIX-3156's seams.
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, statSync, watch } from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import type { ServerResponse } from "node:http";
import { extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { errorText } from "@flow-state-dev/core/helpers";
import type { PageHandler } from "@flow-state-dev/node";

/** The environment variable a parent hands its children their ports in. */
const CHILD_ENV = "FSDEV_DEV_WATCH_CHILD";

/** The exit code that asks the restart parent to start the child again: `EX_TEMPFAIL`. */
const RESTART_EXIT_CODE = 75;


/** The meta tag carrying the boot id of the server that rendered the page. */
const DEV_BOOT_META = "fsdev-dev-boot";

/** The path of the stream that sends the running server's boot id. */
const DEV_RELOAD_PATH = "/__fsdev/dev-reload";

/** The ports a parent fixed for its children. */
export interface WatchChild {
  readonly port: number;
  /** The DevTool's port beside an app; absent when it isn't served. */
  readonly devtoolPort?: number;
  /** Set for a child that runs without `node --watch`, restarted only on exit 75. Absent: a `--watch` child. */
  readonly restartOnly?: boolean;
  /** Set for every child after the parent's first: its start follows a restart. */
  readonly restarted?: boolean;
  /**
   * Set for the one child the parent starts after it undid a failed restart
   * ({@link RestartSupervision}). The parent hands it to that child only.
   */
  readonly recovering?: boolean;
  /** Set when the parent holds a sign-in: the child asks for it ({@link takeHandedSignIn}). */
  readonly signIn?: true;
  /** Set when the parent made a start secret: the child asks for it ({@link takeStartSecret}). */
  readonly startSecret?: true;
}

/** Whether this process is a restart parent's child, once {@link takeWatchChild} has read its mark. */
let supervised = false;

/**
 * The ports this process was handed as a supervised child, or `undefined` when
 * it is not one. Removed from the environment once read, so nothing the app
 * starts inherits it; the parent hands it to every restart.
 */
export function takeWatchChild(): WatchChild | undefined {
  const raw = process.env[CHILD_ENV];
  if (raw === undefined) return undefined;
  delete process.env[CHILD_ENV];
  supervised = true;
  return JSON.parse(raw) as WatchChild;
}

/**
 * Ask the restart parent to start this process again, on the same ports, and
 * exit with {@link RESTART_EXIT_CODE}. A `--watch` parent hears the message
 * (its child is `node --watch`, which doesn't pass the exit on); any other
 * parent reads the exit code. Outside a parent the process just exits 75.
 */
export function requestRestart(): never {
  process.send?.({ fsdevDevRestart: true });
  process.exit(RESTART_EXIT_CODE);
}

/**
 * Tell the restart parent this start failed with `message`, a throw the start
 * caught, before the process exits. The parent records it as the failure of a
 * requested restart; the child itself puts nothing back. Resolves once the
 * message is sent, or at once outside a supervised child.
 */
export function reportStartFailed(message: string): Promise<void> {
  return new Promise((resolve) => {
    if (process.send === undefined) return resolve();
    process.send({ fsdevStartFailed: message }, () => resolve());
  });
}

/**
 * Tell the restart parent this server applied `text`, the whole settings file of `folder` (a
 * scope's `.flow-state/`), as it was saved: a restart that fails later goes back to it, not to the
 * file this server started on. Does nothing outside a supervised child: another process can hold the
 * other end of the channel, such as a test runner, and doesn't know the message.
 */
export function reportSettingsApplied(folder: string, text: string): void {
  if (supervised && process.connected) process.send?.({ fsdevSettingsApplied: { folder, text } }, () => {});
}

/**
 * Close this child when its restart parent asks (`fsdevClose`), then exit 0:
 * the parent's cooperative stop, which drains as SIGTERM would, and works where
 * a signal is a forced kill. A no-op outside a supervised child.
 */
export function onCloseRequest(close: () => Promise<void>): void {
  if (process.send === undefined) return;
  let asked = false;
  process.on("message", (message) => {
    if (asked || typeof message !== "object" || message === null || !("fsdevClose" in message)) return;
    asked = true;
    void close().finally(() => process.exit(0));
  });
}

/** How long a child waits for its parent to hand it the sign-in. */
const SIGN_IN_TIMEOUT_MS = 10_000;

/** What a restart parent hands each child that serves behind its sign-in. */
export interface HandedSignIn {
  /** The cookie key: the same for every child, so a cookie one signed survives a restart. */
  readonly key: string;
  /** The password's hash, kept out of the child's environment so nothing the child starts inherits it. */
  readonly hash: string;
}

/** The parent's one answer to this process: `start` and the host both read it. */
let handedSignIn: Promise<HandedSignIn> | undefined;

/**
 * The sign-in, asked of the restart parent over the IPC channel (never the
 * environment or a file), once per process: a second call gets the same
 * answer. Node's IPC channel is a pipe on every platform.
 *
 * @throws Error when this process has no parent to ask, or it doesn't answer in time.
 */
export function takeHandedSignIn(): Promise<HandedSignIn> {
  handedSignIn ??= readSignInFromParent();
  return handedSignIn;
}

function readSignInFromParent(): Promise<HandedSignIn> {
  return requestOfParent("fsdevSignInWanted", "fsdevSignIn", "the sign-in").then((handed) => {
    const { key, hash } = handed as HandedSignIn;
    return { key: String(key), hash: String(hash) };
  });
}

/**
 * Ask the restart parent, over the IPC channel, for what it holds: send `{ [wanted]: true }` and
 * resolve with the `answer` field of its reply.
 *
 * @throws Error naming `what` when this process has no parent to ask, or it doesn't answer in time.
 */
function requestOfParent(wanted: string, answer: string, what: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (process.send === undefined) return reject(new Error(`No restart parent to hand this server ${what}.`));
    const onMessage = (message: unknown) => {
      if (typeof message !== "object" || message === null || !(answer in message)) return;
      clearTimeout(timer);
      process.off("message", onMessage);
      resolve((message as Record<string, unknown>)[answer]);
    };
    const timer = setTimeout(() => {
      process.off("message", onMessage);
      reject(new Error(`The restart parent didn't hand this server ${what}.`));
    }, SIGN_IN_TIMEOUT_MS);
    process.on("message", onMessage);
    process.send({ [wanted]: true });
  });
}

/** The parent's one start secret for this process: `start` and the host both read it. */
let handedStartSecret: Promise<string> | undefined;

// FIX-3227.
/**
 * The start secret the restart parent made for this command, asked over the IPC channel (never the
 * environment), once per process: a second call gets the same answer.
 *
 * @throws Error when this process has no parent to ask, or it doesn't answer in time.
 */
export function takeStartSecret(): Promise<string> {
  handedStartSecret ??= requestOfParent("fsdevStartSecretWanted", "fsdevStartSecret", "the start secret").then(String);
  return handedStartSecret;
}

/**
 * The sign-in this process's restart parent holds, or `undefined` when it is
 * not a restart child or its parent has no sign-in. Reads the child's mark
 * without taking it, so the host's {@link takeWatchChild} still finds it.
 */
export function signInFromParent(): Promise<HandedSignIn | undefined> {
  const raw = process.env[CHILD_ENV];
  if (raw === undefined || (JSON.parse(raw) as WatchChild).signIn !== true) return Promise.resolve(undefined);
  return takeHandedSignIn();
}

/**
 * The environment variable a launcher sets, beside an IPC channel, to hear the
 * restart parent's {@link LauncherEvent}s: `ipc`. Read once and removed, so no
 * child inherits it.
 */
export const LAUNCHER_ENV = "FSDEV_LAUNCHER";

/**
 * What the command tells the process that launched it, as `{ fsdevLauncher: event }`.
 * `start`'s restart parent sends `ready` with the port the serving child bound, sent once its
 * listen succeeded, on the first start and after each restart, and the command's start secret
 * when it made one; `restarting` when the child it served is going away; `exited` with the
 * command's exit code. The channel closing is the launcher's own signal. `init` sends `ask` with
 * trust's question and the lines it said before it, and waits for `{ fsdevLauncherAnswer: string }`
 * ({@link launcherPrompt}).
 */
export type LauncherEvent =
  | {
      readonly event: "ready";
      readonly port: number;
      readonly url: string;
      /** The secret this command made at its start: the launcher sends it as the admin flows' start-secret header. Absent when it made none. */
      readonly startSecret?: string;
    }
  | { readonly event: "restarting" }
  | { readonly event: "exited"; readonly code: number }
  | { readonly event: "ask"; readonly question: string; readonly said: readonly string[] };

/**
 * A command's io when a launcher started it with {@link LAUNCHER_ENV} and an IPC channel: each
 * line is written to stdout and kept, and a question goes to the launcher with the lines said
 * since the last one, so trust's question is put in the launcher's window. A launcher that
 * closes the channel before it answers has said no. `undefined` without a launcher channel. The
 * variable stays set, for the restart parent's {@link takeLauncherChannel}.
 */
export function launcherPrompt(): { write(line: string): void; prompt(question: string): Promise<string> } | undefined {
  if (process.env[LAUNCHER_ENV] !== "ipc" || process.send === undefined) return undefined;
  const said: string[] = [];
  return {
    write: (line) => {
      process.stdout.write(`${line}\n`);
      said.push(line);
    },
    prompt: (question) =>
      new Promise((resolve) => {
        // A launcher already gone has said no: its `disconnect` fired before anything listened.
        if (!process.connected) return resolve("");
        const done = (answer: string) => {
          process.off("message", onMessage);
          process.off("disconnect", onGone);
          resolve(answer);
        };
        const onMessage = (message: unknown) => {
          if (typeof message === "object" && message !== null && "fsdevLauncherAnswer" in message) done(String(message.fsdevLauncherAnswer));
        };
        const onGone = () => done("");
        process.on("message", onMessage);
        process.once("disconnect", onGone);
        const event: LauncherEvent = { event: "ask", question, said: said.splice(0) };
        process.send?.({ fsdevLauncher: event }, () => {});
      }),
  };
}

/** The restart parent's side of its launcher's channel. */
export interface LauncherChannel {
  send(event: LauncherEvent): void;
  /** `listener` runs once when the launcher closes the channel: the command then stops. */
  onClosed(listener: () => void): void;
  /** Let go of the channel, so the process can exit. */
  close(): void;
}

/**
 * This process's launcher channel: its IPC channel, when it was started with one and
 * {@link LAUNCHER_ENV} set to `ipc`; else `undefined`. Removes the variable either way.
 */
export function takeLauncherChannel(): LauncherChannel | undefined {
  const asked = process.env[LAUNCHER_ENV] === "ipc";
  delete process.env[LAUNCHER_ENV];
  if (!asked || process.send === undefined) return undefined;
  return {
    send: (event) => {
      if (process.connected) process.send?.({ fsdevLauncher: event }, () => {});
    },
    onClosed: (listener) => void process.once("disconnect", listener),
    close: () => {
      if (process.connected) process.disconnect();
    },
  };
}

/**
 * What the restart parent does around a restart a child asked for, so one that
 * fails is undone. The parent calls these in order, and only these write.
 */
export interface RestartSupervision {
  /** How long a child started by a requested restart has to report ready before it is stopped and counted failed. */
  readonly readyTimeoutMs: number;
  /** Each time a child reports ready. */
  onReady(): void | Promise<void>;
  /** Each time a ready child applies a settings file as it is saved: `text`, the whole file in `folder`, is what it says it runs on now. Any code in the child can say so: check it against the file. */
  onSettingsApplied?(folder: string, text: string): void;
  /**
   * Once a restart was asked for and the child that asked has exited, before the next child
   * exists: every write that last good child accepted has landed, and the failing child can't
   * have written yet.
   */
  onOldChildExited(): void | Promise<void>;
  /**
   * The child a requested restart started failed before it was ready (an exit, a signal, a throw it
   * reported, or the readiness timeout) and has exited. Resolves whether to start once more: that
   * child is the recovery start, whose own failure ends the command.
   */
  onRestartFailed(reason: string): Promise<boolean>;
}

/** Options for {@link superviseHost}. */
export interface SuperviseOptions {
  host: string;
  /** The port asked for; `0` picks one, once. */
  port: number;
  /** Fix a port for the DevTool beside an app too. */
  devtool: boolean;
  /** Run the child under `node --watch`, restarting on a file change too (loopback only). */
  watch: boolean;
  /** Called with the pages' address once, when the first child is up. */
  onFirstReady(url: string): void;
  /** Called each time a child is started again. */
  onRestarting?(): void;
  /** The sign-in's cookie key, made once here, and the password's hash: handed to each child that asks ({@link takeHandedSignIn}). */
  signIn?: HandedSignIn;
  /** Supervise each restart a child asks for: absent, a child that fails ends the command. */
  restarts?: RestartSupervision;
  /** The secret this command made at its start: carried by every launcher `ready`, and handed to each child that asks ({@link takeStartSecret}). */
  startSecret?: string;
  /** Where to report to the launcher. Default {@link takeLauncherChannel}'s. */
  launcher?: LauncherChannel;
  /** The child's node arguments. Default: this process's own entry and arguments, again. */
  childArgs?: readonly string[];
  /** How long a stop waits on each step (the close asked, then SIGTERM) before the next. Default 10 s. */
  stopTimeoutMs?: number;
}

/** The supervising parent. */
export interface Supervisor {
  readonly url: string;
  readonly devtoolUrl: string | undefined;
  /**
   * Settles with the exit code the command should end with: `0` once closed, or
   * the code of a child that failed for another reason than a restart.
   */
  readonly exited: Promise<number>;
  close(): Promise<void>;
}

/** A stop's wait on each step. */
const STOP_TIMEOUT_MS = 10_000;

/** One child the parent started. */
interface Running {
  readonly process: ChildProcess;
  /** Started by a restart a child asked for: a failure before ready is undone. */
  readonly requested: boolean;
  /** Started after a failed restart was undone: its failure ends the command. */
  readonly recovering: boolean;
  ready: boolean;
  /** Set once its stop began: a ready it sends after that is ignored. */
  stopping: boolean;
  /** Set once it said it was ready: the parent is checking its port answers. */
  probing?: boolean;
  /** The throw the child reported, the timeout that stopped it, or a restart it asked for before it was ready. */
  failure?: string;
  timer?: NodeJS.Timeout;
  readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

/**
 * Fix the ports, then run this process's entry again as a child with them:
 * under `node --watch` when `watch`, else plainly. Resolves once the child is
 * started; a port that can't be bound rejects first.
 *
 * A child asks for a restart with `fsdevDevRestart` or exit 75; the parent stops
 * it (asking first: {@link stopChild}) and starts the next. With `restarts`, a
 * child that restart started is supervised until it reports ready: a failure
 * before then is stopped, put back through `restarts`, and followed by one
 * recovery start.
 */
export async function superviseHost(options: SuperviseOptions): Promise<Supervisor> {
  const port = await reservePort(options.host, options.port);
  const devtoolPort = options.devtool ? await reservePort(options.host, 0) : undefined;
  const child: WatchChild = { port, ...(devtoolPort === undefined ? {} : { devtoolPort }), ...(options.watch ? {} : { restartOnly: true }), ...(options.signIn === undefined ? {} : { signIn: true as const }), ...(options.startSecret === undefined ? {} : { startSecret: true as const }) };
  const launcher = options.launcher ?? takeLauncherChannel();
  const restarts = options.restarts;
  const stopTimeoutMs = options.stopTimeoutMs ?? STOP_TIMEOUT_MS;
  const preload = new URL(`./watch-preload${extname(fileURLToPath(import.meta.url))}`, import.meta.url);
  const watchArgs = options.watch ? ["--watch", "--watch-preserve-output", "--import", preload.href] : [];
  const childArgs = options.childArgs ?? [...process.execArgv, ...watchArgs, process.argv[1]!, ...process.argv.slice(2)];
  const host = options.host.includes(":") ? `[${options.host}]` : options.host;
  const urlOf = (bound: number) => `http://${host}:${bound}/`;
  const url = urlOf(port);
  // Where the parent checks a child's port: the bound host, or loopback for an all-interfaces bind.
  const probeHost = options.host === "0.0.0.0" ? "127.0.0.1" : options.host === "::" || options.host === "[::]" ? "::1" : options.host;
  // Every child after the first follows a restart (FIX-3191 D2).
  let spawned = 0;
  let firstReady = false;
  let closing = false;
  // Set from a restart request until its next child is started, the put-back included: a second request is the same restart.
  let restarting = false;
  let current!: Running;
  let settle!: (code: number) => void;
  const exited = new Promise<number>((resolve) => (settle = resolve));
  const end = (code: number) => {
    launcher?.send({ event: "exited", code });
    launcher?.close();
    settle(code);
  };

  const start = (mark: { requested?: boolean; recovering?: boolean }): void => {
    const handed: WatchChild = { ...child, ...(spawned > 0 ? { restarted: true } : {}), ...(mark.recovering === true ? { recovering: true } : {}) };
    spawned += 1;
    const proc = spawn(process.execPath, [...childArgs], { stdio: ["inherit", "inherit", "inherit", "ipc"], env: { ...process.env, [CHILD_ENV]: JSON.stringify(handed) } });
    const running: Running = {
      process: proc,
      requested: mark.requested === true,
      recovering: mark.recovering === true,
      ready: false,
      stopping: false,
      exited: new Promise((resolve) => proc.once("exit", (code, signal) => resolve({ code, signal }))),
    };
    current = running;
    proc.on("message", (message) => onMessage(running, message));
    void running.exited.then((how) => onExit(running, how.code, how.signal));
    if (running.requested && restarts !== undefined) running.timer = setTimeout(() => void timedOut(running), restarts.readyTimeoutMs);
  };

  /**
   * Stop `running`: without `watch`, ask it to close over its channel, then SIGTERM after the
   * timeout, then SIGKILL; under `watch`, SIGTERM until it exits, since `node --watch` can miss
   * one that lands while it restarts its own child. Resolves once it has exited.
   */
  const stopChild = async (running: Running): Promise<void> => {
    clearTimeout(running.timer);
    const proc = running.process;
    if (running.stopping || proc.exitCode !== null || proc.signalCode !== null) return void (await running.exited);
    running.stopping = true;
    if (options.watch) {
      proc.kill("SIGTERM");
      const again = setInterval(() => proc.kill("SIGTERM"), 2_000);
      await running.exited;
      clearInterval(again);
      return;
    }
    // A child gone already can't be answered; its exit is what this waits on.
    proc.send({ fsdevClose: true }, () => {});
    const term = setTimeout(() => proc.kill("SIGTERM"), stopTimeoutMs);
    const kill = setTimeout(() => proc.kill("SIGKILL"), 2 * stopTimeoutMs);
    await running.exited;
    clearTimeout(term);
    clearTimeout(kill);
  };

  /**
   * Resolves once an HTTP request to `bound` on this host gets any answer: the parent's own check
   * that a child which says it is ready serves there. Retries while the child that said so is the
   * current one and runs; never settles once it doesn't, so a child that exits stays unready.
   */
  const answersOn = (bound: number): Promise<void> =>
    new Promise((resolve) => {
      const target = current;
      const attempt = () => {
        if (target !== current || target.stopping || target.process.exitCode !== null || target.process.signalCode !== null) return;
        const req = httpRequest({ host: probeHost, port: bound, path: "/healthz", method: "GET", timeout: 2_000 }, (res) => {
          res.resume();
          resolve();
        });
        req.on("timeout", () => req.destroy());
        req.on("error", () => setTimeout(attempt, 100));
        req.end();
      };
      attempt();
    });

  // The restart or put-back under way, if one is: a close waits for it before the command ends.
  let inFlight: Promise<void> | undefined;

  const askedRestart = (running: Running): void => {
    if (restarting || closing || running !== current) return;
    restarting = true;
    launcher?.send({ event: "restarting" });
    inFlight = (async () => {
      await stopChild(running);
      // The asking child was the last good one, and has exited: what it left is what the next start runs with.
      await restarts?.onOldChildExited();
      restarting = false;
      if (closing) return;
      options.onRestarting?.();
      start({ requested: true });
    })().catch(fail);
  };

  const failedRestart = (running: Running, reason: string): void => {
    restarting = true;
    inFlight = (async () => {
      const again = await restarts!.onRestartFailed(running.failure ?? reason);
      restarting = false;
      if (closing) return;
      if (!again) return end(1);
      options.onRestarting?.();
      start({ recovering: true });
    })().catch(fail);
  };

  const timedOut = async (running: Running): Promise<void> => {
    if (running.ready || running !== current || closing) return;
    const ms = restarts!.readyTimeoutMs;
    running.failure ??= `It didn't report ready within ${ms < 1000 ? `${ms} ms` : `${Math.round(ms / 1000)} s`}, so it was stopped.`;
    // Its exit runs the put-back: only once it has exited, so nothing it writes lands after.
    await stopChild(running);
  };

  const onMessage = (running: Running, message: unknown): void => {
    if (typeof message !== "object" || message === null) return;
    // A child with a sign-in asks for the one key every child signs cookies with, and the hash.
    if (options.signIn !== undefined && "fsdevSignInWanted" in message) running.process.send({ fsdevSignIn: options.signIn }, () => {});
    // And for the start secret, the same for every child: a restart keeps the page's.
    if (options.startSecret !== undefined && "fsdevStartSecretWanted" in message) running.process.send({ fsdevStartSecret: options.startSecret }, () => {});
    if ("fsdevStartFailed" in message) running.failure = String(message.fsdevStartFailed);
    // Only from a child counted ready: until then its settings are the ones on trial.
    if ("fsdevSettingsApplied" in message && running.ready && running === current) {
      const applied: unknown = message.fsdevSettingsApplied;
      // Any code in the child can send this, so its shape is checked.
      if (typeof applied === "object" && applied !== null && "folder" in applied && typeof applied.folder === "string" && "text" in applied && typeof applied.text === "string") {
        restarts?.onSettingsApplied?.(applied.folder, applied.text);
      }
    }
    // A ready counts only on the port fixed here, and only once the parent itself has an answer there:
    // a child's word alone isn't enough. One on another port is ignored, never passed on.
    if ("fsdevDevReady" in message && "port" in message && message.port === port && !running.probing) {
      running.probing = true;
      void answersOn(port).then(() => {
        // A ready from a child that already failed, or whose stop began, comes too late to count.
        if (running.ready || running !== current || running.stopping || running.failure !== undefined || running.process.exitCode !== null) return;
        running.ready = true;
        clearTimeout(running.timer);
        if (!firstReady) {
          firstReady = true;
          options.onFirstReady(url);
        }
        void (async () => {
          await restarts?.onReady();
          launcher?.send({ event: "ready", port, url, ...(options.startSecret === undefined ? {} : { startSecret: options.startSecret }) });
        })().catch(fail);
      });
    }
    if ("fsdevDevRestart" in message) {
      // A restart asked for by a child a restart started, before it was ready, isn't the operator's:
      // that start has failed, and is stopped and put back like any other failure.
      if (!running.ready && (running.requested || running.recovering) && restarts !== undefined) {
        running.failure ??= "It asked for a restart before it was ready.";
        void stopChild(running);
      }
      // A file appeared that `node --watch` can't know of, or the child asked for a restart.
      else askedRestart(running);
    }
  };

  const onExit = (running: Running, code: number | null, signal: NodeJS.Signals | null): void => {
    clearTimeout(running.timer);
    if (closing || running !== current || restarting) return;
    if (!running.ready && running.requested && restarts !== undefined) {
      return failedRestart(running, signal === null ? `It exited with code ${code ?? 1} before it was ready.` : `It was stopped by ${signal} before it was ready.`);
    }
    // A recovery start that failed ends the command as a failure, even when it was stopped cleanly.
    if (!running.ready && running.recovering && running.failure !== undefined) return end(code === null || code === 0 ? 1 : code);
    // Exit 75 asks for a new child, under any parent (D2); a recovery start that failed is not restarted.
    if (code === RESTART_EXIT_CODE && !(running.recovering && !running.ready)) return askedRestart(running);
    // `node --watch` exits only when it is stopped; a plain child that failed ends the command.
    end(code ?? (signal === null ? 1 : 128));
  };

  /** A put-back or copy that threw: the command ends, saying why. */
  const fail = (error: unknown): void => {
    process.stderr.write(`The restart couldn't be supervised: ${errorText(error)}\n`);
    restarting = false;
    void stopChild(current).then(() => end(1));
  };

  start({});
  launcher?.onClosed(() => void close());

  let closed: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closed ??= (async () => {
      closing = true;
      // A restart or put-back under way finishes first: nothing is left half put back.
      await inFlight;
      await stopChild(current);
      end(0);
    })();
    return closed;
  };

  return { url, devtoolUrl: devtoolPort === undefined ? undefined : urlOf(devtoolPort), exited, close };
}

/** Bind `port` on `host` and release it, to fix a free port for `0` and fail early on a taken one. */
function reservePort(host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen({ host, port, exclusive: true }, () => {
      const bound = (probe.address() as { port: number }).port;
      probe.close(() => resolve(bound));
    });
  });
}

/**
 * Report files to `node --watch` so a save restarts this child: every file
 * under `dir`, skipping dot entries, `node_modules`, data files and the `skip`
 * paths (the app's pages). A file created there later, which `node --watch`
 * can't know of, asks the parent to start the child over. A no-op outside a
 * `node --watch` child.
 */
export function watchLabFiles(dir: string, skip: readonly string[]): void {
  if (process.send === undefined || process.env.WATCH_REPORT_DEPENDENCIES === undefined) return;
  const known = new Set<string>();
  const skipped = (name: string, path: string) =>
    name.startsWith(".") || name === "node_modules" || skip.some((s) => path === s || path.startsWith(s + sep));
  // Returns whether a file not known before was found.
  const walk = (at: string): boolean => {
    let found = false;
    // Watched before it is read, so a file created in between is still seen.
    watchDir(at);
    let entries;
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const entry of entries) {
      const path = join(at, entry.name);
      if (skipped(entry.name, path)) continue;
      if (entry.isDirectory()) found = walk(path) || found;
      else if (entry.isFile() && !DATA_FILE.test(entry.name) && !known.has(path)) {
        known.add(path);
        found = true;
      }
    }
    return found;
  };
  const watched = new Set<string>();
  let asked = false;
  const watchDir = (at: string) => {
    if (watched.has(at)) return;
    try {
      const watcher = watch(at, { persistent: false }, (event, name) => {
        if (event !== "rename" || name === null || asked) return;
        const path = join(at, name);
        if (known.has(path) || skipped(name, path) || DATA_FILE.test(name)) return;
        // After a moment, so an editor's temporary file has gone again.
        setTimeout(() => {
          if (asked) return;
          let stats;
          try {
            stats = statSync(path);
          } catch {
            return;
          }
          if (stats.isFile() || (stats.isDirectory() && walk(path))) {
            asked = true;
            process.send?.({ fsdevDevRestart: true });
          }
        }, 150).unref();
      });
      watcher.on("error", () => undefined);
      watched.add(at);
    } catch {
      // A directory gone already: nothing to watch.
    }
  };
  walk(dir);
  reportWatchFiles([...known]);
}

/** Report `files` to `node --watch`, so a save to one restarts this child. A no-op outside a `node --watch` child. */
export function reportWatchFiles(files: readonly string[]): void {
  if (process.send === undefined || process.env.WATCH_REPORT_DEPENDENCIES === undefined || files.length === 0) return;
  process.send({ "watch:require": [...files] });
}

/** A database file and its journals: the Lab writes these, so they never restart it. */
const DATA_FILE = /\.(sqlite3?|db)(-wal|-shm|-journal)?$/i;

/**
 * Tell the supervising parent this `child` is serving on `port`, the port its
 * listen returned; call it only once the listen succeeded. A no-op outside a
 * supervised child, and in a `--watch` child outside `node --watch`.
 */
export function announceReady(child: WatchChild | undefined, port: number): void {
  if (child === undefined) return;
  if (child.restartOnly !== true && process.env.WATCH_REPORT_DEPENDENCIES === undefined) return;
  process.send?.({ fsdevDevReady: true, port });
}

/** One server's half of the reload signal. */
export interface ReloadSignal {
  /** The boot id meta, for `serve()`'s `pageMeta`. */
  readonly pageMeta: Record<string, string>;
  /** The page script, for `serve()`'s `pageScript`. */
  readonly pageScript: string;
  /** Serves {@link DEV_RELOAD_PATH}; passes every other request on. */
  readonly handler: PageHandler;
  /** End the open streams, so the server drains at once and the pages reconnect. */
  close(): void;
}

/**
 * The page script: open the stream, and reload when the server answering it
 * has another boot id than the one that rendered the page. On an error (the
 * server went down), it closes the stream and opens a new one shortly, rather
 * than rely on the browser's own retry, which may give up while no server
 * listens.
 */
const RELOAD_SCRIPT =
  `(function(){var m=document.querySelector('meta[name="${DEV_BOOT_META}"]');` +
  `if(!m||typeof EventSource==="undefined")return;var b=m.getAttribute("content");` +
  `function c(){var s=new EventSource("${DEV_RELOAD_PATH}");` +
  `s.addEventListener("boot",function(e){if(e.data!==b){s.close();location.reload();}});` +
  `s.onerror=function(){s.close();setTimeout(c,250);};}c();})();`;

/** A reload signal with a fresh boot id, for a server this child starts. */
export function createReloadSignal(bootId: string = randomUUID()): ReloadSignal {
  const streams = new Set<ServerResponse>();
  const handler: PageHandler = (req, res, next) => {
    if (req.url?.split("?")[0] !== DEV_RELOAD_PATH) return next();
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    res.write(`event: boot\ndata: ${bootId}\n\n`);
    streams.add(res);
    res.on("close", () => streams.delete(res));
  };
  return {
    pageMeta: { [DEV_BOOT_META]: bootId },
    pageScript: RELOAD_SCRIPT,
    handler,
    close() {
      for (const res of streams) res.end();
      streams.clear();
    },
  };
}

/** `first`, then `second` for what `first` passes on. */
export function chainPageHandlers(first: PageHandler, second: PageHandler | undefined): PageHandler {
  if (second === undefined) return first;
  return (req, res, next) =>
    first(req, res, (err) => (err === undefined || err === null ? second(req, res, next) : next(err)));
}
