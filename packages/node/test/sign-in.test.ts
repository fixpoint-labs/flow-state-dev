/**
 * The shared sign-in, through `createSignIn` in front of a real server: where a sign-in may send the
 * browser on to, and whose failed attempts count together. Its page, cookie and lockout are tested
 * through the two servers that put it in front: `apps/super-app/proxy.test.mjs` (with a user name)
 * and Teammates' `gateway.test.ts` (password only, and behind a proxy on the same machine).
 */
import { createHash, createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createSignIn, hashPassword, isPasswordHash, plainHttpRefusal, type SignInOptions } from "../src/sign-in";

const PASSWORD = "the right password";
const HASH = hashPassword(PASSWORD);
const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve));
});

/** A server that answers 204 once signed in, behind `createSignIn` with `options`. */
async function behindSignIn(options: Partial<SignInOptions> = {}): Promise<string> {
  const signIn = createSignIn({ cookie: "test_session", name: "Test", passwordHash: () => HASH, ...options });
  const server = createServer((req, res) => {
    if (signIn.handle(req, res)) return;
    res.writeHead(204).end();
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** POST the sign-in form, as the address `from` when the sign-in trusts the proxy header. */
function post(base: string, form: Record<string, string>, from?: string): Promise<Response> {
  return fetch(`${base}/sign-in`, {
    method: "POST",
    body: new URLSearchParams(form),
    redirect: "manual",
    headers: from === undefined ? {} : { "x-forwarded-for": from },
  });
}

describe("where sign-in sends you", () => {
  it("only to a path on this server", async () => {
    const base = await behindSignIn();
    const where = async (next?: string) => (await post(base, { password: PASSWORD, ...(next === undefined ? {} : { next }) })).headers.get("location");
    expect(await where("/lab/inbox")).toBe("/lab/inbox");
    expect(await where("/lab/tasks?by=worker#top")).toBe("/lab/tasks?by=worker#top");
    expect(await where("/shift-manager/tasks/b%2F1/T-1/diff")).toBe("/shift-manager/tasks/b%2F1/T-1/diff");
    const bad = ["https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "/\n/evil.example", "/a/..//evil.example", "/./%2e%2e//evil.example", "/sign-in?next=/x", undefined];
    for (const value of bad) expect(await where(value), JSON.stringify(value)).toBe("/");
  });
});

// A server keeps only the hash, and a run that can read the server's files may read the hash: it must open nothing.
describe("the password hash", () => {
  it("says how it was made, holds no password, and is new each time", () => {
    expect(HASH).toMatch(/^scrypt:\d+:\d+:\d+:[\w-]+:[\w-]+$/);
    expect(HASH).not.toContain(PASSWORD);
    expect(isPasswordHash(HASH)).toBe(true);
    expect(isPasswordHash(PASSWORD)).toBe(false);
    expect(hashPassword(PASSWORD)).not.toBe(HASH);
  });

  // scrypt throws on parameters it can't use (N must be a power of two): only the ones hashPassword writes read as a hash.
  it("reads only the scrypt parameters it makes", () => {
    const [, , , , salt, hash] = HASH.split(":");
    expect(isPasswordHash(`scrypt:16384:8:1:${salt}:${hash}`)).toBe(true);
    for (const [N, r, p] of [["16383", "8", "1"], ["32768", "8", "1"], ["16384", "0", "1"], ["16384", "8", "0"]]) {
      expect(isPasswordHash(`scrypt:${N}:${r}:${p}:${salt}:${hash}`), `${N}:${r}:${p}`).toBe(false);
    }
  });

  it("answers a sign-in against a hash scrypt can't use as a failed one, and keeps serving", async () => {
    const [, , , , salt, hash] = HASH.split(":");
    const base = await behindSignIn({ passwordHash: () => `scrypt:16383:8:1:${salt}:${hash}` });
    expect((await post(base, { password: PASSWORD })).status).toBe(401);
    expect((await fetch(`${base}/x`)).status).toBe(401);
  });

  it("signs in with the password, and not with the hash itself", async () => {
    const base = await behindSignIn();
    expect((await post(base, { password: PASSWORD })).status).toBe(303);
    expect((await post(base, { password: HASH })).status).toBe(401);
  });

  it("can't make a cookie: the cookie's key is random, not taken from the hash", async () => {
    const base = await behindSignIn();
    const expiry = String(Math.floor(Date.now() / 1000) + 3600);
    const forged = (key: string | Buffer, digest: string) => `test_session=${expiry}.${createHmac("sha256", key).update(`\n${digest}\n${expiry}`).digest("base64url")}`;
    const digest = createHash("sha256").update(HASH).digest("base64url");
    for (const key of [HASH, createHash("sha256").update(HASH).digest(), digest]) {
      expect((await fetch(`${base}/x`, { headers: { cookie: forged(key, digest) } })).status).toBe(401);
    }
  });

  it("ends every session when the server restarts: a new sign-in doesn't take the last one's cookie", async () => {
    const before = await behindSignIn();
    const session = (await post(before, { password: PASSWORD })).headers.get("set-cookie")!.split(";")[0]!;
    expect((await fetch(`${before}/x`, { headers: { cookie: session } })).status).toBe(204);
    const after = await behindSignIn();
    expect((await fetch(`${after}/x`, { headers: { cookie: session } })).status).toBe(401);
  });
});

// A cross-site form can POST /sign-out but carries no Lax cookie: it must not be able to sign anyone out.
describe("signing out", () => {
  it("clears the cookie only for a request that is signed in", async () => {
    const base = await behindSignIn();
    const signOut = (cookie?: string) => fetch(`${base}/sign-out`, { method: "POST", redirect: "manual", headers: cookie === undefined ? {} : { cookie } });
    expect((await signOut()).headers.get("set-cookie")).toBeNull();
    expect((await signOut("test_session=1.forged")).headers.get("set-cookie")).toBeNull();
    const session = (await post(base, { password: PASSWORD })).headers.get("set-cookie")!.split(";")[0]!;
    const out = await signOut(session);
    expect(out.status).toBe(303);
    expect(out.headers.get("set-cookie")).toMatch(/^test_session=; .*Max-Age=0/);
  });
});

describe("whose attempts count together", () => {
  // With a limit of one failure a minute, an address that has failed waits; one that hasn't, doesn't.
  const options = { trustProxy: true, globalFailuresPerMinute: 1 };
  const held = async (base: string, from: string) => (await post(base, { password: "wrong" }, from)).status === 429;

  it("groups an IPv6 network's addresses, and only that network's", async () => {
    const base = await behindSignIn(options);
    expect((await post(base, { password: "wrong" }, "2001:db8:1:2:aaaa::1")).status).toBe(401);
    expect(await held(base, "2001:0db8:0001:0002:ffff:1:2:3")).toBe(true);
    expect(await held(base, "2001:db8:1:3::1")).toBe(false);
  });

  it("during a burst, holds only an address that failed in the last minute, not one that failed long ago", async () => {
    let now = Date.now();
    const base = await behindSignIn({ ...options, now: () => now });
    expect((await post(base, { password: "wrong" }, "203.0.113.1")).status).toBe(401);
    now += 2 * 60_000;
    // The burst: someone else's failure uses up this minute's allowance.
    expect((await post(base, { password: "wrong" }, "203.0.113.2")).status).toBe(401);
    expect(await held(base, "203.0.113.2")).toBe(true);
    expect((await post(base, { password: PASSWORD }, "203.0.113.1")).status).toBe(303);
  });

  it("unwraps an IPv4-mapped address, and keeps IPv4 addresses apart", async () => {
    const base = await behindSignIn(options);
    expect((await post(base, { password: "wrong" }, "::ffff:203.0.113.9")).status).toBe(401);
    expect(await held(base, "203.0.113.9")).toBe(true);
    expect(await held(base, "203.0.113.10")).toBe(false);
  });
});

// Off loopback the password and the session cookie cross a network: only over HTTPS, unless the operator allows plain HTTP.
describe("plain HTTP off loopback", () => {
  const names = { secureCookie: "APP_SECURE_COOKIE", allowHttp: "APP_ALLOW_HTTP" };
  const neither = { secureCookie: false, allowHttp: false, names };

  it("is refused, naming HTTPS in front and the opt-in by the app's own variable names", () => {
    expect(plainHttpRefusal("0.0.0.0", neither)).toBe(
      "Refusing to serve on 0.0.0.0 over plain HTTP: the password and session cookie would cross the network unencrypted.\n" +
        "Put HTTPS in front and set APP_SECURE_COOKIE=1, or set APP_ALLOW_HTTP=1 on a network you trust.",
    );
    expect(plainHttpRefusal("192.168.1.5", neither)).toContain("Refusing to serve on 192.168.1.5");
  });

  it("is served with HTTPS in front, or once allowed", () => {
    expect(plainHttpRefusal("0.0.0.0", { ...neither, secureCookie: true })).toBeUndefined();
    expect(plainHttpRefusal("0.0.0.0", { ...neither, allowHttp: true })).toBeUndefined();
  });

  it("is no question on loopback", () => {
    for (const host of ["127.0.0.1", "localhost", "::1", "127.0.0.2"]) expect(plainHttpRefusal(host, neither), host).toBeUndefined();
  });
});
