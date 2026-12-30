/**
 * A password sign-in in front of a Node HTTP server, for a server reached from other machines:
 * `apps/super-app` and `flow-state serve` put it in front of what they proxy, and `serve({ signIn })`
 * runs it on its own port.
 *
 * - Open without signing in: `GET` and `POST /sign-in`, `POST /sign-out`. Anything else needs the
 *   session cookie: a page load is sent to the sign-in page, any other request gets 401.
 * - The server holds only a scrypt hash of the password ({@link hashPassword}), never the password.
 * - The cookie is `<expiry>.<HMAC-SHA256(secret, user name + hash digest + expiry)>`: nothing is
 *   stored, it can't be forged or extended without the secret, and a new password signs everyone
 *   out. The secret is random per process unless given, and never comes from the hash, so the hash
 *   forges nothing. `HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS (`x-forwarded-proto`) or
 *   with `secureCookie`. {@link SignIn.strip} takes it off before the server behind sees a request.
 * - Failed sign-ins count against the connecting address (an IPv6 address as its /64): the
 *   socket's, or with `trustProxy` and a loopback socket, the last `X-Forwarded-For` hop.
 * - {@link plainHttpRefusal}: the start a server behind it refuses, off loopback over plain HTTP.
 *
 * Plain Node with erasable types only: the super app imports this file as it is, with no build.
 */
import { createHash, createHmac, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";

/** scrypt's cost (N, r, p). A stored hash names it, and only this one is read, so scrypt never meets parameters it refuses. */
const SCRYPT = { N: 16384, r: 8, p: 1 } as const;
const HASH_BYTES = 32;
/** `scrypt:<N>:<r>:<p>:<salt>:<hash>`, salt and hash base64url: no `$`, so env files and compose take it as written. */
const HASH_FORMAT = new RegExp(`^scrypt:${SCRYPT.N}:${SCRYPT.r}:${SCRYPT.p}:([\\w-]{16,}):([\\w-]{40,})$`);

/** A password hash a sign-in can store: `scrypt:<N>:<r>:<p>:<salt>:<hash>`, with a new random salt each time. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, HASH_BYTES, SCRYPT);
  return `scrypt:${SCRYPT.N}:${SCRYPT.r}:${SCRYPT.p}:${salt.toString("base64url")}:${hash.toString("base64url")}`;
}

/** Whether `value` reads as a hash {@link hashPassword} makes. */
export function isPasswordHash(value: string): boolean {
  return HASH_FORMAT.test(value);
}

/** Whether `password` matches `stored`, compared in constant time; `false` for a hash that doesn't read. */
function verifyPassword(stored: string, password: string, done: (ok: boolean) => void): void {
  const match = HASH_FORMAT.exec(stored);
  if (match === null) return done(false);
  const [, salt, hash] = match;
  const expected = Buffer.from(hash!, "base64url");
  scrypt(password, Buffer.from(salt!, "base64url"), expected.length, SCRYPT, (error, derived) => done(error === null && timingSafeEqual(derived, expected)));
}

/**
 * Whether `host` is a loopback interface (127.0.0.0/8, ::1, localhost), reachable
 * only from the same machine. Any other host is network-exposed.
 */
export function isLoopbackHost(host: string): boolean {
  if (host === "localhost") return true;
  if (isIP(host) === 4) return host === "127.0.0.1" || host.startsWith("127.");
  if (isIP(host) === 6) return host === "::1";
  return false;
}

/** What {@link plainHttpRefusal} reads: the operator's two answers, and the variables they come from. */
export interface PlainHttpOptions {
  /** HTTPS is in front of this server: TLS ends at a proxy. */
  readonly secureCookie: boolean;
  /** Plain HTTP is allowed anyway, on a network the operator trusts. */
  readonly allowHttp: boolean;
  /** The app's variable for each, named in the refusal. */
  readonly names: { readonly secureCookie: string; readonly allowHttp: string };
}

/**
 * Why a server behind this sign-in won't listen on `host`, or `undefined` when it may. Off loopback
 * the password and the session cookie cross a network: only over HTTPS, unless the operator allows
 * plain HTTP. The caller reads both answers from where it was started, never from a file the app
 * can write.
 */
export function plainHttpRefusal(host: string, { secureCookie, allowHttp, names }: PlainHttpOptions): string | undefined {
  if (isLoopbackHost(host) || secureCookie || allowHttp) return undefined;
  return (
    `Refusing to serve on ${host} over plain HTTP: the password and session cookie would cross the network unencrypted.\n` +
    `Put HTTPS in front and set ${names.secureCookie}=1, or set ${names.allowHttp}=1 on a network you trust.`
  );
}

const MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
/** Every failed sign-in answers after at least this long. */
const FAILURE_DELAY_MS = 750;
/** Consecutive failures from one address before it must wait; the wait doubles per further failure, up to the cap. */
const FREE_FAILURES = 5;
const MAX_LOCKOUT_MS = 15 * 60 * 1000;
/**
 * How long an address's failures are remembered with no new one. Far longer than the longest
 * lockout, so waiting a lockout out never earns fresh free attempts; only a correct sign-in clears
 * the record sooner.
 */
const FORGET_AFTER_MS = 24 * 60 * 60 * 1000;
/** Sign-in attempts being checked at once: per address, and across every address. More are turned away. */
const MAX_PENDING_PER_ADDRESS = 2;
const MAX_PENDING = 32;
/** A sign-in form that hasn't fully arrived by then is dropped, freeing its slot. */
const FORM_TIMEOUT_MS = 5000;
/**
 * Failed sign-ins allowed per minute across every address. Past it, an address that has failed
 * recently waits out the minute, so a guesser spread over many addresses can't keep each one busy.
 * An address with no recent failure is not held back by it, so a guessing loop elsewhere can't lock
 * a real user out.
 */
const GLOBAL_FAILURES_PER_MINUTE = 60;
/**
 * Addresses remembered at most. Only records past FORGET_AFTER_MS are ever dropped to make room: a
 * full record of live ones means many addresses are failing at once, and every address not in it is
 * held to the global limit.
 */
const MAX_TRACKED = 10_000;

/** What a sign-in checks, and how its page and cookie read. */
export interface SignInOptions {
  /** The session cookie's name. Browsers share cookies across a host's ports, so one name per server. */
  readonly cookie: string;
  /** What the sign-in page opens: its heading and title. */
  readonly name: string;
  /** The user name asked for. Left out, the page asks for the password alone. */
  readonly username?: string;
  /** The password's hash from {@link hashPassword}, read at each check. The password itself is never given. */
  readonly passwordHash: () => string;
  /**
   * Signs the session cookie. Unset, a random one per process: a restart signs everyone out. Never
   * derive it from the password hash, or whoever reads the hash can make a cookie.
   */
  readonly secret?: string;
  /** Mark the cookie `Secure` whatever the request says: TLS ends in front of this server. */
  readonly secureCookie?: boolean;
  /**
   * A reverse proxy on this machine forwards every request: an attempt from a loopback socket counts
   * against the last `X-Forwarded-For` hop, the address that proxy saw. Off (the default), always the
   * socket's address, which a client can't set.
   */
  readonly trustProxy?: boolean;
  /** The clock, in ms. Tests pass their own. */
  readonly now?: () => number;
  /** Default {@link GLOBAL_FAILURES_PER_MINUTE}. */
  readonly globalFailuresPerMinute?: number;
  /** Default {@link MAX_TRACKED}. */
  readonly maxTracked?: number;
}

/** A sign-in, for a server's request and upgrade handlers. */
export interface SignIn {
  /** Answers the sign-in routes and turns away a request not signed in. `true` when answered here. */
  handle(req: IncomingMessage, res: ServerResponse): boolean;
  /** Whether the request carries a session cookie this sign-in signed and that hasn't expired. */
  signedIn(req: IncomingMessage): boolean;
  /** The headers with the session cookie taken out, for the server behind. */
  strip(headers: IncomingHttpHeaders): IncomingHttpHeaders;
  /** The operator said a reverse proxy on this machine forwards every request ({@link SignInOptions.trustProxy}). */
  readonly trustProxy: boolean;
}

/**
 * Who a sign-in attempt counts against: an IPv4 address, or an IPv6 address's /64 network, since
 * one IPv6 host is typically handed a whole /64 and could otherwise take a fresh address per guess.
 */
function addressKey(ip: string | undefined): string {
  const address = String(ip ?? "").toLowerCase().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, "");
  if (!address.includes(":")) return address;
  const [head = "", tail = ""] = address.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === "" ? [] : tail.split(":");
  const groups = address.includes("::") ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** An address on this server to go to after signing in: a local path only, never another origin. */
function safeNext(value: unknown): string {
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

/** Whether a socket address is this machine's loopback. */
const loopback = (ip: string | undefined) => ip !== undefined && (/^(::ffff:)?127\./.test(ip) || ip === "::1");

/** A password sign-in: the routes, the cookie check, and the guessing limit. */
export function createSignIn(options: SignInOptions): SignIn {
  const { cookie: cookieName, name, username, passwordHash } = options;
  const secret = options.secret ?? randomBytes(32).toString("hex");
  const clock = options.now ?? Date.now;
  const globalFailuresPerMinute = options.globalFailuresPerMinute ?? GLOBAL_FAILURES_PER_MINUTE;
  const maxTracked = options.maxTracked ?? MAX_TRACKED;
  const failures = new Map<string, { count: number; at: number }>();
  /** Attempts being checked, by address. */
  const pendingBy = new Map<string, number>();
  let pending = 0;
  /** When each failure of the last minute happened, across every address. */
  let recentFailures: number[] = [];

  /** The address an attempt counts against. A forwarded hop only from a proxy on this machine, and only when trusted. */
  const clientAddress = (req: IncomingMessage): string | undefined => {
    const peer = req.socket.remoteAddress;
    const forwarded = req.headers["x-forwarded-for"];
    if (options.trustProxy !== true || !loopback(peer) || forwarded === undefined) return peer;
    return String(forwarded).split(",").pop()!.trim() || peer;
  };

  const lockedFor = (key: string): number => {
    const now = clock();
    recentFailures = recentFailures.filter((at) => now - at < 60_000);
    const global = recentFailures.length >= globalFailuresPerMinute ? recentFailures[0]! + 60_000 - now : 0;
    const record = failures.get(key);
    if (record === undefined || now - record.at >= FORGET_AFTER_MS) return failures.size >= maxTracked ? global : 0;
    // The global limit holds an address only while its own last failure is within the minute.
    const held = now - record.at < 60_000 ? global : 0;
    if (record.count < FREE_FAILURES) return held;
    const wait = Math.min(MAX_LOCKOUT_MS, 1000 * 2 ** (record.count - FREE_FAILURES));
    return Math.max(held, record.at + wait - now);
  };

  const recordFailure = (key: string) => {
    const now = clock();
    recentFailures.push(now);
    const record = failures.get(key);
    const count = record !== undefined && now - record.at < FORGET_AFTER_MS ? record.count + 1 : 1;
    failures.delete(key);
    // Map order is insertion order, so the first key is the one that failed longest ago: drop it only once it has expired.
    if (failures.size >= maxTracked) {
      const [oldest, last] = failures.entries().next().value!;
      if (now - last.at < FORGET_AFTER_MS) return;
      failures.delete(oldest);
    }
    failures.set(key, { count, at: now });
  };

  const release = (key: string) => {
    pending -= 1;
    const left = (pendingBy.get(key) ?? 1) - 1;
    if (left <= 0) pendingBy.delete(key);
    else pendingBy.set(key, left);
  };

  const sign = (expiry: string) => {
    // The hash only names which password the cookie was made for; the key is `secret`, never the hash.
    const hashDigest = createHash("sha256").update(passwordHash()).digest("base64url");
    return createHmac("sha256", secret).update(`${username ?? ""}\n${hashDigest}\n${expiry}`).digest("base64url");
  };

  const signedIn = (req: IncomingMessage): boolean => {
    const value = cookies(req.headers.cookie).get(cookieName);
    const [expiry, mac] = value?.split(".") ?? [];
    return expiry !== undefined && mac !== undefined && Number(expiry) > clock() / 1000 && equal(mac, sign(expiry));
  };

  const cookie = (req: IncomingMessage, value: string, maxAge: number) => {
    const secure = options.secureCookie === true || String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]!.trim() === "https";
    return `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  };

  const handle = (req: IncomingMessage, res: ServerResponse): boolean => {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://local");
    } catch {
      res.writeHead(400, { "content-type": "text/plain" });
      res.end("Bad request target.\n");
      return true;
    }
    if (url.pathname === "/sign-in" && req.method === "GET") {
      if (signedIn(req)) redirect(res, safeNext(url.searchParams.get("next")));
      else page(res, 200, { name, username, next: safeNext(url.searchParams.get("next")) });
      return true;
    }
    if (url.pathname === "/sign-in" && req.method === "POST") {
      const key = addressKey(clientAddress(req));
      const wait = lockedFor(key);
      if (wait > 0 || pending >= MAX_PENDING || (pendingBy.get(key) ?? 0) >= MAX_PENDING_PER_ADDRESS) {
        const seconds = Math.max(1, Math.ceil(wait / 1000));
        res.setHeader("retry-after", String(seconds));
        page(res, 429, { name, username, next: "/", error: `Too many attempts. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.` });
        req.resume();
        return true;
      }
      pending += 1;
      pendingBy.set(key, (pendingBy.get(key) ?? 0) + 1);
      readForm(req, (form) => {
        const next = safeNext(form.get("next"));
        // Both compared every time, so a wrong user name answers no faster than a wrong password.
        const userOk = username === undefined || equal(form.get("username") ?? "", username);
        verifyPassword(passwordHash(), form.get("password") ?? "", (passOk) => {
          if (userOk && passOk) {
            release(key);
            failures.delete(key);
            const expiry = String(Math.floor(clock() / 1000) + MAX_AGE_SECONDS);
            res.setHeader("set-cookie", cookie(req, `${expiry}.${sign(expiry)}`, MAX_AGE_SECONDS));
            return redirect(res, next, 303);
          }
          recordFailure(key);
          setTimeout(() => {
            release(key);
            page(res, 401, { name, username, next, error: username === undefined ? "Wrong password. Try again." : "That user name and password don't match." });
          }, FAILURE_DELAY_MS);
        });
      });
      return true;
    }
    if (url.pathname === "/sign-out" && req.method === "POST") {
      // Only a signed-in request clears the cookie: a cross-site form carries no Lax cookie, so it signs no one out.
      if (signedIn(req)) res.setHeader("set-cookie", cookie(req, "", 0));
      redirect(res, "/sign-in", 303);
      return true;
    }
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

  const strip = (headers: IncomingHttpHeaders): IncomingHttpHeaders => {
    const rest = [...cookies(headers.cookie)].filter(([key]) => key !== cookieName);
    const out = { ...headers };
    if (rest.length === 0) delete out.cookie;
    else out.cookie = rest.map(([k, v]) => `${k}=${v}`).join("; ");
    return out;
  };

  return { handle, signedIn, strip, trustProxy: options.trustProxy === true };
}

function redirect(res: ServerResponse, location: string, status = 302): void {
  res.writeHead(status, { location, "cache-control": "no-store" });
  res.end();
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

const STYLE = `:root{color-scheme:light dark;--bg:Canvas;--card:Canvas;--ink:CanvasText;--muted:GrayText;--line:color-mix(in srgb,CanvasText 16%,transparent);--accent:CanvasText;--on-accent:Canvas;--bad:light-dark(#b42318,#f97066)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:360px;margin:14vh auto 0;padding:0 16px}h1{font-size:21px;font-weight:600;margin:0 0 4px}.sub{color:var(--muted);margin:0 0 24px}
form{display:grid;gap:14px;padding:20px;border:1px solid var(--line);border-radius:10px;background:var(--card)}
label{display:grid;gap:6px;font-size:13px;color:var(--muted)}
input{font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}
input:focus{outline:2px solid var(--ink);outline-offset:1px}
button{font:inherit;font-weight:500;padding:9px;border:0;border-radius:6px;background:var(--accent);color:var(--on-accent);cursor:pointer}
.error{color:var(--bad);font-size:13px;margin:0}`;

function page(res: ServerResponse, status: number, { name, username, next, error }: { name: string; username: string | undefined; next: string; error?: string }): void {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" });
  // Password only, a hidden user name still lets a password manager file the password under this server.
  const user =
    username === undefined
      ? `<input type="text" name="username" value="${escapeHtml(name)}" autocomplete="username" hidden>`
      : `<label>User name<input name="username" autocomplete="username" required autofocus></label>`;
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · ${escapeHtml(name)}</title><style>${STYLE}</style></head><body><main><h1>${escapeHtml(name)}</h1><p class="sub">Sign in to continue.</p>
<form method="post" action="/sign-in">${error === undefined ? "" : `<p class="error" role="alert">${escapeHtml(error)}</p>`}
<input type="hidden" name="next" value="${escapeHtml(next)}">
${user}
<label>Password<input name="password" type="password" autocomplete="current-password" required${username === undefined ? " autofocus" : ""}></label>
<button type="submit">Sign in</button></form></main></body></html>`);
}
