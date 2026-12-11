/**
 * `teammates serve`'s front door on the public address: the shared sign-in
 * (`@flow-state-dev/node/sign-in`, password only), then every request of a signed-in browser passed
 * to the Teammates server on loopback: pages, the flow API, live streams and WebSocket upgrades.
 * `GET /healthz` is answered here without signing in, for a container's health check: up or not,
 * never the server's own reason. Each page it passes on is marked as behind a sign-in
 * (`SIGN_IN_META`), so the Settings screen offers Sign out.
 */
import { request as httpRequest, createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { connect } from "node:net";
import { resolve } from "node:path";
import type { Duplex } from "node:stream";
import { createSignIn, type SignInOptions } from "@flow-state-dev/node/sign-in";
import { SIGN_IN_META } from "./sign-in-ref.ts";

/** What the gateway signs in to, and where it passes requests. */
export interface GatewayOptions extends Omit<SignInOptions, "cookie" | "username" | "secret"> {
  /** The app folder served. Its session cookie is named after it, the same on every start. */
  readonly appDir: string;
  /** The Teammates server's loopback port, or `undefined` while it is starting. Read per request. */
  readonly target: () => number | undefined;
}

/**
 * The session cookie's name for `appDir`. A browser shares cookies across a host's ports, so two
 * app folders served on one host each need their own; the port can change, the folder doesn't.
 */
const sessionCookie = (appDir: string) => `teammates_session_${createHash("sha256").update(resolve(appDir)).digest("hex").slice(0, 12)}`;

/** The gateway: an HTTP server to `listen` on the public address. */
export function createGateway({ target, appDir, ...options }: GatewayOptions): Server {
  const signIn = createSignIn({ ...options, cookie: sessionCookie(appDir) });
  const sockets = new Set<Duplex>();

  const server = createServer((req, res) => {
    if (!validTarget(req.url)) {
      res.writeHead(400, { "content-type": "text/plain" });
      res.end("Bad request target.\n");
      return;
    }
    if (req.method === "GET" && req.url?.split("?")[0] === "/healthz") return healthz(res, target());
    if (signIn.handle(req, res)) return;
    const port = target();
    if (port === undefined) return starting(res);
    const upstream = httpRequest({ host: "127.0.0.1", port, method: req.method, path: req.url, headers: forwardedHeaders(req, port) }, (up) => {
      // A server that stops mid-response must end the browser's too: a live stream reconnects only once its read fails.
      up.on("close", () => {
        if (!up.complete) res.destroy();
      });
      if (isPage(up.headers)) return markPage(up, res);
      res.writeHead(up.statusCode ?? 502, withoutHopHeaders(up.headers));
      up.pipe(res);
    });
    upstream.on("error", () => (res.headersSent ? res.destroy() : starting(res)));
    // A closed tab ends the upstream request, so a live stream doesn't outlive its reader.
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  });

  server.on("upgrade", (req: IncomingMessage, socket, head: Buffer) => {
    const port = target();
    if (!validTarget(req.url) || !signIn.signedIn(req) || port === undefined) {
      socket.end(`HTTP/1.1 ${port === undefined && signIn.signedIn(req) ? "503 Service Unavailable" : "401 Unauthorized"}\r\nConnection: close\r\n\r\n`);
      return;
    }
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    const up = connect(port, "127.0.0.1", () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      // An upgrade keeps its `connection` and `upgrade` headers: they are what it asks for.
      for (const [name, value] of Object.entries(forwardedHeaders(req, port, true))) {
        for (const v of Array.isArray(value) ? value : [value]) if (v !== undefined) lines.push(`${name}: ${v}`);
      }
      up.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });

  // Live streams stay open for as long as a page reads them.
  server.requestTimeout = 0;
  // An upgraded socket isn't an HTTP connection to `closeAllConnections`: it ends with them all the same.
  const closeAll = server.closeAllConnections.bind(server);
  server.closeAllConnections = () => {
    closeAll();
    for (const socket of sockets) socket.destroy();
  };
  return server;

  /**
   * The request's headers for the Teammates server: the session cookie and hop-by-hop headers out.
   * `Host` is the server's loopback address, which a loopback-bound server requires; where the
   * request really came in goes in `x-forwarded-host`, never a value the client sent.
   */
  function forwardedHeaders(req: IncomingMessage, port: number, upgrade = false): IncomingHttpHeaders {
    const headers = withoutHopHeaders(signIn.strip(req.headers), upgrade ? ["connection", "upgrade"] : []);
    const prior = headers["x-forwarded-for"];
    const ip = req.socket.remoteAddress ?? "";
    headers["x-forwarded-for"] = prior ? `${String(prior)}, ${ip}` : ip;
    headers["x-forwarded-host"] = req.headers.host ?? "";
    headers["x-forwarded-proto"] ??= "http";
    headers.host = `127.0.0.1:${port}`;
    return headers;
  }
}

/** An uncompressed HTML page: small, and the only answer the mark goes into. */
function isPage(headers: IncomingHttpHeaders): boolean {
  return /^text\/html\b/i.test(String(headers["content-type"] ?? "")) && headers["content-encoding"] === undefined;
}

/** Pass `up`, a page, on with the sign-in mark in its head. */
function markPage(up: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  up.on("data", (chunk: Buffer) => chunks.push(chunk));
  up.on("end", () => {
    const mark = `<meta name="${SIGN_IN_META}" content="1">`;
    const html = Buffer.concat(chunks).toString("utf8");
    const body = Buffer.from(html.includes("</head>") ? html.replace("</head>", `${mark}</head>`) : html, "utf8");
    const headers = withoutHopHeaders(up.headers);
    delete headers["content-length"];
    res.writeHead(up.statusCode ?? 502, { ...headers, "content-length": String(body.length) });
    res.end(body);
  });
}

/** A request target this gateway passes on: a path, not an absolute URL or an authority. */
function validTarget(target: string | undefined): boolean {
  if (target === undefined || !target.startsWith("/") || target.startsWith("//")) return false;
  try {
    new URL(target, "http://local");
    return true;
  } catch {
    return false;
  }
}

/** Headers that describe one connection, not the message (RFC 9110 §7.6.1): never passed on. */
const HOP_HEADERS = ["connection", "keep-alive", "proxy-connection", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"];

function withoutHopHeaders(headers: IncomingHttpHeaders, keep: readonly string[] = []): IncomingHttpHeaders {
  const named = String(headers.connection ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  const drop = new Set([...HOP_HEADERS, ...named].filter((h) => !keep.includes(h)));
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !drop.has(name)));
}

/**
 * `GET /healthz`, answered here without signing in: `{"status":"ok"}` while the Teammates server's
 * own check is, else 503 with `{"status":"unavailable"}`. The server's answer is never passed on,
 * since it can say why it failed to start.
 */
function healthz(res: ServerResponse, port: number | undefined): void {
  const answer = (ok: boolean) => {
    if (res.headersSent) return;
    res.writeHead(ok ? 200 : 503, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ status: ok ? "ok" : "unavailable" }));
  };
  if (port === undefined) return answer(false);
  const check = httpRequest({ host: "127.0.0.1", port, method: "GET", path: "/healthz", timeout: 4000 }, (up) => {
    up.resume();
    answer(up.statusCode === 200);
  });
  check.on("timeout", () => check.destroy());
  check.on("error", () => answer(false));
  check.end();
}

/** While the Teammates server starts or restarts: a page that tries again, or 503 for anything else. */
function starting(res: ServerResponse): void {
  res.writeHead(503, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "2" });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="2"><title>Starting…</title><style>${STYLE}</style></head><body><main><h1>Teammates is starting</h1><p class="sub">This page reloads when it's ready.</p></main></body></html>`);
}

/** Teammates' paper and night grounds, so the page reads as the app it opens. */
const STYLE = `:root{--bg:#f7f5ef;--ink:#1b1a15;--muted:#5f5b50;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#0c0b0a;--ink:#ece7da;--muted:#aea895}}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:360px;margin:14vh auto 0;padding:0 16px}h1{font-size:21px;font-weight:600;margin:0 0 4px}.sub{color:var(--muted);margin:0 0 24px}`;
