// FIX-3198: a sign-in composed on serve()'s own path, on the one port.
/**
 * `serve({ signIn })`: every request passes the sign-in first. A page load
 * goes to `/sign-in`, the API and a WebSocket upgrade get 401 without the
 * session cookie, and `GET /healthz` and the sign-in routes answer without
 * one. Signed in, the request reaches the router.
 */
import { connect } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { FlowApiRouter } from "@flow-state-dev/engine/host";
import { serve, type ServeHandle } from "../src/serve";
import { createSignIn, hashPassword } from "../src/sign-in";

const PASSWORD = "correct horse battery";
const HASH = hashPassword(PASSWORD);

/** A router that answers every GET 200 with the path it was asked for. */
const router: FlowApiRouter = {
  GET: async (_req, ctx) => Response.json({ path: ctx.params.path }),
  POST: async () => new Response(null, { status: 202 }),
  PATCH: async () => new Response(null, { status: 200 }),
  DELETE: async () => new Response(null, { status: 204 }),
};

const handles: ServeHandle[] = [];
afterEach(async () => {
  while (handles.length > 0) await handles.pop()!.close();
});

async function start(): Promise<string> {
  const signIn = createSignIn({ cookie: "app_session", name: "app", passwordHash: () => HASH });
  const handle = await serve(router, { host: "127.0.0.1", port: 0, signIn, handleSignals: false });
  handles.push(handle);
  return `http://127.0.0.1:${handle.port}`;
}

/** Sign in with the password, returning the cookie the server set. */
async function signIn(origin: string): Promise<string> {
  const res = await fetch(`${origin}/sign-in`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: PASSWORD, next: "/" }).toString(),
    redirect: "manual",
  });
  expect(res.status).toBe(303);
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

/** The status line a raw WebSocket upgrade on `path` is answered with. */
function upgradeStatus(port: number, path: string, cookie?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
          `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n${cookie === undefined ? "" : `Cookie: ${cookie}\r\n`}\r\n`,
      );
    });
    let text = "";
    socket.on("data", (chunk) => {
      text += String(chunk);
      if (text.includes("\r\n")) {
        socket.destroy();
        resolve(text.split("\r\n")[0]!);
      }
    });
    socket.on("error", reject);
    socket.on("end", () => resolve(text.split("\r\n")[0] ?? ""));
  });
}

describe("serve() with a sign-in", () => {
  it("sends a page load to the sign-in page and refuses the API without the cookie", async () => {
    const origin = await start();
    const page = await fetch(`${origin}/settings`, { headers: { accept: "text/html" }, redirect: "manual" });
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe("/sign-in?next=%2Fsettings");
    const api = await fetch(`${origin}/api/flows/notes/x`);
    expect(api.status).toBe(401);
  });

  it("answers /healthz and the sign-in page without the cookie", async () => {
    const origin = await start();
    expect((await fetch(`${origin}/healthz`)).status).toBe(200);
    const page = await fetch(`${origin}/sign-in`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('name="password"');
  });

  it("lets a signed-in request through to the router", async () => {
    const origin = await start();
    const cookie = await signIn(origin);
    const api = await fetch(`${origin}/api/flows/notes/x`, { headers: { cookie } });
    expect(api.status).toBe(200);
    expect(await api.json()).toEqual({ path: ["notes", "x"] });
  });

  it("refuses a WebSocket upgrade without the cookie, and lets one with it through", async () => {
    const origin = await start();
    const port = Number(new URL(origin).port);
    expect(await upgradeStatus(port, "/api/flows/users/u1/stream")).toContain("401");
    const cookie = await signIn(origin);
    // Past the sign-in: this router has no push, so the push path answers 404.
    expect(await upgradeStatus(port, "/api/flows/users/u1/stream", cookie)).toContain("404");
  });
});
