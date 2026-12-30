/**
 * The one app host: serve a runtime's flow API under `/api/flows` with an
 * app's pages at the root of the port, or the DevTool's when there is no app,
 * under the one restart parent (`restart-parent.ts`).
 *
 * Three callers, one host: `fsdev dev` (its config's or discovered runtime),
 * an app's own CLI (`createAppCli`'s `start`, the app's runtime over its
 * folder), and any other command that wraps this one. Each hands in how to resolve
 * its runtime; the host decides whether this process is the parent or the
 * child, and only a child resolves it.
 *
 * Beside an app the DevTool gets a port of its own over the same runtime, its
 * address handed to every page as the `fsdev-devtool-url` meta. A non-loopback
 * host runs `serve()`'s authentication guard.
 *
 * With `signIn`, the host signs callers in on every port it opens (`serve()`'s
 * `signIn`): the operator who holds the password, verified before any flow's
 * resolver runs. The restart parent makes the cookie key once and hands it,
 * with the password's hash, to each child, so a restart signs no one out and
 * no child's environment holds the hash.
 */
import { exec } from "node:child_process";
import { randomBytes } from "node:crypto";
import type { FlowState } from "./flow-state";
import type { DevToolConnectionConfig, FlowApiRouter } from "@flow-state-dev/engine/host";
import { createPageHtmlTransform, isLoopbackHost, serve, type ServeHandle } from "@flow-state-dev/node";
import { createSignIn, type SignIn, type SignInOptions } from "@flow-state-dev/node/sign-in";
import { errorText } from "@flow-state-dev/core/helpers";
import { resolveApp, type AppPages } from "./app-pages";
import { AppHostError } from "./host-error";
import {
  announceReady,
  chainPageHandlers,
  createReloadSignal,
  onCloseRequest,
  superviseHost,
  takeHandedSignIn,
  takeStartSecret,
  takeWatchChild,
  watchLabFiles,
  type ReloadSignal,
  type RestartSupervision,
} from "./restart-parent";
import { createVitePages } from "./vite-pages";
import { makeStartSecret, startAddress, writeStartSecret } from "../../admin/start-secret";

/** The runtime a host serves, and what it takes to print and release it. */
export interface HostRuntime {
  /** A FlowState (disposed when the host closes), or a router whose stores {@link closeStores} releases. */
  readonly serveApp: FlowState | FlowApiRouter;
  /** The flow kinds the banner lists. */
  readonly flowNames: readonly string[];
  /** Where the data is, for the banner. */
  readonly dataLine: string;
  /** DevTool connection config the runtime declares (a userId, a bearer token). */
  readonly devtoolConfig?: DevToolConnectionConfig;
  /** Close stores no FlowState owns, after the servers drain. */
  closeStores?(): void;
  /** Release the runtime when a server fails to bind. */
  releaseRuntime(): Promise<void>;
}

/** What the process that serves knows about its own start, from the restart parent. */
export interface RuntimeStart {
  /** The restart parent started this process after an earlier one asked for a restart (exit 75). */
  readonly afterRestart: boolean;
  /** This is the one start after the restart parent undid a failed restart: its own failure ends the command. */
  readonly recovering: boolean;
  /** The secret the restart parent made at this command's start ({@link AppHostOptions.startSecret}); absent when it made none. */
  readonly startSecret?: string;
}

/** What {@link runAppHost} serves, and how. */
export interface AppHostOptions {
  /** The host to bind. Default `127.0.0.1`. */
  readonly host?: string;
  /** The port; `0` takes a free one, fixed once by the restart parent. */
  readonly port: number;
  /** Where relative paths and an app package resolve from. */
  readonly cwd: string;
  /** The app: a package, its module file, or a directory of built pages. Absent: the DevTool takes the root. */
  readonly app?: string;
  /**
   * Run under the restart parent: restart on exit 75 (D2). An app's `start`
   * sets it; `fsdev dev` without `--watch` serves in its own process.
   */
  readonly supervise?: boolean;
  /** Also restart on a file change, and reload open pages; an app with a source folder is served through its Vite. Loopback only. */
  readonly watch?: boolean;
  /** Open the pages in a browser once, when the first server is up. */
  readonly open?: boolean;
  /** Bind a network host even if a flow has no authentication. */
  readonly allowUnauthenticated?: boolean;
  /**
   * Sign callers in with a password on every port the host opens: a page goes
   * to `/sign-in`, the API and a WebSocket get 401 without the session cookie,
   * and `GET /healthz` and the sign-in routes are open. It verifies that the
   * caller holds the password; the runtime's resolver still names the
   * principal, and `serve()`'s network guard still runs. Absent: no sign-in.
   */
  readonly signIn?: AppHostSignIn;
  /** Extra `<meta name content>` for every page at the root. Written on any host, so never a secret. */
  readonly pageMeta?: Readonly<Record<string, string>>;
  /** Resolve the DevTool's built pages. Absent: no DevTool is served. */
  readonly devtool?: () => Promise<string>;
  /** Run in the parent before it starts a child, so bad input fails before anything listens. */
  readonly check?: () => void | Promise<void>;
  /** In a `--watch` child, before the runtime resolves: the folder whose files restart it. */
  readonly watchDir?: () => string | undefined;
  /** Banner lines above the flows (the folder an app opened, say). */
  readonly banner?: readonly string[];
  /**
   * Under the restart parent: what it does around a restart a child asks for, so one that fails is
   * undone (`superviseHost`). Runs in the parent only. Absent: a child that fails ends the command.
   */
  readonly restarts?: RestartSupervision;
  /**
   * Make a start secret in the restart parent, once per command: written to `file()` at
   * 0600 (asked after `check`), put in the address the browser opens and the banner prints, sent in
   * the launcher's `ready`, and handed to each child, whose runtime gets it as `startSecret`.
   * Under the restart parent only; absent, none is made.
   */
  readonly startSecret?: { readonly file: () => string };
  /** Resolve the runtime. Called once, in the process that serves, with whether its start follows a restart. */
  readonly runtime: (start: RuntimeStart) => Promise<HostRuntime>;
}

/**
 * What {@link AppHostOptions.signIn} checks: `createSignIn`'s options
 * (`@flow-state-dev/node/sign-in`) but the key, which the host makes.
 */
export type AppHostSignIn = Pick<SignInOptions, "cookie" | "name" | "passwordHash" | "secureCookie" | "trustProxy">;

/** The running host: a server, or the restart parent over one. */
export interface AppHost {
  /** Address of the pages at the root of the port (the app's, or the DevTool's). */
  readonly url: string;
  /** The DevTool's address beside an app; else `undefined`. */
  readonly devtoolUrl: string | undefined;
  /**
   * Settles with the exit code the command should end with: under the restart
   * parent, a child's failure; else `0` once closed.
   */
  readonly exited: Promise<number>;
  /** Close the servers (or stop the child) without exiting. Removes the signal handlers. Idempotent. */
  close(): Promise<void>;
}

/** The default bind: loopback only. */
export const DEFAULT_HOST = "127.0.0.1";

/** Name of the meta tag that carries the DevTool's address to an app's pages. */
const DEVTOOL_URL_META = "fsdev-devtool-url";

/**
 * Serve. In a parent (`supervise` or `watch`), fix the ports and start the
 * child; in the child, or with neither, resolve the runtime and listen.
 * Resolves once listening (or the child is started); SIGINT/SIGTERM close and exit.
 *
 * @throws AppHostError for bad input (a `--watch` on a network host, an app
 *   that doesn't resolve), or a server that fails to bind.
 */
export async function runAppHost(options: AppHostOptions): Promise<AppHost> {
  const host = options.host ?? DEFAULT_HOST;
  const watch = options.watch === true;
  if (watch && !isLoopbackHost(host)) {
    throw new AppHostError(
      `Refusing --watch on ${host}: it restarts the server and reloads its pages for local development, ` +
        `so it binds loopback only. Bind --host 127.0.0.1.`,
    );
  }
  // Set when this process is a child a parent started.
  const child = takeWatchChild();
  const parent = child === undefined && (watch || options.supervise === true);
  // The parent: bad input fails here, first, since a child that fails before it
  // reports a file leaves `node --watch` nothing to restart it on.
  if (parent) await options.check?.();
  // The app's pages, checked before the runtime so bad input fails before anything listens.
  const app = options.app === undefined ? undefined : await resolveApp(options.app, options.cwd, watch);

  if (parent) {
    let startSecret: string | undefined;
    if (options.startSecret !== undefined) {
      startSecret = makeStartSecret();
      await writeStartSecret(options.startSecret.file(), startSecret);
    }
    let devtool = false;
    if (app !== undefined && options.devtool !== undefined) devtool = await options.devtool().then(() => true, () => false);
    const supervisor = await superviseHost({
      host,
      port: options.port,
      devtool,
      watch,
      // The key is made once, here: every child signs cookies with it, so a restart signs no one out.
      // The hash goes over the same channel, so no child's environment holds it.
      ...(options.signIn === undefined ? {} : { signIn: { key: randomBytes(32).toString("hex"), hash: options.signIn.passwordHash() } }),
      onFirstReady: (url) => {
        if (options.open !== false) openBrowser(startSecret === undefined ? shownUrl(url, host) : startAddress(shownUrl(url, host), startSecret));
      },
      ...(startSecret === undefined ? {} : { startSecret }),
      onRestarting: () => process.stderr.write(`\n  Restarting...\n`),
      ...(options.restarts === undefined ? {} : { restarts: options.restarts }),
    });
    if (watch) process.stderr.write(`\n  Watching: a save to a file the config loaded restarts the server, and open pages reload.\n`);
    return withSignals(supervisor);
  }
  if (app?.note !== undefined) process.stderr.write(`${app.note}\n`);

  let reload: ReloadSignal | undefined;
  if (child !== undefined && child.restartOnly !== true) {
    // Before the runtime loads, so a save to a file it reads at import restarts
    // this child even when that file made the load fail.
    const dir = options.watchDir?.();
    if (dir !== undefined) {
      const pages = app?.pages.kind === "source" ? app.pages.root : app?.pages.dir;
      watchLabFiles(dir, pages === undefined ? [] : [pages]);
    }
    reload = createReloadSignal();
  }

  let signIn: SignIn | undefined;
  if (options.signIn !== undefined) {
    // A child's key and hash come from its parent, the same for every child; a host with no parent makes its own key.
    const handed = child === undefined ? undefined : await takeHandedSignIn().catch((err: unknown) => Promise.reject(new AppHostError(errorText(err))));
    signIn = createSignIn({ ...options.signIn, ...(handed === undefined ? {} : { secret: handed.key, passwordHash: () => handed.hash }) });
  }
  // A child its parent made a start secret for asks for it over their channel, never its environment.
  const startSecret = child?.startSecret === true ? await takeStartSecret().catch((err: unknown) => Promise.reject(new AppHostError(errorText(err)))) : undefined;
  const runtime = await options.runtime({ afterRestart: child?.restarted === true, recovering: child?.recovering === true, ...(startSecret === undefined ? {} : { startSecret }) });
  const server = await startListeners({
    ...runtime,
    allowUnauthenticated: options.allowUnauthenticated,
    signIn,
    host,
    port: child?.port ?? options.port,
    devtool: options.devtool,
    devtoolPort: child?.devtoolPort ?? 0,
    appPages: app?.pages,
    pageMeta: options.pageMeta,
    banner: options.banner ?? [],
    startSecret,
    // A child's browser opens from the parent, once.
    open: child === undefined && options.open !== false,
    reload,
  });
  // The parent's cooperative stop: the same close a signal runs, asked for over the channel.
  if (child !== undefined) onCloseRequest(() => server.close());
  announceReady(child, Number(new URL(server.url).port));
  return server;
}

/** What {@link startListeners} serves, and where. */
interface ListenerOptions extends HostRuntime {
  allowUnauthenticated?: boolean;
  signIn: SignIn | undefined;
  host: string;
  port: number;
  devtool: (() => Promise<string>) | undefined;
  /** The DevTool's port beside an app: fixed by a parent, else `0`. */
  devtoolPort: number;
  appPages: AppPages | undefined;
  pageMeta: Readonly<Record<string, string>> | undefined;
  banner: readonly string[];
  /** The command's start secret: the App line prints the address that carries it. */
  startSecret: string | undefined;
  open: boolean;
  /** Set in a `--watch` child: the pages reload when the next child is up. */
  reload: ReloadSignal | undefined;
}

/** How long a `--watch` child's servers wait for open requests before a restart closes them. */
const WATCH_SHUTDOWN_GRACE_MS = 1_000;

/**
 * How long a `--watch` child's whole shutdown may take before it exits anyway.
 * The runtime waits up to its drain budget (30 s by default) for runs still
 * going, and a held run would hold every restart that long. A restart is a new
 * process either way; a run cut off here is left as a killed process leaves it.
 *
 * A ceiling on the exit rather than a smaller drain budget, because the budget
 * (`dispatchDrainTimeoutMs`) is fixed when the config builds its FlowState and
 * `dispose()` takes none. Exiting before the stores close is what a kill does:
 * a committed SQLite write survives an unclosed connection, and the run left
 * `in_progress` is marked interrupted by the restarted child's recovery sweep
 * (`detectInterruptedRequests`) once its heartbeat goes stale. Without
 * `--watch` there is no ceiling: `start` drains in full.
 */
const WATCH_SHUTDOWN_CEILING_MS = 3_000;

/**
 * Start the servers over a resolved runtime, print the banner, and install the
 * SIGINT/SIGTERM teardown. Releases the runtime when a server fails to bind.
 */
async function startListeners(o: ListenerOptions): Promise<AppHost> {
  const { host, appPages, reload } = o;

  // Resolved after the runtime, so invalid input or an empty runtime surfaces
  // first. Beside an app the DevTool is optional: without its pages the app
  // still starts, and its pages get no address.
  let devtoolAssets: string | undefined;
  try {
    if (o.devtool !== undefined) devtoolAssets = await o.devtool();
  } catch (err) {
    if (appPages === undefined) {
      await o.releaseRuntime();
      throw err;
    }
    process.stderr.write(`DevTool not served beside the app, so its pages get no ${DEVTOOL_URL_META}: ${errorText(err)}\n`);
  }

  // Under --watch, each server stamps its pages with the boot id and serves
  // the stream they reload from, and drains quickly so a restart isn't held up.
  const watchOptions =
    reload === undefined
      ? {}
      : { pageScript: reload.pageScript, pageHandler: reload.handler, shutdownGraceMs: WATCH_SHUTDOWN_GRACE_MS };

  // `serve` owns the node:http bridge (incl. unbuffered SSE) and static
  // serving. Passing a FlowState lets serve() resolve and dispose it; passing a
  // router leaves store lifecycle to the caller. The host owns shutdown, so
  // each serve() opts out of its signal handlers.
  //
  // With an app, the DevTool gets a port of its own over the same runtime (its
  // build loads its files from `/`, so it can't share the app's origin), and
  // starts first because its address goes into the app's pages.
  let devtoolHandle: ServeHandle | undefined;
  if (appPages !== undefined && devtoolAssets !== undefined) {
    devtoolHandle = await serve(o.serveApp, {
      port: o.devtoolPort,
      host,
      allowUnauthenticated: o.allowUnauthenticated,
      signIn: o.signIn,
      basePath: "/api/flows",
      staticDir: devtoolAssets,
      devtoolConfig: o.devtoolConfig,
      ...(reload === undefined ? {} : { pageMeta: reload.pageMeta }),
      ...watchOptions,
      handleSignals: false,
      // The app's server owns the shared runtime and disposes it last.
      disposeOnClose: false,
    }).catch(async (err: unknown) => {
      await o.releaseRuntime();
      throw new AppHostError(errorText(err));
    });
  }
  const devtoolUrl = devtoolHandle === undefined ? undefined : `http://${urlHost(host)}:${devtoolHandle.port}/`;
  // A wildcard bind address reaches nothing from a browser, and the server
  // can't know which of its addresses the browser used, so the page gets no
  // DevTool address then; the banner still prints the port.
  const pageMeta = {
    ...o.pageMeta,
    ...reload?.pageMeta,
    ...(devtoolUrl === undefined || isWildcardHost(host) ? {} : { [DEVTOOL_URL_META]: devtoolUrl }),
  };

  // From source, Vite answers the page requests a built directory would, and
  // its index goes through the same page transform serve() applies.
  const vite =
    appPages?.kind === "source"
      ? createVitePages({
          root: appPages.root,
          viteEntry: appPages.viteEntry,
          htmlTransform: createPageHtmlTransform({ host, devtoolConfig: o.devtoolConfig, signedIn: o.signIn !== undefined, pageMeta, pageScript: reload?.pageScript }),
        })
      : undefined;
  const pageHandler = reload === undefined ? vite?.handler : chainPageHandlers(reload.handler, vite?.handler);

  let handle: ServeHandle;
  try {
    handle = await serve(o.serveApp, {
      port: o.port,
      host,
      allowUnauthenticated: o.allowUnauthenticated,
      signIn: o.signIn,
      basePath: "/api/flows",
      staticDir: appPages === undefined ? devtoolAssets : appPages.kind === "built" ? appPages.dir : undefined,
      devtoolConfig: o.devtoolConfig,
      pageMeta,
      ...watchOptions,
      pageHandler,
      handleSignals: false,
    });
    await vite?.attach(handle.server).catch(async (err: unknown) => {
      await handle.close();
      throw err;
    });
  } catch (err) {
    // A server failed to bind (e.g. EADDRINUSE) or Vite failed to start.
    // Ownership of the resolved runtime never transferred, so release it here.
    reload?.close();
    await devtoolHandle?.close().catch(() => {});
    await vite?.close().catch(() => {});
    await o.releaseRuntime();
    throw new AppHostError(errorText(err));
  }

  const url = `http://${urlHost(host)}:${handle.port}/`;
  const shown = (u: string) => shownUrl(u, host);
  process.stderr.write("\n");
  if (appPages === undefined) {
    process.stderr.write(`  ${devtoolAssets === undefined ? "Server" : "DevTool server"} running at ${shown(url)}\n`);
  } else {
    const from = appPages.kind === "built" ? appPages.dir : `${appPages.root}, through Vite`;
    process.stderr.write(`  App:     ${o.startSecret === undefined ? shown(url) : startAddress(shown(url), o.startSecret)}  (${from})\n`);
    if (o.devtool !== undefined) process.stderr.write(`  DevTool: ${devtoolUrl === undefined ? "not served" : shown(devtoolUrl)}\n`);
  }
  process.stderr.write("\n");
  for (const line of o.banner) process.stderr.write(`  ${line}\n`);
  process.stderr.write(`  Flows:  ${o.flowNames.join(", ")}\n`);
  process.stderr.write(`  API:    ${shown(url)}/api/flows\n`);
  process.stderr.write(`  Data:   ${o.dataLine}\n`);
  process.stderr.write("\n");

  if (o.open) openBrowser(shown(url));

  // Graceful shutdown. Open reload streams end first, so the pages reconnect
  // to the next server. The DevTool's server drains without disposing; then
  // the app's server drains and (for a FlowState) disposes the runtime both
  // share, so it outlives every in-flight request. A router's stores close last.
  let done!: (code: number) => void;
  const exited = new Promise<number>((resolve) => (done = resolve));
  return withSignals(
    {
      url,
      devtoolUrl,
      exited,
      close: async () => {
        reload?.close();
        await devtoolHandle?.close();
        await vite?.close();
        await handle.close();
        o.closeStores?.();
        done(0);
      },
    },
    reload === undefined ? undefined : WATCH_SHUTDOWN_CEILING_MS,
  );
}

/**
 * `server`, with SIGINT/SIGTERM closing it and exiting. Its `close()` becomes
 * idempotent and removes the handlers once closed, so a second signal
 * mid-shutdown is ignored. With `ceilingMs`, a signal exits once that long has
 * passed even if the close has not finished.
 */
function withSignals(server: AppHost, ceilingMs?: number): AppHost {
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      await server.close();
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
    })();
    return closing;
  };
  const onSignal = () => {
    if (closing !== undefined) return;
    process.stderr.write("\nShutting down...\n");
    void close().then(() => process.exit(0));
    if (ceilingMs !== undefined) setTimeout(() => process.exit(0), ceilingMs).unref();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  return { url: server.url, devtoolUrl: server.devtoolUrl, exited: server.exited, close };
}

/** `url` as the banner prints it: `localhost` for the default bind, without a trailing slash. */
function shownUrl(url: string, host: string): string {
  return (host === DEFAULT_HOST ? url.replace(DEFAULT_HOST, "localhost") : url).replace(/\/$/, "");
}

/** Whether `host` is an all-interfaces bind address rather than one a browser can reach. */
function isWildcardHost(host: string): boolean {
  return host === "0.0.0.0" || host === "::" || host === "[::]";
}

/** `host` as it goes in a URL: an IPv6 address in brackets. */
function urlHost(host: string): string {
  return host.includes(":") ? `[${host}]` : host;
}

/** Opens a URL in the default browser (best-effort, non-blocking). */
function openBrowser(url: string): void {
  const command =
    process.platform === "darwin" ? `open "${url}"` : process.platform === "win32" ? `start "" "${url}"` : `xdg-open "${url}"`;
  exec(command, () => {
    // Best-effort: a machine with no browser just doesn't open one.
  });
}
