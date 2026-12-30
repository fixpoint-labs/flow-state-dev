/**
 * `flow-state serve`, as a server install runs it: it refuses to start without a password hash from
 * where it was started, and with one the page and the API are reached only through the kit's
 * sign-in, the page knowing it sits behind one. Neither the password nor its hash is in the serving
 * process's environment, and the opt-ins are read from where it was started, never a key file: the
 * folder's `.env` or the person's own.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { request as httpRequest } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sessionCookie } from "@flow-state-dev/app/host";
import { signInMeta } from "@flow-state-dev/app/react";
import { hashPassword, isPasswordHash } from "@flow-state-dev/node/sign-in";
import { afterEach, describe, expect, it, vi } from "vitest";

const BIN = fileURLToPath(new URL("../../bin/flow-state.mjs", import.meta.url));
/** A home of the tests' own: the person's key file and trust record are under it. */
const HOME = mkdtempSync(join(tmpdir(), "workstation-serve-home-"));
const ENV: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: HOME, NO_COLOR: "1" };
const PASSWORD = "a long enough password";
const HASH = hashPassword(PASSWORD);
/** Where an operator starts it: the hash in the environment, nothing in the folder. */
const STARTED: NodeJS.ProcessEnv = { ...ENV, WORKSTATION_PASSWORD_HASH: HASH };
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  rmSync(join(HOME, ".flow-state", ".env"), { force: true });
});

/** A repository `flow-state init --trust` made a Workstation folder. */
async function appFolder(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "workstation-serve-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  const made = run(["init", root, "--trust"], ENV);
  expect(made.status, made.stdout + made.stderr).toBe(0);
  return root;
}

/** Put `line` in `~/.flow-state/.env`, the personal layer: never read for keys, so nothing there reaches `serve` either. */
function inKeyFile(line: string): void {
  mkdirSync(join(HOME, ".flow-state"), { recursive: true });
  writeFileSync(join(HOME, ".flow-state", ".env"), `${line}\n`);
}

vi.setConfig({ testTimeout: 120_000 });

/** `flow-state <args>`, run to its end. */
const run = (args: readonly string[], env: NodeJS.ProcessEnv, input?: string) =>
  spawnSync(process.execPath, [BIN, ...args], { env, encoding: "utf8", timeout: 30_000, ...(input === undefined ? {} : { input }) });

/** The address a started `workstation` names on its `App:` line. */
const ADDRESS = /App:\s+(http:\S+)/;
/** The line a `start` behind the sign-in prints once it listens. */
const SIGNED_IN = "Sign-in: on. Sessions end when this command stops.";

/** `flow-state serve appDir --port 0 ...args`, once it says it is serving behind the sign-in, and the address it names. */
async function served(appDir: string, args: readonly string[], env: NodeJS.ProcessEnv = STARTED) {
  let log = "";
  const child = spawn(process.execPath, [BIN, "serve", appDir, "--port", "0", ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (chunk: Buffer) => (log += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (log += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  cleanups.push(async () => {
    if (child.exitCode === null) child.kill("SIGTERM");
    await exited;
  });
  const deadline = Date.now() + 90_000;
  while (!(ADDRESS.test(log) && log.includes(SIGNED_IN))) {
    if (child.exitCode !== null || Date.now() > deadline) throw new Error(`flow-state serve didn't come up:\n${log}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { child, exited, log, url: `${ADDRESS.exec(log)![1]!}/` };
}

/** The environment of each process `pid` started (Linux's /proc). */
function childEnvironments(pid: number): string[] {
  return readdirSync("/proc")
    .filter((entry) => /^\d+$/.test(entry))
    .filter((entry) => {
      try {
        // The parent pid is the 4th field, after the command name in parentheses.
        return Number(readFileSync(`/proc/${entry}/stat`, "utf8").replace(/^.*\) /s, "").split(" ")[1]) === pid;
      } catch {
        return false;
      }
    })
    .map((entry) => readFileSync(`/proc/${entry}/environ`, "utf8"));
}

describe("flow-state hash-password", () => {
  it("prints a hash of the password it reads, never the password", () => {
    const made = run(["hash-password"], ENV, `${PASSWORD}\n`);
    expect(made.status).toBe(0);
    const hash = made.stdout.trim();
    expect(isPasswordHash(hash)).toBe(true);
    expect(made.stdout + made.stderr).not.toContain(PASSWORD);
  });

  // The server only ever sees the hash, so the hash maker is the one place a short password can be refused.
  it("refuses a password shorter than 10 characters", () => {
    const short = run(["hash-password"], ENV, "too short\n");
    expect(short.status).toBe(2);
    expect(short.stderr).toContain("at least 10 characters");
    expect(short.stdout).toBe("");
  });
});

describe("flow-state serve", () => {
  it("refuses to start without a password hash from where it was started", async () => {
    const appDir = await appFolder();
    const none = run(["serve", appDir, "--port", "0"], ENV);
    expect(none.status).toBe(2);
    expect(none.stdout).toContain("WORKSTATION_PASSWORD_HASH isn't set");
    expect(none.stdout).toContain("flow-state hash-password");
    // Anything that writes the folder could put its own hash there: it is never read from a key file.
    writeFileSync(join(appDir, ".flow-state", ".env"), `WORKSTATION_PASSWORD_HASH=${HASH}\n`);
    expect(run(["serve", appDir, "--port", "0"], ENV).stdout).toContain("WORKSTATION_PASSWORD_HASH isn't set");
    inKeyFile(`WORKSTATION_PASSWORD_HASH=${HASH}`);
    expect(run(["serve", appDir, "--port", "0"], ENV).stdout).toContain("WORKSTATION_PASSWORD_HASH isn't set");
    const garbled = run(["serve", appDir, "--port", "0"], { ...ENV, WORKSTATION_PASSWORD_HASH: PASSWORD });
    expect(garbled.status).toBe(2);
    expect(garbled.stdout).toContain("isn't a hash from `flow-state hash-password`");
  });

  // The sign-in page shows the team's own name, as the Settings screen does: the folder's setting, or WORKSTATION_NAME over it.
  it("names the team on the sign-in page from the folder's settings, and WORKSTATION_NAME over them", async () => {
    const appDir = await appFolder();
    writeFileSync(join(appDir, ".flow-state", "settings.json"), `${JSON.stringify({ workstation: { name: "Night shift" } })}\n`);
    const fromFolder = await served(appDir, ["--host", "127.0.0.1"]);
    expect(await (await fetch(new URL("sign-in", fromFolder.url))).text()).toContain("Night shift");
    fromFolder.child.kill("SIGTERM");
    await fromFolder.exited;
    const pinned = await served(appDir, ["--host", "127.0.0.1"], { ...STARTED, WORKSTATION_NAME: "Day shift" });
    expect(await (await fetch(new URL("sign-in", pinned.url))).text()).toContain("Day shift");
  });

  // The sign-in line is a promise the server is up: a folder start refuses never gets it.
  it("doesn't say it is serving when the folder behind it doesn't start", async () => {
    const root = mkdtempSync(join(tmpdir(), "workstation-serve-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(join(root, "teammates.json"), "{}");
    const refused = spawnSync(process.execPath, [BIN, "serve", root, "--port", "0", "--host", "127.0.0.1"], { env: STARTED, encoding: "utf8", timeout: 60_000 });
    expect(refused.status).not.toBe(0);
    expect(refused.stdout + refused.stderr).toContain(join(root, "teammates.json"));
    expect(refused.stdout + refused.stderr).not.toContain(SIGNED_IN);
  });

  // With no folder named, serve opens the folder start would (here, ~/Workstation), and names its session cookie after that one.
  it("with no folder named from an unrelated folder, serves ~/Workstation and keys its cookie to it", async () => {
    const workstationHome = join(HOME, "Workstation");
    execFileSync("git", ["init", "-q", workstationHome]);
    expect(run(["init", workstationHome, "--trust"], ENV).status).toBe(0);
    cleanups.push(() => rmSync(workstationHome, { recursive: true, force: true }));
    const elsewhere = mkdtempSync(join(tmpdir(), "workstation-elsewhere-"));
    cleanups.push(() => rmSync(elsewhere, { recursive: true, force: true }));
    let log = "";
    const child = spawn(process.execPath, [BIN, "serve", "--port", "0", "--host", "127.0.0.1"], { cwd: elsewhere, env: STARTED, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk: Buffer) => (log += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (log += chunk.toString()));
    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    cleanups.push(async () => {
      if (child.exitCode === null) child.kill("SIGTERM");
      await exited;
    });
    for (const until = Date.now() + 90_000; !(ADDRESS.test(log) && log.includes(SIGNED_IN)); ) {
      if (child.exitCode !== null || Date.now() > until) throw new Error(`flow-state serve didn't come up:\n${log}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(log).toContain(`Folder: ${workstationHome}`);
    expect(existsSync(join(elsewhere, ".flow-state"))).toBe(false);
    const url = `${ADDRESS.exec(log)![1]!}/`;
    const signedIn = await fetch(new URL("sign-in", url), { method: "POST", body: new URLSearchParams({ password: PASSWORD, next: "/" }), redirect: "manual" });
    const cookieName = signedIn.headers.get("set-cookie")!.split("=")[0];
    child.kill("SIGTERM");
    await exited;
    // Pinned: a browser keeps today's session across the change only if the name is today's.
    expect(cookieName).toBe(sessionCookie("workstation", workstationHome));
    // Another folder on the same host gets its own cookie, so a browser keeps the two sessions apart.
    const other = await served(await appFolder(), ["--host", "127.0.0.1"]);
    const otherIn = await fetch(new URL("sign-in", other.url), { method: "POST", body: new URLSearchParams({ password: PASSWORD, next: "/" }), redirect: "manual" });
    expect(otherIn.headers.get("set-cookie")!.split("=")[0]).not.toBe(cookieName);
  });

  // scrypt would throw on N=16383 at the first sign-in: refuse it at start-up instead.
  it("refuses a hash with scrypt parameters it doesn't make", async () => {
    const appDir = await appFolder();
    const oddN = HASH.replace(/^scrypt:16384:/, "scrypt:16383:");
    const refused = run(["serve", appDir, "--port", "0", "--host", "127.0.0.1"], { ...ENV, WORKSTATION_PASSWORD_HASH: oddN });
    expect(refused.status).toBe(2);
    expect(refused.stdout + refused.stderr).not.toContain(SIGNED_IN);
    expect(refused.stdout).toContain("isn't a hash from `flow-state hash-password`");
  });

  // Off loopback the password and the session cookie cross a network: only over HTTPS, unless the operator says otherwise.
  it("refuses plain HTTP off loopback, naming HTTPS in front and the opt-in", async () => {
    const appDir = await appFolder();
    const refused = run(["serve", appDir, "--port", "0"], STARTED);
    expect(refused.status).toBe(2);
    expect(refused.stdout).toContain("Refusing to serve on 0.0.0.0 over plain HTTP");
    expect(refused.stdout).toContain("WORKSTATION_SECURE_COOKIE=1");
    expect(refused.stdout).toContain("WORKSTATION_ALLOW_HTTP=1");
  });

  it("serves plain HTTP off loopback once the operator allows it, or says HTTPS is in front", async () => {
    const appDir = await appFolder();
    const allowed = await served(appDir, [], { ...STARTED, WORKSTATION_ALLOW_HTTP: "1" });
    expect((await fetch(new URL("api/flows", allowed.url))).status).toBe(401);
    allowed.child.kill("SIGTERM");
    expect(await allowed.exited).toBe(0);

    const behindHttps = await served(appDir, [], { ...STARTED, WORKSTATION_SECURE_COOKIE: "1" });
    expect((await fetch(new URL("api/flows", behindHttps.url))).status).toBe(401);
  });

  // Whatever can write the folder or a key file (a coding agent, the Settings screen) must not be able to opt the server into cleartext.
  it.each(["WORKSTATION_ALLOW_HTTP", "WORKSTATION_SECURE_COOKIE"])("doesn't take %s from a key file: only from where it was started", async (variable) => {
    const appDir = await appFolder();
    writeFileSync(join(appDir, ".flow-state", ".env"), `${variable}=1\n`);
    inKeyFile(`${variable}=1`);
    const refused = run(["serve", appDir, "--port", "0"], STARTED);
    expect(refused.status).toBe(2);
    expect(refused.stdout + refused.stderr).not.toContain(SIGNED_IN);
    expect(refused.stdout).toContain("Refusing to serve on 0.0.0.0 over plain HTTP");
  });

  // Trusting X-Forwarded-For moves who failed onto a header a client writes: the operator's call too, never a key file's.
  it("doesn't take WORKSTATION_TRUST_PROXY from a key file: failures still count against the socket's address", async () => {
    const appDir = await appFolder();
    writeFileSync(join(appDir, ".flow-state", ".env"), "WORKSTATION_TRUST_PROXY=1\n");
    inKeyFile("WORKSTATION_TRUST_PROXY=1");
    const { url } = await served(appDir, ["--host", "127.0.0.1"]);
    const attempt = (password: string, from: string) =>
      fetch(new URL("sign-in", url), { method: "POST", body: new URLSearchParams({ password, next: "/" }), headers: { "x-forwarded-for": from }, redirect: "manual" });
    for (let i = 0; i < 5; i++) expect((await attempt(`guess ${i}`, "203.0.113.1")).status).toBe(401);
    // Naming another address in the header earns no fresh attempts.
    expect((await attempt(PASSWORD, "203.0.113.2")).status).toBe(429);
  });

  // An install behind an HTTPS proxy on the same machine binds loopback, and the proxy keeps the public Host.
  // Only the operator's WORKSTATION_TRUST_PROXY=1 lifts the loopback Host check, which guards an unproxied install from DNS rebinding.
  it("behind a same-machine proxy that keeps the public Host, answers only with WORKSTATION_TRUST_PROXY=1", async () => {
    const appDir = await appFolder();
    const proxied = (url: string, path: string) =>
      new Promise<number>((resolve, reject) => {
        const { port } = new URL(url);
        const req = httpRequest({ host: "127.0.0.1", port, path, headers: { host: "workstation.example.com" } }, (res) => {
          res.resume();
          resolve(res.statusCode!);
        });
        req.on("error", reject);
        req.end();
      });
    const trusted = await served(appDir, ["--host", "127.0.0.1"], { ...STARTED, WORKSTATION_SECURE_COOKIE: "1", WORKSTATION_TRUST_PROXY: "1" });
    expect(await proxied(trusted.url, "/sign-in")).toBe(200);
    expect(await proxied(trusted.url, "/api/flows")).toBe(401);
    expect(trusted.log).not.toContain("WORKSTATION_TRUST_PROXY=1");
    trusted.child.kill("SIGTERM");
    await trusted.exited;
    const untrusted = await served(appDir, ["--host", "127.0.0.1"], { ...STARTED, WORKSTATION_SECURE_COOKIE: "1" });
    expect(await proxied(untrusted.url, "/sign-in")).toBe(403);
    // The 403 says nothing, so start-up names the flag once.
    expect(untrusted.log.split("WORKSTATION_TRUST_PROXY=1").length - 1).toBe(1);
  });

  it("serves the app only through the sign-in, and says stopping it signs everyone out", async () => {
    const appDir = await appFolder();
    const { child, exited, url, log } = await served(appDir, ["--host", "127.0.0.1"]);
    expect(log).toContain("Sessions end when this command stops");

    const page = await fetch(url, { headers: { accept: "text/html" }, redirect: "manual" });
    expect(page.status).toBe(302);
    expect((await fetch(new URL("api/flows", url))).status).toBe(401);
    // The stored hash is not a password.
    expect((await fetch(new URL("sign-in", url), { method: "POST", body: new URLSearchParams({ password: HASH, next: "/" }), redirect: "manual" })).status).toBe(401);

    const signedIn = await fetch(new URL("sign-in", url), { method: "POST", body: new URLSearchParams({ password: PASSWORD, next: "/" }), redirect: "manual" });
    expect(signedIn.status).toBe(303);
    const cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
    // Nothing answers until the server is up, so once it has said so, the page is there.
    const app = await fetch(url, { headers: { accept: "text/html", cookie } });
    expect(app.status).toBe(200);
    expect(await app.text()).toContain(`name="${signInMeta("workstation")}"`);
    expect((await fetch(new URL("api/flows", url), { headers: { cookie } })).status).toBe(200);

    child.kill("SIGTERM");
    expect(await exited).toBe(0);
  });

  // The server is what a coding run is started from: it doesn't inherit the hash, and the folder holds no password.
  it.runIf(existsSync("/proc/self/environ"))("keeps the password and its hash out of the server's environment and the folder", async () => {
    const appDir = await appFolder();
    const { child } = await served(appDir, ["--host", "127.0.0.1"]);
    let inner: string[] = [];
    for (const until = Date.now() + 30_000; inner.length === 0 && Date.now() < until; ) {
      inner = childEnvironments(child.pid!);
      if (inner.length === 0) await new Promise((resolve) => setTimeout(resolve, 200));
    }
    expect(inner.length).toBeGreaterThan(0);
    for (const environ of inner) {
      expect(environ).not.toContain("WORKSTATION_PASSWORD");
      expect(environ).not.toContain(HASH);
    }
    const envFile = join(appDir, ".flow-state", ".env");
    if (existsSync(envFile)) expect(readFileSync(envFile, "utf8")).not.toContain("WORKSTATION_PASSWORD");
  });
});
