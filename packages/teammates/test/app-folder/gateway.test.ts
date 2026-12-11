/**
 * `teammates serve`'s sign-in gateway, in front of a stand-in for the Teammates server: nothing
 * passes without the password, a signed-in browser reaches pages, API and sockets with its session
 * cookie taken off, guessing slows down, and a new password signs everyone out. The sign-in itself
 * is `@flow-state-dev/node/sign-in`, tested there.
 */
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { hashPassword } from "@flow-state-dev/node/sign-in";
import { createGateway, type GatewayOptions } from "../../server/gateway.ts";

/** The gateway is given only the password's hash, as `teammates serve` gives it. */
const HASH = hashPassword("correct horse battery");

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

const listen = async (server: Server) => {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
};

/** What the stand-in server saw of the last request. */
interface Seen {
  url: string;
  headers: IncomingHttpHeaders;
}

/** A stand-in Teammates server that answers with what it saw, and a gateway in front of it. */
async function setup(overrides: Partial<GatewayOptions> = {}) {
  const seen: Seen[] = [];
  // What the stand-in's own health check answers: the Teammates server says why it isn't ready.
  let health: { status: number; body: string } = { status: 200, body: '{"status":"ok"}' };
  const upstream = createServer((req, res) => {
    seen.push({ url: req.url ?? "", headers: req.headers });
    if (req.url === "/healthz") {
      res.writeHead(health.status, { "content-type": "application/json" });
      res.end(health.body);
      return;
    }
    if (req.url === "/page") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><head><title>Teammates</title></head><body>upstream page</body></html>");
      return;
    }
    res.writeHead(200, { "content-type": req.url === "/" ? "text/html" : "text/plain" });
    res.end(`upstream ${req.url}`);
  });
  upstream.on("upgrade", (req, socket) => {
    seen.push({ url: req.url ?? "", headers: req.headers });
    socket.end("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: test\r\n\r\n");
  });
  const upstreamPort = await listen(upstream);
  let passwordHash = HASH;
  let target: number | undefined = upstreamPort;
  const gateway = createGateway({ passwordHash: () => passwordHash, target: () => target, name: "Acme team", appDir: "/srv/teammates/app", ...overrides });
  const port = await listen(gateway);
  return {
    seen,
    port,
    setPassword: (next: string) => (passwordHash = hashPassword(next)),
    stop: () => (target = undefined),
    setHealth: (next: { status: number; body: string }) => (health = next),
  };
}

/** One request to the gateway, the body read whole. */
function call(port: number, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: init.method ?? "GET", headers: init.headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end(init.body);
  });
}

const signIn = (port: number, password: string, next = "/", headers: Record<string, string> = {}) =>
  call(port, "/sign-in", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams({ password, next }).toString() });

/** The session cookie a sign-in set, as a `cookie` header value. */
const sessionOf = (headers: IncomingHttpHeaders) => String(headers["set-cookie"]?.[0] ?? "").split(";")[0]!;

/** An upgrade request; resolves with the status line the gateway answered. */
function upgrade(port: number, headers: Record<string, string>) {
  return new Promise<number>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/flows/users/you/stream", headers: { connection: "Upgrade", upgrade: "test", ...headers } });
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve(res.statusCode ?? 0);
    });
    req.on("response", (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", (error: NodeJS.ErrnoException) => (error.code === "ECONNRESET" ? resolve(401) : reject(error)));
    req.end();
  });
}

describe("the sign-in gateway", () => {
  it("lets nothing through without the password: a page goes to sign in, anything else is refused", async () => {
    const { port, seen } = await setup();
    const page = await call(port, "/?worker=w", { headers: { accept: "text/html" } });
    expect(page.status).toBe(302);
    expect(page.headers.location).toBe(`/sign-in?next=${encodeURIComponent("/?worker=w")}`);
    expect((await call(port, "/api/flows")).status).toBe(401);
    expect((await call(port, "/api/flows/app-admin-keys")).status).toBe(401);
    expect(await upgrade(port, {})).toBe(401);
    expect(seen).toEqual([]);

    const form = await call(port, "/sign-in?next=%2F%3Fworker%3Dw");
    expect(form.status).toBe(200);
    expect(form.body).toContain("Acme team");
    expect(form.body).toContain('value="/?worker=w"');
  });

  it("signs in with the password, and passes the browser through with its session cookie taken off", async () => {
    const { port, seen } = await setup();
    const wrong = await signIn(port, "not it");
    expect(wrong.status).toBe(401);
    expect(wrong.body).toContain("Wrong password. Try again.");
    expect(wrong.headers["set-cookie"]).toBeUndefined();

    const right = await signIn(port, "correct horse battery", "/?worker=w");
    expect(right.status).toBe(303);
    expect(right.headers.location).toBe("/?worker=w");
    expect(String(right.headers["set-cookie"])).toMatch(/HttpOnly; SameSite=Lax; Max-Age=\d+$/);
    const session = sessionOf(right.headers);

    const api = await call(port, "/api/flows?x=1", { headers: { cookie: `theme=night; ${session}`, host: "teammates.example.com" } });
    expect(api.status).toBe(200);
    expect(api.body).toBe("upstream /api/flows?x=1");
    const [forwarded] = seen;
    expect(forwarded!.headers.cookie).toBe("theme=night");
    expect(forwarded!.headers.host).toMatch(/^127\.0\.0\.1:\d+$/);
    expect(forwarded!.headers["x-forwarded-host"]).toBe("teammates.example.com");
    expect(await upgrade(port, { cookie: session })).toBe(101);
    expect(seen[1]!.headers.cookie).toBeUndefined();

    // Signed in, the sign-in page sends the browser on.
    expect((await call(port, "/sign-in?next=%2Fa", { headers: { cookie: session } })).headers.location).toBe("/a");
    const out = await call(port, "/sign-out", { method: "POST", headers: { cookie: session } });
    expect(out.status).toBe(303);
    expect(String(out.headers["set-cookie"])).toContain("Max-Age=0");
  });

  // The page offers Sign out only when it knows it sits behind the sign-in: the gateway says so, the server can't.
  it("marks each page it passes on as behind the sign-in, and leaves other answers as they are", async () => {
    const { port } = await setup();
    const cookie = sessionOf((await signIn(port, "correct horse battery")).headers);
    const page = await call(port, "/page", { headers: { accept: "text/html", cookie } });
    expect(page.status).toBe(200);
    expect(page.body).toBe('<!doctype html><html><head><title>Teammates</title><meta name="teammates-sign-in" content="1"></head><body>upstream page</body></html>');
    expect(Number(page.headers["content-length"])).toBe(Buffer.byteLength(page.body));
    expect((await call(port, "/api/flows", { headers: { cookie } })).body).toBe("upstream /api/flows");
  });

  it("signs everyone out when the password changes", async () => {
    const gateway = await setup();
    const session = sessionOf((await signIn(gateway.port, "correct horse battery")).headers);
    expect((await call(gateway.port, "/api/flows", { headers: { cookie: session } })).status).toBe(200);
    gateway.setPassword("a brand new password");
    expect((await call(gateway.port, "/api/flows", { headers: { cookie: session } })).status).toBe(401);
  });

  // The cookie key is random per process, never taken from the stored hash: a restart is a new key.
  it("ends every session when it restarts, with the same password hash", async () => {
    const before = await setup();
    const session = sessionOf((await signIn(before.port, "correct horse battery")).headers);
    expect((await call(before.port, "/api/flows", { headers: { cookie: session } })).status).toBe(200);
    const after = await setup();
    expect((await call(after.port, "/api/flows", { headers: { cookie: session } })).status).toBe(401);
  });

  it("refuses a cookie it didn't sign, or one past its expiry", async () => {
    let now = Date.now();
    const { port } = await setup({ now: () => now });
    const session = sessionOf((await signIn(port, "correct horse battery")).headers);
    const [name, value] = session.split("=");
    const [expiry] = value!.split(".");
    expect((await call(port, "/api/flows", { headers: { cookie: `${name}=${Number(expiry) + 999}.${value!.split(".")[1]}` } })).status).toBe(401);
    now += 15 * 24 * 60 * 60 * 1000;
    expect((await call(port, "/api/flows", { headers: { cookie: session } })).status).toBe(401);
  });

  it("makes an address wait once it has failed five times in a row", async () => {
    const { port } = await setup();
    for (let i = 0; i < 5; i++) expect((await signIn(port, `guess ${i}`)).status).toBe(401);
    const held = await signIn(port, "correct horse battery");
    expect(held.status).toBe(429);
    expect(held.headers["retry-after"]).toBe("1");
    expect(held.headers["set-cookie"]).toBeUndefined();
  }, 20_000);

  // A browser doesn't scope cookies by port: two app folders served on one host share its cookie jar.
  it("keeps two app folders' sessions apart in one browser, so signing in to one doesn't sign out the other", async () => {
    const first = await setup({ appDir: "/srv/teammates/first" });
    const second = await setup({ appDir: "/srv/teammates/second" });
    const jar = new Map<string, string>();
    const keep = (headers: IncomingHttpHeaders) => {
      const [name, value] = sessionOf(headers).split("=");
      jar.set(name!, value!);
    };
    keep((await signIn(first.port, "correct horse battery")).headers);
    keep((await signIn(second.port, "correct horse battery")).headers);
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    expect((await call(first.port, "/api/flows", { headers: { cookie } })).status).toBe(200);
    expect((await call(second.port, "/api/flows", { headers: { cookie } })).status).toBe(200);
  });

  it("names the same app folder's cookie the same way every time it is served", async () => {
    const before = sessionOf((await signIn((await setup()).port, "correct horse battery")).headers).split("=")[0];
    const after = sessionOf((await signIn((await setup()).port, "correct horse battery")).headers).split("=")[0];
    expect(after).toBe(before);
  });

  // /healthz answers without signing in, so it may say whether the server is up and nothing more.
  it("answers the health check itself: ok while the server is up, a bare 503 otherwise, never the server's reason", async () => {
    const gateway = await setup();
    const up = await call(gateway.port, "/healthz");
    expect(up.status).toBe(200);
    expect(JSON.parse(up.body)).toEqual({ status: "ok" });

    gateway.setHealth({ status: 503, body: '{"status":"error","error":"SQLITE_CANTOPEN: /data/teammates/store.db"}' });
    const failing = await call(gateway.port, "/healthz");
    expect(failing.status).toBe(503);
    expect(failing.body).not.toContain("SQLITE_CANTOPEN");
    expect(failing.body).not.toContain("/data/teammates");

    gateway.stop();
    const starting = await call(gateway.port, "/healthz");
    expect(starting.status).toBe(503);
    expect(starting.body).not.toContain("refresh");
  });

  it("shows a page that retries while the server starts", async () => {
    const gateway = await setup();
    gateway.stop();
    const session = sessionOf((await signIn(gateway.port, "correct horse battery")).headers);
    const waiting = await call(gateway.port, "/", { headers: { cookie: session, accept: "text/html" } });
    expect(waiting.status).toBe(503);
    expect(waiting.body).toContain('http-equiv="refresh"');
  });
});

// Every request here comes from 127.0.0.1, as it does through Caddy or nginx on the same machine.
describe("behind a proxy on the same machine", () => {
  const from = (client: string) => ({ "x-forwarded-for": `198.51.100.1, ${client}` });

  it("trusting it, counts failures against the client the proxy saw, so one guesser doesn't lock out the team", async () => {
    const { port } = await setup({ trustProxy: true });
    for (let i = 0; i < 5; i++) expect((await signIn(port, `guess ${i}`, "/", from("203.0.113.7"))).status).toBe(401);
    expect((await signIn(port, "correct horse battery", "/", from("203.0.113.7"))).status).toBe(429);
    expect((await signIn(port, "correct horse battery", "/", from("203.0.113.8"))).status).toBe(303);
  }, 20_000);

  it("without it, reads no forwarded header: a client can't get fresh attempts by naming another address", async () => {
    const { port } = await setup();
    for (let i = 0; i < 5; i++) expect((await signIn(port, `guess ${i}`, "/", from(`203.0.113.${i}`))).status).toBe(401);
    expect((await signIn(port, "correct horse battery", "/", from("203.0.113.99"))).status).toBe(429);
  }, 20_000);
});
