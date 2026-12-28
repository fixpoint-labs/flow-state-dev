// FIX-2428.
/**
 * `serve(app, options)` — stand up a long-lived Node server for a `FlowState`
 * (or a pre-built `FlowApiRouter`).
 *
 * This is the web-process host adapter: the counterpart to `@flow-state-dev/vercel`
 * (serverless) and a background-job runtime. It is a thin long-lived wrapper
 * over the portable Hono app from `createServerApp` (health checks + the engine
 * router) run on `@hono/node-server`. On top of that app it adds the concerns a
 * self-host needs but a serverless target does not: a static asset directory with
 * SPA fallback (the DevTool UI), and `SIGTERM`/`SIGINT`-driven graceful shutdown
 * that disposes the router and the `FlowState`. SSE streams unbuffered because the
 * app returns the engine's streaming `Response` straight through to `@hono/node-server`.
 *
 * Two behaviour notes vs. the previous hand-rolled bridge: static/SPA serving is
 * now GET-only (Hono also answers HEAD), where the old server handed any method
 * on a non-API path to the SPA fallback; and a mid-stream SSE failure is handled
 * inside `@hono/node-server` rather than logged to stderr, so there is no longer a
 * server-side signal when a live stream dies mid-flight.
 *
 * Push delivery: `serve()` is the host that serves the change
 * notice socket. It turns push on for the router it fronts, so
 * `GET /capabilities` reports `{ transport: "websocket" }` and the router
 * answers the mint, then takes the WebSocket upgrade on
 * `<basePath>/users/:userId/stream` and moves frames between the socket and
 * the engine's socket session. The engine decides what a socket hears; this
 * file only carries frames.
 *
 * Sign-in: with `signIn`, every request and upgrade on the port passes the
 * password sign-in (`./sign-in`) before anything else answers it, the health
 * check aside.
 */
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { serve as honoServe, type HttpBindings } from "@hono/node-server";
import { RESPONSE_ALREADY_SENT } from "@hono/node-server/utils/response";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import {
  createNetworkAuthGuard,
  enablePushDelivery,
  isFlowState,
  type DevToolConnectionConfig,
  type FlowApiRouter,
  type PushDelivery
} from "@flow-state-dev/engine/host";
import { type FlowState } from "@flow-state-dev/engine";
import { createServerApp, DEFAULT_HEALTH_PATH } from "./app";
import { createPageHtmlTransform, servedDevtoolConfig } from "./page-html";
import { assertNetworkBindIsAuthenticated, isLoopbackAuthority } from "./bind-guard";
import { isLoopbackHost, type SignIn } from "./sign-in";

/** Options for {@link serve}. All have sensible defaults for PaaS hosting. */
export interface ServeOptions {
  /** Port to bind. Default: `process.env.PORT`, then `3000`. */
  port?: number;
  /** Host to bind. Default `"0.0.0.0"` (required for most PaaS). */
  host?: string;
  /** Explicitly permit default-resolver flows on a network interface. */
  allowUnauthenticated?: boolean;
  /**
   * A password sign-in (`createSignIn` from `./sign-in`) every request
   * passes first, on this port: pages, the API, static files and WebSocket
   * upgrades. Without its session cookie a page load goes to `/sign-in` and
   * anything else gets 401; `GET` on the health path and the sign-in routes
   * answer without one. It verifies the caller is the one person who holds
   * the password; the flows' resolvers still name the principal, and the
   * network guard still runs. On a loopback bind, a sign-in made with
   * `trustProxy` also lifts the loopback Host check, since a proxy in front
   * keeps the public Host.
   */
  signIn?: SignIn;
  /** API mount prefix. Default `"/api/flows"` (matches `createFlowApiRouter`). */
  basePath?: string;
  /** Health endpoint path. Default `"/healthz"`. 200 once ready, 503 before. */
  healthPath?: string;
  /** Static asset dir served for non-API routes, with `index.html` SPA fallback. */
  staticDir?: string;
  /**
   * DevTool connection config to inject into the served `index.html` as
   * `window.__FSD_DEVTOOL_CONFIG__` (userId / bearer token), from the app's
   * `createFlowState({ devtool })`. The token is written only on a loopback
   * `host`. On any other host the page gets the `userId` alone, and only with
   * `signIn`; without it the config is ignored, with a warning.
   */
  devtoolConfig?: DevToolConnectionConfig;
  /**
   * Extra `<meta name content>` tags written into every HTML page served from
   * `staticDir` (each `.html` file and the SPA fallback), on any host. For
   * values a page reads on boot, such as another server's address. Not for
   * secrets: unlike `devtoolConfig`, these are written on a network bind too.
   */
  pageMeta?: Record<string, string>;
  /**
   * An inline script written into every HTML page served from `staticDir`,
   * after the `pageMeta` tags so it can read them, on any host. For a dev
   * server's page behaviour, such as reloading when the server restarts. Not
   * for secrets. A `</` in it is escaped.
   */
  pageScript?: string;
  /**
   * A Connect-style `(req, res, next)` handler for non-API `GET` requests, such
   * as a dev server's middleware. Tried after a real file in `staticDir` and
   * after a dedicated adapter route, before the SPA fallback (a 404 without
   * `staticDir`). It answers by writing `res`, or passes with `next()`;
   * `next(err)` is a 500. A handler that renders its own HTML applies
   * {@link createPageHtmlTransform} with the same options to match `staticDir`.
   */
  pageHandler?: PageHandler;
  /** SIGTERM/SIGINT grace window (ms) before connections are force-closed. Default 10000. */
  shutdownGraceMs?: number;
  /**
   * Whether `serve` installs its own `SIGTERM`/`SIGINT` handlers (which call
   * `close()`). Default `true`. Set `false` when the caller runs its own signal
   * handling and drives `handle.close()` itself, so teardown lives in one path.
   */
  handleSignals?: boolean;
  /**
   * Whether `close()` disposes the router and the `FlowState` after draining.
   * Default `true`. Set `false` when several servers share one runtime, so the
   * caller disposes it once, after every server has drained.
   */
  disposeOnClose?: boolean;
  /**
   * Whether to serve push delivery: the WebSocket a client's
   * `client.subscribe` hears change notices on, at
   * `<basePath>/users/:userId/stream`. Default `true`. With `false`,
   * `GET /capabilities` reports `push: null` and clients read on their timer.
   */
  push?: boolean;
  /**
   * The key push tickets are signed with. Needed only when several processes
   * serve one address: give every one the same key, so a ticket minted on one
   * is accepted by another. Default: `process.env.FSD_PUSH_SECRET`, else a
   * random key for this process.
   */
  pushSecret?: string | (() => string);
}

/** A Connect-style request handler: answer by writing `res`, or call `next()` to pass. */
export type PageHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  next: (err?: unknown) => void,
) => void;

/** Handle returned by {@link serve} for lifecycle control. */
export interface ServeHandle {
  /** The underlying `node:http` server. */
  readonly server: Server;
  /** The bound port (resolved, useful when binding port `0`). */
  readonly port: number;
  /**
   * Stop accepting connections, drain in-flight requests (force-closing after
   * the grace window), then dispose the router and the `FlowState` (unless
   * `disposeOnClose` is `false`). Idempotent.
   */
  close(): Promise<void>;
}

const DEFAULT_PORT = 3000;
const DEFAULT_HOST = "0.0.0.0";
const DEFAULT_SHUTDOWN_GRACE_MS = 10_000;

/** MIME types for static asset serving. */
const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json",
};

function resolvePort(port: number | undefined): number {
  if (port !== undefined) return port;
  const fromEnv = process.env.PORT;
  if (fromEnv !== undefined && fromEnv.length > 0) {
    const parsed = Number(fromEnv);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return DEFAULT_PORT;
}

/**
 * Stand up a long-lived HTTP server for `app` and resolve once it is listening.
 *
 * Network binds await the authentication guard before listening, and the same
 * guard runs on each request so a flow registered afterwards is refused.
 * Loopback binds and explicit opt-outs bind immediately and serve `/healthz`
 * (503 until the router's stores finish initializing, 200 after), so PaaS
 * health checks pass during a cold start. Pass a `FlowState` to have `close()`
 * dispose its stores; pass a raw `FlowApiRouter` to manage store lifecycle yourself.
 */
export async function serve(
  app: FlowState | FlowApiRouter,
  options: ServeOptions = {},
): Promise<ServeHandle> {
  const port = resolvePort(options.port);
  const host = options.host ?? DEFAULT_HOST;
  await assertNetworkBindIsAuthenticated(app, { host, allowUnauthenticated: options.allowUnauthenticated });
  // Same guard the serverless adapters call. Not installed for loopback or an
  // explicit opt-out: those are allowed to serve the default resolver.
  const networkGuard = options.allowUnauthenticated === true || isLoopbackHost(host)
    ? undefined
    : createNetworkAuthGuard();
  const staticDir = options.staticDir;
  const signIn = options.signIn;
  // The health check answers without signing in.
  const healthPath = options.healthPath ?? DEFAULT_HEALTH_PATH;
  const shutdownGraceMs = options.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS;
  const handleSignals = options.handleSignals ?? true;
  const disposeOnClose = options.disposeOnClose ?? true;

  // `basePath`/`healthPath` defaults live in `createServerApp`; pass through.
  const { app: honoApp, tryDedicatedRoute, dispose } = createServerApp(app, {
    basePath: options.basePath,
    healthPath: options.healthPath,
    servesPush: options.push !== false,
  });
  const push = servePush(app, options);

  // Static assets + SPA fallback for the DevTool UI, GET-only (Hono also answers
  // HEAD). Registered after the portable app's health/API routes, so it only
  // catches what they don't, and it matches BEFORE the app's not-found fallback.
  //
  // Order matters on three axes:
  //   1. A real static file is served from disk first, with no wait on init — a
  //      slow store cold start must not stall DevTool assets.
  //   2. A non-file path is then offered to the dedicated-route dispatch, which
  //      BLOCKS on init. That serves a dedicated GET route outside `basePath`
  //      (e.g. an OAuth/webhook callback) instead of shadowing it with SPA HTML,
  //      including one that arrives during cold start.
  //   3. A `pageHandler` (a dev server's middleware) gets what's left.
  //   4. Anything still unmatched falls back to `index.html` (SPA routing).
  const pageHandler = options.pageHandler;
  if (staticDir !== undefined || pageHandler !== undefined) {
    // Write the page meta and the DevTool connection config into every HTML
    // response (both a real .html file and the SPA fallback) so the page picks
    // them up on boot. Undefined, and the HTML untouched, when neither is set.
    //
    // The page writer keeps a bearer token off the network (`servedDevtoolConfig`).
    // Say so when that leaves the page without something the caller passed.
    const page = {
      host,
      devtoolConfig: options.devtoolConfig,
      signedIn: signIn !== undefined,
      pageMeta: options.pageMeta,
      pageScript: options.pageScript,
    };
    const written = servedDevtoolConfig(page);
    if (page.devtoolConfig !== undefined && (written === undefined || written.bearerToken !== page.devtoolConfig.bearerToken)) {
      process.stderr.write(
        `[flow-state] serve(): ignoring devtoolConfig${written === undefined ? "" : ".bearerToken"} on non-loopback host "${host}" — ` +
          `it may carry a bearer token that must not be published on a network interface. ` +
          `Bind a loopback host (127.0.0.1) to use DevTool config injection.\n`,
      );
    }
    const htmlTransform = createPageHtmlTransform(page);
    honoApp.get("*", async (c) => {
      if (staticDir !== undefined) {
        const file = await serveStaticFile(c.req.path, staticDir, htmlTransform);
        if (file !== null) return file;
      }
      const dedicated = await tryDedicatedRoute(c.req.raw);
      if (dedicated !== null) return dedicated;
      if (pageHandler !== undefined) {
        const { incoming, outgoing } = c.env as HttpBindings;
        if (await runPageHandler(pageHandler, incoming, outgoing)) return RESPONSE_ALREADY_SENT;
      }
      if (staticDir === undefined) return c.json({ error: "Not found" }, 404);
      return serveSpaIndex(staticDir, htmlTransform);
    });
  }

  let server: Server;

  // Memoize so concurrent callers (e.g. a SIGTERM handler and an explicit
  // `handle.close()`) share one teardown and all await its completion.
  let closePromise: Promise<void> | undefined;
  const close = (): Promise<void> => {
    if (closePromise === undefined) closePromise = doClose();
    return closePromise;
  };
  const doClose = async (): Promise<void> => {
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
    const closing = Date.now();

    await new Promise<void>((resolveClose) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolveClose();
      };
      push.close();
      server.close(() => done());
      // Force-close lingering connections (e.g. open SSE streams) once the
      // grace window elapses so shutdown can't hang.
      const timer = setTimeout(() => {
        server.closeAllConnections?.();
        done();
      }, shutdownGraceMs);
      timer.unref?.();
    });

    // What is left of the grace bounds the wait for requests due wakes started.
    if (disposeOnClose) await dispose({ drainMs: Math.max(0, shutdownGraceMs - (Date.now() - closing)) });
  };

  const onSignal = () => {
    void close();
  };

  return new Promise<ServeHandle>((resolveServe, rejectServe) => {
    const onError = (err: Error) => rejectServe(err);
    server = honoServe(
      {
        fetch: async (request, env) => {
          // Against DNS rebinding: a loopback bind answers only a loopback Host. Lifted only behind the
          // sign-in, when the operator says a proxy on this machine forwards every request (it keeps the
          // public Host): a rebinding page then still meets the sign-in, holding no cookie for this origin.
          if (isLoopbackHost(host) && !isLoopbackAuthority(request.headers.get("host")) && signIn?.trustProxy !== true) {
            return new Response("Forbidden", { status: 403 });
          }
          if (signIn !== undefined && !(request.method === "GET" && new URL(request.url).pathname === healthPath)) {
            const { incoming, outgoing } = env as HttpBindings;
            // Answered here: the sign-in routes, or a request with no session (a redirect or a 401).
            if (signIn.handle(incoming, outgoing)) return RESPONSE_ALREADY_SENT;
          }
          if (networkGuard !== undefined) {
            const router = isFlowState(app) ? await app.getRouter() : app;
            const refused = await networkGuard(router);
            if (refused !== undefined) return refused;
          }
          return honoApp.fetch(request, env);
        },
        port,
        hostname: host,
        // Keep Node's native global Request/Response rather than swapping in the
        // adapter's lightweight versions process-wide — avoids surprising other
        // code (and test files) sharing the process.
        overrideGlobalObjects: false,
      },
      (info) => {
        server.off("error", onError);
        // Only take ownership of process signals once the bind succeeds, so a
        // failed listen (e.g. EADDRINUSE) doesn't leave teardown handlers — which
        // would dispose the FlowState — registered for a server that never started.
        // Callers managing their own signals opt out via `handleSignals: false`.
        if (handleSignals) {
          process.on("SIGTERM", onSignal);
          process.on("SIGINT", onSignal);
        }
        resolveServe({ server, port: info.port, close });
      },
    ) as Server;
    server.once("error", onError);
    server.on("upgrade", (req, socket, head) => {
      if (signIn !== undefined && !signIn.signedIn(req)) {
        socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        return;
      }
      push.upgrade(server, req, socket, head);
    });
  });
}

const DEFAULT_BASE_PATH = "/api/flows";
/** The largest frame a client may send: a ticket, or a list of topics. */
const MAX_PUSH_FRAME_BYTES = 64 * 1024;

/** The push half of a served app: the upgrade it takes, and its teardown. */
type ServedPush = {
  upgrade(server: Server, req: IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): void;
};

/**
 * Turn push on for the router `app` resolves to, and take upgrades on its
 * socket path. A router not built by `createFlowApiRouter` has no push, and
 * reports none.
 */
function servePush(app: FlowState | FlowApiRouter, options: ServeOptions): ServedPush {
  const basePath = (options.basePath ?? DEFAULT_BASE_PATH).replace(/\/+$/, "");
  const envSecret = process.env.FSD_PUSH_SECRET;
  const secret = options.pushSecret ?? (envSecret !== undefined && envSecret.length > 0 ? envSecret : undefined);
  const enable = (router: FlowApiRouter): PushDelivery | undefined => {
    try {
      return enablePushDelivery(router, secret !== undefined ? { secret } : {});
    } catch {
      return undefined;
    }
  };
  // A raw router is enabled at once; a FlowState once its router resolves,
  // which is before any request it serves can reach the router.
  const delivery: Promise<PushDelivery | undefined> =
    options.push === false
      ? Promise.resolve(undefined)
      : isFlowState(app)
        ? app.getRouter().then(enable, () => undefined)
        : Promise.resolve(enable(app));
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PUSH_FRAME_BYTES });

  return {
    upgrade(server, req, socket, head) {
      const userId = socketUserId(req.url, basePath);
      if (userId === undefined) {
        // Another listener (a dev server's hot reload) may own this path.
        if (server.listenerCount("upgrade") <= 1) refuseUpgrade(socket, 404);
        return;
      }
      void delivery.then((served) => {
        if (served === undefined) {
          refuseUpgrade(socket, 404);
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => carry(ws, served.openSocket(userId, ioFor(ws))));
      });
    },
    close() {
      for (const client of wss.clients) client.terminate();
      wss.close();
    },
  };
}

/** The engine's view of a socket: send a frame, or close with a code. */
function ioFor(ws: WebSocket) {
  return {
    send: (frame: unknown) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(frame));
    },
    close: (code: number, reason: string) => ws.close(code, reason),
  };
}

/** Move the client's text frames to the session, and tell it when the socket goes. */
function carry(ws: WebSocket, session: ReturnType<PushDelivery["openSocket"]>): void {
  ws.on("message", (data, isBinary) => {
    if (isBinary) {
      ws.close(4400, "bad frame");
      return;
    }
    session.receive(Array.isArray(data) ? Buffer.concat(data).toString("utf8") : Buffer.from(data as ArrayBuffer).toString("utf8"));
  });
  ws.on("close", () => session.closed());
  ws.on("error", () => session.closed());
}

/** The user a socket path names: `<basePath>/users/:userId/stream`, or undefined. */
function socketUserId(url: string | undefined, basePath: string): string | undefined {
  if (url === undefined) return undefined;
  const pathname = url.split("?")[0] ?? "";
  if (!pathname.startsWith(`${basePath}/users/`)) return undefined;
  const rest = pathname.slice(`${basePath}/users/`.length).split("/");
  if (rest.length !== 2 || rest[1] !== "stream" || rest[0] === "") return undefined;
  try {
    return decodeURIComponent(rest[0]!);
  } catch {
    return undefined;
  }
}

function refuseUpgrade(socket: Duplex, status: 404): void {
  socket.end(`HTTP/1.1 ${status} Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/**
 * Run a Connect-style handler on the raw Node request. Resolves `true` once the
 * handler has finished the response, `false` when it calls `next()`; rejects on
 * `next(err)` or a throw, which the app's error handler turns into a 500.
 */
function runPageHandler(
  handler: PageHandler,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  return new Promise<boolean>((resolveRun, rejectRun) => {
    const onDone = () => resolveRun(true);
    res.once("finish", onDone);
    res.once("close", onDone);
    const next = (err?: unknown) => {
      res.off("finish", onDone);
      res.off("close", onDone);
      if (err === undefined || err === null) resolveRun(false);
      else rejectRun(err);
    };
    try {
      handler(req, res, next);
    } catch (err) {
      next(err ?? new Error("pageHandler threw"));
    }
  });
}

/**
 * Serve a real file (or directory `index.html`) from `staticDir` as a Web
 * `Response`. Returns `null` when the path resolves to no file — the caller then
 * decides between a dedicated route and the SPA `index.html` fallback. A
 * directory-traversal attempt returns a 403 `Response` rather than `null`, so it
 * never leaks into the fallback path. Guards against directory traversal.
 */
async function serveStaticFile(
  pathname: string,
  staticDir: string,
  htmlTransform?: (html: string) => string,
): Promise<Response | null> {
  let filePath: string;
  if (pathname === "/" || pathname === "") {
    filePath = join(staticDir, "index.html");
  } else {
    const normalized = resolve(staticDir, "." + pathname);
    if (normalized !== staticDir && !normalized.startsWith(staticDir + sep)) {
      return new Response("Forbidden", { status: 403 });
    }
    filePath = normalized;
  }

  try {
    const fileStat = await stat(filePath);
    if (fileStat.isDirectory()) {
      filePath = join(filePath, "index.html");
      await stat(filePath);
    }

    const content = await readFile(filePath);
    const ext = extname(filePath);
    const mimeType = MIME_TYPES[ext] ?? "application/octet-stream";

    const injected = ext === ".html" && htmlTransform !== undefined;
    const body = injected ? htmlTransform(content.toString("utf8")) : content;
    const headers: Record<string, string> = { "content-type": mimeType };
    // The injected HTML may carry a bearer token, or an address that changes
    // per run — never let a browser or proxy cache it.
    if (injected) headers["cache-control"] = "no-store";
    return new Response(body, { status: 200, headers });
  } catch {
    return null;
  }
}

/** SPA routing fallback: serve `index.html` for an unmatched client route, or 404. */
async function serveSpaIndex(
  staticDir: string,
  htmlTransform?: (html: string) => string,
): Promise<Response> {
  try {
    const content = await readFile(join(staticDir, "index.html"));
    const injected = htmlTransform !== undefined;
    const body = injected ? htmlTransform(content.toString("utf8")) : content;
    const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" };
    // A bearer-bearing injected document must not be cached (see serveStaticFile).
    if (injected) headers["cache-control"] = "no-store";
    return new Response(body, { status: 200, headers });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
