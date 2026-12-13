/**
 * The app host's one restart parent: the command re-runs itself as a child on
 * fixed ports, restarts it on exit 75 always and on a file change only under
 * `--watch` (`node --watch`, loopback only), opens the browser once, and drains
 * it on SIGTERM. A `--watch` child's pages reload when the next child answers.
 * A host with a sign-in has the parent make the cookie key once and hand it,
 * with the password's hash, to each child that asks, over the IPC channel: a
 * restart signs no one out, and no child's environment holds the hash.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, statSync, watch } from "node:fs";
import { createServer } from "node:net";
import type { ServerResponse } from "node:http";
import { extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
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
   * Set for the one child started after a child put settings back and asked for the retry
   * ({@link requestRecoveryRestart}). The parent hands it to that next child only.
   */
  readonly recovering?: boolean;
  /** Set when the parent holds a sign-in: the child asks for it ({@link takeHandedSignIn}). */
  readonly signIn?: true;
}

/**
 * The ports this process was handed as a supervised child, or `undefined` when
 * it is not one. Removed from the environment once read, so nothing the app
 * starts inherits it; the parent hands it to every restart.
 */
export function takeWatchChild(): WatchChild | undefined {
  const raw = process.env[CHILD_ENV];
  if (raw === undefined) return undefined;
  delete process.env[CHILD_ENV];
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

/** How long a child that asks for the recovery start waits for its parent to note it before it stops. */
const RECOVERY_NOTE_TIMEOUT_MS = 5_000;

/** The exit of a child whose parent never noted the recovery mark: a failed start's, so the parent stops. */
const RECOVERY_UNNOTED_EXIT_CODE = 1;

/**
 * Ask for the recovery start (D2): exit 75 once the parent has noted that the
 * next child is the recovery start; exit 1 if it never does. Never settles.
 */
export function requestRecoveryRestart(): Promise<never> {
  if (process.send === undefined) process.exit(RESTART_EXIT_CODE);
  process.on("message", (message) => {
    if (typeof message === "object" && message !== null && "fsdevDevRecoveryNoted" in message) process.exit(RESTART_EXIT_CODE);
  });
  process.send({ fsdevDevRecovering: true });
  return new Promise<never>(() => {
    setTimeout(() => process.exit(RECOVERY_UNNOTED_EXIT_CODE), RECOVERY_NOTE_TIMEOUT_MS);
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

/** The one ask of this process's parent: `start` and the host both read its answer. */
let handedSignIn: Promise<HandedSignIn> | undefined;

/**
 * The sign-in, asked of the restart parent over the IPC channel (never the
 * environment or a file), once per process: a second call gets the same
 * answer. Node's IPC channel is a pipe on every platform.
 *
 * @throws Error when this process has no parent to ask, or it doesn't answer in time.
 */
export function takeHandedSignIn(): Promise<HandedSignIn> {
  handedSignIn ??= askParentForSignIn();
  return handedSignIn;
}

function askParentForSignIn(): Promise<HandedSignIn> {
  return new Promise((resolve, reject) => {
    if (process.send === undefined) return reject(new Error("No restart parent to hand this server the sign-in."));
    const onMessage = (message: unknown) => {
      if (typeof message !== "object" || message === null || !("fsdevSignIn" in message)) return;
      clearTimeout(timer);
      process.off("message", onMessage);
      const handed = message.fsdevSignIn as HandedSignIn;
      resolve({ key: String(handed.key), hash: String(handed.hash) });
    };
    const timer = setTimeout(() => {
      process.off("message", onMessage);
      reject(new Error("The restart parent didn't hand this server the sign-in."));
    }, SIGN_IN_TIMEOUT_MS);
    process.on("message", onMessage);
    process.send({ fsdevSignInWanted: true });
  });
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
}

/** The supervising parent. */
export interface Supervisor {
  readonly url: string;
  readonly devtoolUrl: string | undefined;
  /**
   * Settles with the exit code the command should end with: `0` once closed, or,
   * without `watch`, the code of a child that exited for another reason than a restart.
   */
  readonly exited: Promise<number>;
  close(): Promise<void>;
}

/**
 * Fix the ports, then run this process's entry again as a child with them:
 * under `node --watch` when `watch`, else plainly. Resolves once the child is
 * started; a port that can't be bound rejects first.
 */
export async function superviseHost(options: SuperviseOptions): Promise<Supervisor> {
  const port = await reservePort(options.host, options.port);
  const devtoolPort = options.devtool ? await reservePort(options.host, 0) : undefined;
  const child: WatchChild = { port, ...(devtoolPort === undefined ? {} : { devtoolPort }), ...(options.watch ? {} : { restartOnly: true }), ...(options.signIn === undefined ? {} : { signIn: true as const }) };
  // Every child after the first follows a restart; the recovery mark goes to the next child only (FIX-3191 D2).
  let spawned = 0;
  let recoverNext = false;
  const preload = new URL(`./watch-preload${extname(fileURLToPath(import.meta.url))}`, import.meta.url);
  const watchArgs = options.watch ? ["--watch", "--watch-preserve-output", "--import", preload.href] : [];

  const start = (): ChildProcess => {
    const handed: WatchChild = { ...child, ...(spawned > 0 ? { restarted: true } : {}), ...(recoverNext ? { recovering: true } : {}) };
    spawned += 1;
    recoverNext = false;
    return spawn(
      process.execPath,
      [...process.execArgv, ...watchArgs, process.argv[1]!, ...process.argv.slice(2)],
      { stdio: ["inherit", "inherit", "inherit", "ipc"], env: { ...process.env, [CHILD_ENV]: JSON.stringify(handed) } },
    );
  };
  const host = options.host.includes(":") ? `[${options.host}]` : options.host;
  const url = `http://${host}:${port}/`;
  let ready = false;
  let closing = false;
  let restarting = false;
  let watcher: ChildProcess;
  let exitedOnce: Promise<void>;
  let settle!: (code: number) => void;
  const exited = new Promise<number>((resolve) => (settle = resolve));
  // `node --watch` can miss a SIGTERM that lands while it is restarting its
  // child (it then waits on an exit that already happened), so send it again
  // until it exits.
  const stop = () => {
    if (watcher.exitCode !== null || watcher.signalCode !== null) return;
    const current = watcher;
    current.kill("SIGTERM");
    const again = setInterval(() => current.kill("SIGTERM"), 2_000);
    current.once("exit", () => clearInterval(again));
  };
  const again = () => {
    options.onRestarting?.();
    run();
  };
  const run = () => {
    watcher = start();
    const current = watcher;
    exitedOnce = new Promise<void>((resolve) => watcher.once("exit", () => resolve()));
    watcher.on("message", (message) => {
      if (typeof message !== "object" || message === null) return;
      // A child with a sign-in asks for the one key every child signs cookies with, and the hash.
      if (options.signIn !== undefined && "fsdevSignInWanted" in message) current.send({ fsdevSignIn: options.signIn }, () => {});
      if (!ready && "fsdevDevReady" in message) {
        ready = true;
        options.onFirstReady(url);
      }
      // A child that put settings back: the next child is the recovery start (D2). Noted before it exits 75.
      if ("fsdevDevRecovering" in message) {
        recoverNext = true;
        // A child gone already can't be answered; its exit decides what follows.
        current.send({ fsdevDevRecoveryNoted: true }, () => {});
      }
      // A file appeared that `node --watch` can't know of, or the child asked
      // for a restart: start it over, on the same ports.
      if ("fsdevDevRestart" in message && !restarting && !closing) {
        restarting = true;
        stop();
        void exitedOnce.then(() => {
          restarting = false;
          if (!closing) again();
        });
      }
    });
    watcher.once("exit", (code, signal) => {
      if (closing) return settle(0);
      if (restarting) return;
      // Exit 75 asks for a new child, under any parent (D2).
      if (code === RESTART_EXIT_CODE) return again();
      // `node --watch` exits only when it is stopped; a plain child that failed ends the command.
      settle(code ?? (signal === null ? 1 : 128));
    });
  };
  run();

  return {
    url,
    devtoolUrl: devtoolPort === undefined ? undefined : `http://${host}:${devtoolPort}/`,
    exited,
    async close() {
      closing = true;
      stop();
      await exitedOnce;
      settle(0);
    },
  };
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

/** Tell the supervising parent this `child` is serving. A no-op outside a supervised child, and in a `--watch` child outside `node --watch`. */
export function announceReady(child: WatchChild | undefined): void {
  if (child === undefined) return;
  if (child.restartOnly !== true && process.env.WATCH_REPORT_DEPENDENCIES === undefined) return;
  process.send?.({ fsdevDevReady: true });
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
