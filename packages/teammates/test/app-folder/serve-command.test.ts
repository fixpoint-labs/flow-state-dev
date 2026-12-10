/**
 * `teammates serve`, as a server install runs it: it refuses to start without a password, and with
 * one the page and the API are reached only through the sign-in, the page knowing it sits behind one.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initAppFolder } from "../../server/init.ts";

const BIN = fileURLToPath(new URL("../../cli/bin.ts", import.meta.url));
const ENV: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: "1" };
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function appFolder(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "teammates-serve-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const appDir = join(root, "app");
  await initAppFolder(appDir);
  return appDir;
}

vi.setConfig({ testTimeout: 120_000 });

/** `teammates serve appDir --port 0 ...args`, once it says it is serving, and the address it names. */
async function served(appDir: string, args: readonly string[], env: NodeJS.ProcessEnv = ENV) {
  let log = "";
  const child = spawn(process.execPath, ["--import", "tsx", BIN, "serve", appDir, "--port", "0", ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (chunk: Buffer) => (log += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (log += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  cleanups.push(async () => {
    if (child.exitCode === null) child.kill("SIGTERM");
    await exited;
  });
  const deadline = Date.now() + 90_000;
  while (!/serving at (http:\S+), behind a sign-in/.test(log)) {
    if (child.exitCode !== null || Date.now() > deadline) throw new Error(`teammates serve didn't come up:\n${log}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { child, exited, url: /serving at (http:\S+),/.exec(log)![1]! };
}

describe("teammates serve", () => {
  it("refuses to start without a password, or with a short one", async () => {
    const appDir = await appFolder();
    const none = spawnSync(process.execPath, ["--import", "tsx", BIN, "serve", appDir, "--port", "0"], { env: ENV, encoding: "utf8" });
    expect(none.status).toBe(2);
    expect(none.stderr).toContain("TEAMMATES_PASSWORD isn't set");
    writeFileSync(join(appDir, ".env.local"), "TEAMMATES_PASSWORD=short\n");
    const short = spawnSync(process.execPath, ["--import", "tsx", BIN, "serve", appDir, "--port", "0"], { env: ENV, encoding: "utf8" });
    expect(short.status).toBe(2);
    expect(short.stderr).toContain("a server needs at least 10");
  });

  // Off loopback the password and the session cookie cross a network: only over HTTPS, unless the operator says otherwise.
  it("refuses plain HTTP off loopback, naming HTTPS in front and the opt-in", async () => {
    const appDir = await appFolder();
    writeFileSync(join(appDir, ".env.local"), "TEAMMATES_PASSWORD=a long enough password\n");
    const refused = spawnSync(process.execPath, ["--import", "tsx", BIN, "serve", appDir, "--port", "0"], { env: ENV, encoding: "utf8", timeout: 30_000 });
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("Refusing to serve on 0.0.0.0 over plain HTTP");
    expect(refused.stderr).toContain("TEAMMATES_SECURE_COOKIE=1");
    expect(refused.stderr).toContain("TEAMMATES_ALLOW_HTTP=1");
  });

  it("serves plain HTTP off loopback once the operator allows it, or says HTTPS is in front", async () => {
    const appDir = await appFolder();
    writeFileSync(join(appDir, ".env.local"), "TEAMMATES_PASSWORD=a long enough password\n");
    const allowed = await served(appDir, [], { ...ENV, TEAMMATES_ALLOW_HTTP: "1" });
    expect((await fetch(new URL("api/flows", allowed.url))).status).toBe(401);
    allowed.child.kill("SIGTERM");
    expect(await allowed.exited).toBe(0);

    const behindHttps = await served(appDir, [], { ...ENV, TEAMMATES_SECURE_COOKIE: "1" });
    expect((await fetch(new URL("api/flows", behindHttps.url))).status).toBe(401);
  });

  // Whatever can write the app folder (a coding agent, the Settings screen) must not be able to opt the server into cleartext.
  it.each(["TEAMMATES_ALLOW_HTTP", "TEAMMATES_SECURE_COOKIE"])("doesn't take %s from .env.local: only from where it was started", async (variable) => {
    const appDir = await appFolder();
    writeFileSync(join(appDir, ".env.local"), `TEAMMATES_PASSWORD=a long enough password\n${variable}=1\n`);
    const refused = spawnSync(process.execPath, ["--import", "tsx", BIN, "serve", appDir, "--port", "0"], { env: ENV, encoding: "utf8", timeout: 30_000 });
    expect(refused.status).toBe(2);
    expect(refused.stdout).not.toContain("serving at");
    expect(refused.stderr).toContain("Refusing to serve on 0.0.0.0 over plain HTTP");
  });

  // Trusting X-Forwarded-For moves who failed onto a header a client writes: the operator's call too, never the app folder's.
  it("doesn't take TEAMMATES_TRUST_PROXY from .env.local: failures still count against the socket's address", async () => {
    const appDir = await appFolder();
    writeFileSync(join(appDir, ".env.local"), "TEAMMATES_PASSWORD=a long enough password\nTEAMMATES_TRUST_PROXY=1\n");
    const { url } = await served(appDir, ["--host", "127.0.0.1"]);
    const attempt = (password: string, from: string) =>
      fetch(new URL("sign-in", url), { method: "POST", body: new URLSearchParams({ password, next: "/" }), headers: { "x-forwarded-for": from }, redirect: "manual" });
    for (let i = 0; i < 5; i++) expect((await attempt(`guess ${i}`, "203.0.113.1")).status).toBe(401);
    // Naming another address in the header earns no fresh attempts.
    expect((await attempt("a long enough password", "203.0.113.2")).status).toBe(429);
  });

  it("serves the app only through the sign-in, with the password from .env.local", async () => {
    const appDir = await appFolder();
    writeFileSync(join(appDir, ".env.local"), "TEAMMATES_PASSWORD=a long enough password\n");
    const { child, exited, url } = await served(appDir, ["--host", "127.0.0.1"]);

    const page = await fetch(url, { headers: { accept: "text/html" }, redirect: "manual" });
    expect(page.status).toBe(302);
    expect((await fetch(new URL("api/flows", url))).status).toBe(401);

    const signedIn = await fetch(new URL("sign-in", url), { method: "POST", body: new URLSearchParams({ password: "a long enough password", next: "/" }), redirect: "manual" });
    expect(signedIn.status).toBe(303);
    const cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
    const app = await fetch(url, { headers: { accept: "text/html", cookie } });
    expect(app.status).toBe(200);
    expect(await app.text()).toContain('name="teammates-sign-in"');
    expect((await fetch(new URL("api/flows", url), { headers: { cookie } })).status).toBe(200);

    child.kill("SIGTERM");
    expect(await exited).toBe(0);
  });
});
