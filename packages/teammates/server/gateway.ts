/**
 * The sign-in in front of a Teammates server reached from other machines: what `teammates serve`
 * listens with. The Teammates server itself listens on loopback; this gateway listens on the public
 * address, asks for the app's password, and passes every request of a signed-in browser through:
 * pages, the flow API, live streams and WebSocket upgrades.
 *
 * - `GET /sign-in` is the page; `POST /sign-in` checks the password and, on a match, sets the
 *   session cookie and sends the browser on to the address it first asked for. `POST /sign-out`
 *   clears it. `GET /healthz` passes through for a container's health check. Nothing else gets
 *   through without the cookie: a page load is sent to the sign-in page, anything else gets 401.
 * - The cookie is `<expiry>.<HMAC-SHA256(secret, password digest + expiry)>`: nothing is stored,
 *   it can't be forged or extended without the secret, and changing the password signs everyone
 *   out. It is `HttpOnly`, `SameSite=Lax`, and `Secure` when the request came in over HTTPS
 *   (`x-forwarded-proto` from a TLS terminator in front) or `secureCookie` is set. It is taken off
 *   every request before the Teammates server sees it.
 * - Guessing is slow: every failure answers after {@link FAILURE_DELAY_MS}; past
 *   {@link FREE_FAILURES} failures an address waits, doubling per failure up to
 *   {@link MAX_LOCKOUT_MS}; and a few attempts are checked at once. An address is the socket's,
 *   never a forwarded header a client could set (an IPv6 address counts as its /64).
 *
 * The super app's sign-in (`apps/super-app/auth.mjs`) has the same design for a user name and a
 * password; the two share no code because the super app runs as plain scripts on no package.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect } from "node:net";
import type { Duplex } from "node:stream";

const COOKIE = "teammates_session";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 14;
/** Every failed sign-in answers after at least this long. */
const FAILURE_DELAY_MS = 750;
/** Consecutive failures from one address before it must wait; the wait doubles per further failure. */
const FREE_FAILURES = 5;
const MAX_LOCKOUT_MS = 15 * 60 * 1000;
/** How long an address's failures are remembered with no new one: far past the longest wait. */
const FORGET_AFTER_MS = 24 * 60 * 60 * 1000;
/** Sign-ins being checked at once, per address and in all. More are turned away. */
const MAX_PENDING_PER_ADDRESS = 2;
const MAX_PENDING = 32;
/** A sign-in form that hasn't arrived by then is dropped. */
const FORM_TIMEOUT_MS = 5000;
/** Addresses remembered at most; past it the oldest expired record makes room. */
const MAX_TRACKED = 10_000;

/** The shortest password `teammates serve` takes. */
export const MIN_PASSWORD_LENGTH = 10;

/** What the gateway signs in to, and where it passes requests. */
export interface GatewayOptions {
  /** The password a person signs in with, read at each check: a new one signs everyone out. */
  readonly password: () => string;
  /** Signs the session cookie. Keep it across restarts, or every restart signs everyone out. */
  readonly secret: string;
  /** The Teammates server's loopback port, or `undefined` while it is starting. Read per request. */
  readonly target: () => number | undefined;
  /** The team's name, on the sign-in page. */
  readonly name: string;
  /** Mark the cookie `Secure` whatever the request says: set it when TLS ends in front of this server. */
  readonly secureCookie?: boolean;
  /** The clock, in ms. Tests pass their own. */
  readonly now?: () => number;
}

/** Who a sign-in attempt counts against: an IPv4 address, or an IPv6 address's /64 network. */
export function addressKey(ip: string | undefined): string {
  const address = String(ip ?? "").toLowerCase().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, "");
  if (!address.includes(":")) return address;
  const [head = "", tail = ""] = address.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === "" ? [] : tail.split(":");
  const groups = address.includes("::") ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** An address on this server to go to after signing in: a local path only, never another origin. */
export function safeNext(value: unknown): string {
  // A browser drops a tab or newline from a URL and reads `\` as `/`, so `/\t/evil.example` would reach `//evil.example`.
  if (typeof value !== "string" || /[\x00-\x1f\x7f\\]/.test(value) || !value.startsWith("/") || value.startsWith("//")) return "/";
  let url: URL;
  try {
    url = new URL(value, "http://local");
  } catch {
    return "/";
  }
  // The parsed path is what the browser follows: `/a/..//evil.example` normalizes to `//evil.example`.
  if (url.origin !== "http://local" || url.pathname.startsWith("//") || url.pathname.startsWith("/sign-in")) return "/";
  return url.pathname + url.search + url.hash;
}

/** Constant-time equality that leaks neither contents nor length: both sides are hashed first. */
const equal = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

/** The cookies a request carries, by name. */
function cookies(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return out;
}

/** The gateway: an HTTP server to `listen` on the public address. */
export function createGateway(options: GatewayOptions): Server {
  const clock = options.now ?? Date.now;
  const failures = new Map<string, { count: number; at: number }>();
  const pendingBy = new Map<string, number>();
  let pending = 0;
  const sockets = new Set<Duplex>();

  const lockedFor = (key: string): number => {
    const record = failures.get(key);
    if (record === undefined || clock() - record.at >= FORGET_AFTER_MS || record.count < FREE_FAILURES) return 0;
    return Math.max(0, record.at + Math.min(MAX_LOCKOUT_MS, 1000 * 2 ** (record.count - FREE_FAILURES)) - clock());
  };
  const recordFailure = (key: string) => {
    const now = clock();
    const record = failures.get(key);
    const count = record !== undefined && now - record.at < FORGET_AFTER_MS ? record.count + 1 : 1;
    failures.delete(key);
    // Map order is insertion order: the first key failed longest ago, and is dropped only once expired.
    if (failures.size >= MAX_TRACKED) {
      const oldest = failures.entries().next().value;
      if (oldest !== undefined && now - oldest[1].at >= FORGET_AFTER_MS) failures.delete(oldest[0]);
    }
    if (failures.size < MAX_TRACKED) failures.set(key, { count, at: now });
  };
  const release = (key: string) => {
    pending -= 1;
    const left = (pendingBy.get(key) ?? 1) - 1;
    if (left <= 0) pendingBy.delete(key);
    else pendingBy.set(key, left);
  };

  const sign = (expiry: string) => {
    const passwordDigest = createHash("sha256").update(options.password()).digest("base64url");
    return createHmac("sha256", options.secret).update(`${passwordDigest}\n${expiry}`).digest("base64url");
  };
  const signedIn = (req: IncomingMessage): boolean => {
    const value = cookies(req.headers.cookie).get(COOKIE);
    const [expiry, mac] = value?.split(".") ?? [];
    return expiry !== undefined && mac !== undefined && Number(expiry) > clock() / 1000 && equal(mac, sign(expiry));
  };
  const cookie = (req: IncomingMessage, value: string, maxAge: number) => {
    const secure = options.secureCookie === true || String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]!.trim() === "https";
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  };

  /** Answers the sign-in routes and turns away anything not signed in. `true` when answered here. */
  const gate = (req: IncomingMessage, res: ServerResponse): boolean => {
    const url = new URL(req.url ?? "/", "http://local");
    if (url.pathname === "/sign-in" && req.method === "GET") {
      if (signedIn(req)) redirect(res, safeNext(url.searchParams.get("next")));
      else signInPage(res, 200, { name: options.name, next: safeNext(url.searchParams.get("next")) });
      return true;
    }
    if (url.pathname === "/sign-in" && req.method === "POST") {
      const key = addressKey(req.socket.remoteAddress);
      const wait = lockedFor(key);
      if (wait > 0 || pending >= MAX_PENDING || (pendingBy.get(key) ?? 0) >= MAX_PENDING_PER_ADDRESS) {
        const seconds = Math.max(1, Math.ceil(wait / 1000));
        res.setHeader("retry-after", String(seconds));
        signInPage(res, 429, { name: options.name, next: "/", error: `Too many attempts. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.` });
        req.resume();
        return true;
      }
      pending += 1;
      pendingBy.set(key, (pendingBy.get(key) ?? 0) + 1);
      readForm(req, (form) => {
        const next = safeNext(form.get("next"));
        if (equal(form.get("password") ?? "", options.password())) {
          release(key);
          failures.delete(key);
          const expiry = String(Math.floor(clock() / 1000) + MAX_AGE_SECONDS);
          res.setHeader("set-cookie", cookie(req, `${expiry}.${sign(expiry)}`, MAX_AGE_SECONDS));
          return redirect(res, next, 303);
        }
        recordFailure(key);
        setTimeout(() => {
          release(key);
          signInPage(res, 401, { name: options.name, next, error: "Wrong password. Try again." });
        }, FAILURE_DELAY_MS);
      });
      return true;
    }
    if (url.pathname === "/sign-out" && req.method === "POST") {
      res.setHeader("set-cookie", cookie(req, "", 0));
      redirect(res, "/sign-in", 303);
      return true;
    }
    if (url.pathname === "/healthz" && req.method === "GET") return false;
    if (signedIn(req)) return false;
    // A page load goes to the sign-in page and comes back after; anything else (API, assets, streams) is refused.
    if (req.method === "GET" && String(req.headers.accept ?? "").includes("text/html")) {
      redirect(res, `/sign-in?next=${encodeURIComponent(safeNext(req.url))}`);
      return true;
    }
    res.writeHead(401, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end("Sign in at /sign-in first.\n");
    return true;
  };

  const server = createServer((req, res) => {
    if (!validTarget(req.url)) {
      res.writeHead(400, { "content-type": "text/plain" });
      res.end("Bad request target.\n");
      return;
    }
    if (gate(req, res)) return;
    const port = options.target();
    if (port === undefined) return starting(res);
    const upstream = httpRequest({ host: "127.0.0.1", port, method: req.method, path: req.url, headers: forwardedHeaders(req, port) }, (up) => {
      // A server that stops mid-response must end the browser's too: a live stream reconnects only once its read fails.
      up.on("close", () => {
        if (!up.complete) res.destroy();
      });
      res.writeHead(up.statusCode ?? 502, withoutHopHeaders(up.headers));
      up.pipe(res);
    });
    upstream.on("error", () => (res.headersSent ? res.destroy() : starting(res)));
    // A closed tab ends the upstream request, so a live stream doesn't outlive its reader.
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  });

  server.on("upgrade", (req: IncomingMessage, socket, head: Buffer) => {
    const port = options.target();
    if (!validTarget(req.url) || !signedIn(req) || port === undefined) {
      socket.end(`HTTP/1.1 ${port === undefined && signedIn(req) ? "503 Service Unavailable" : "401 Unauthorized"}\r\nConnection: close\r\n\r\n`);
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
    const rest = [...cookies(req.headers.cookie)].filter(([name]) => name !== COOKIE);
    const headers = withoutHopHeaders({ ...req.headers }, upgrade ? ["connection", "upgrade"] : []);
    if (rest.length === 0) delete headers.cookie;
    else headers.cookie = rest.map(([k, v]) => `${k}=${v}`).join("; ");
    const prior = headers["x-forwarded-for"];
    const ip = req.socket.remoteAddress ?? "";
    headers["x-forwarded-for"] = prior ? `${String(prior)}, ${ip}` : ip;
    headers["x-forwarded-host"] = req.headers.host ?? "";
    headers["x-forwarded-proto"] ??= "http";
    headers.host = `127.0.0.1:${port}`;
    return headers;
  }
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

function redirect(res: ServerResponse, location: string, status = 302): void {
  res.writeHead(status, { location, "cache-control": "no-store" });
  res.end();
}

/** While the Teammates server starts or restarts: a page that tries again, or 503 for anything else. */
function starting(res: ServerResponse): void {
  res.writeHead(503, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "2" });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="2"><title>Starting…</title><style>${STYLE}</style></head><body><main><h1>Teammates is starting</h1><p class="sub">This page reloads when it's ready.</p></main></body></html>`);
}

/**
 * Reads a small urlencoded form, calling `done` exactly once: with the form, or with an empty one
 * when the body is over 8 KiB, the upload breaks off, or it hasn't arrived within FORM_TIMEOUT_MS.
 */
function readForm(req: IncomingMessage, done: (form: URLSearchParams) => void): void {
  let body = "";
  let finished = false;
  const timer = setTimeout(() => {
    finish(new URLSearchParams());
    req.destroy();
  }, FORM_TIMEOUT_MS);
  function finish(form: URLSearchParams) {
    clearTimeout(timer);
    if (finished) return;
    finished = true;
    done(form);
  }
  req.setEncoding("utf8");
  req.on("data", (chunk: string) => {
    body += chunk;
    if (body.length > 8192) {
      finish(new URLSearchParams());
      req.destroy();
    }
  });
  req.on("end", () => finish(new URLSearchParams(body)));
  req.on("error", () => finish(new URLSearchParams()));
  req.on("close", () => finish(new URLSearchParams()));
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Teammates' paper and night grounds, so the sign-in page reads as the app it opens. */
const STYLE = `:root{--bg:#f7f5ef;--card:#fffdf8;--ink:#1b1a15;--muted:#5f5b50;--line:#1b1a1529;--accent:#1b1a15;--on-accent:#f7f5ef;--bad:#a83e28;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#0c0b0a;--card:#151411;--ink:#ece7da;--muted:#aea895;--line:#ece7da22;--accent:#ece7da;--on-accent:#0c0b0a;--bad:#e27a5f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:360px;margin:14vh auto 0;padding:0 16px}h1{font-size:21px;font-weight:600;margin:0 0 4px}.sub{color:var(--muted);margin:0 0 24px}`;

function signInPage(res: ServerResponse, status: number, { name, next, error }: { name: string; next: string; error?: string }): void {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · ${escapeHtml(name)}</title><style>${STYLE}
form{display:grid;gap:14px;padding:20px;border:1px solid var(--line);border-radius:10px;background:var(--card)}
label{display:grid;gap:6px;font-size:13px;color:var(--muted)}
input{font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}
input:focus{outline:2px solid var(--ink);outline-offset:1px}
button{font:inherit;font-weight:500;padding:9px;border:0;border-radius:6px;background:var(--accent);color:var(--on-accent);cursor:pointer}
.error{color:var(--bad);font-size:13px;margin:0}
</style></head><body><main><h1>${escapeHtml(name)}</h1><p class="sub">Sign in to your teammates.</p>
<form method="post" action="/sign-in">${error === undefined ? "" : `<p class="error" role="alert">${escapeHtml(error)}</p>`}
<input type="hidden" name="next" value="${escapeHtml(next)}">
<input type="text" name="username" value="teammates" autocomplete="username" hidden>
<label>Password<input name="password" type="password" autocomplete="current-password" required autofocus></label>
<button type="submit">Sign in</button></form></main></body></html>`);
}
