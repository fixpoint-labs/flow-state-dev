/**
 * An app folder, started: what `teammates start` runs in its server process. A folder made by
 * `init`, with no working folder set, opens on its own workspace and answers its page and its API on
 * one port, as the folder's user, with no DevTool beside it.
 *
 * `teammates start`, as a person runs it: the command supervises the server, which reads
 * `.env.local` itself, so a key from the file is the file's (the Settings screen can change it)
 * and not one the environment set. Restart from the page starts the server again; a restart that
 * fails after a change is undone once (the new kit turned off), and the server comes back with the
 * failure kept for the Settings screen. An app that starts it over an IPC channel (the Mac app) is
 * told when the page is up, and its going away stops the server.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@flow-state-dev/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DevServer } from "@flow-state-dev/fsdev";
import { adminSettingsView, ADMIN_FLOW } from "../../server/admin-ref.ts";
import { initAppFolder } from "../../server/init.ts";
import { createKit } from "../../server/kits/share.ts";
import { OWN_WORKSPACE } from "../../server/open.ts";
import { DATA_DIR, readSettings } from "../../server/settings.ts";
import { startServer } from "../../server/start.ts";
import type { StartMessage } from "../../server/supervise.ts";

const BIN = fileURLToPath(new URL("../../cli/bin.ts", import.meta.url));
const saved = { ...process.env };
const cleanups: Array<() => Promise<void> | void> = [];
beforeEach(() => {
  // The folder's settings, not this machine's variables or keys, are what the app starts on.
  for (const key of Object.keys(process.env)) if (/^TEAMMATES_|_API_KEY$|^FSDEV_/.test(key)) delete process.env[key];
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
});

/** A folder made by `init`, with `settings` written over it; its pages a stand-in build. */
async function appFolder(settings: Record<string, unknown> = {}): Promise<{ appDir: string; pages: string }> {
  const root = mkdtempSync(join(tmpdir(), "teammates-start-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const appDir = join(root, "acme-team");
  await initAppFolder(appDir, {}, {});
  if (Object.keys(settings).length > 0) writeFileSync(join(appDir, "teammates.json"), JSON.stringify({ name: "Acme", ...settings }));
  const pages = join(root, "pages");
  mkdirSync(pages);
  writeFileSync(join(pages, "index.html"), "<!doctype html><html><head></head><body>teammates</body></html>");
  return { appDir, pages };
}

/** A port nothing listens on now. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

async function start(appDir: string, options: Parameters<typeof startServer>[1]): Promise<DevServer> {
  const server = await startServer(appDir, { port: 0, ...options });
  cleanups.push(() => server.close());
  return server;
}

describe("an app folder, started", () => {
  it("works in its own workspace when no working folder is set: a git checkout with a first commit", async () => {
    const { appDir, pages } = await appFolder();
    await start(appDir, { pages });
    const log = execFileSync("git", ["-C", join(appDir, DATA_DIR, OWN_WORKSPACE), "log", "--format=%s"], { encoding: "utf8" });
    expect(log.trim().split("\n")).toHaveLength(1);
  });

  it("serves the page with the team's name and the folder's user, and the API on the same port", async () => {
    const { appDir, pages } = await appFolder({ user: "sam" });
    const server = await start(appDir, { pages });
    const page = await (await fetch(server.url)).text();
    expect(page).toContain('name="teammates-name" content="Acme"');
    expect(page).toContain("sam");
    const flows = await fetch(new URL("api/flows", server.url), { headers: { accept: "application/json" } });
    expect(flows.status).toBe(200);
  });

  // The DevTool's debug surface reads the whole server's state; a product's users get no DevTool,
  // and nothing on their machine reads that surface.
  it("serves no DevTool, and keeps the debug surface closed on loopback", async () => {
    const { appDir, pages } = await appFolder();
    const server = await start(appDir, { pages });
    expect(server.devtoolUrl).toBeUndefined();
    expect(await (await fetch(server.url)).text()).not.toContain("fsdev-devtool-url");
    const debug = await fetch(new URL("api/flows/sessions/s1/debug/resources", server.url));
    expect(await debug.json()).toMatchObject({ error: "debug_endpoints_disabled" });
  });

  // `teammates start` forks the server without `.env.local` in its environment, so a key there is
  // one Settings can change; the server's own settings still read the file.
  it("listens on a port set only in .env.local", async () => {
    const { appDir, pages } = await appFolder();
    const port = await freePort();
    writeFileSync(join(appDir, ".env.local"), `TEAMMATES_PORT=${port}\n`);
    const server = await startServer(appDir, { pages });
    cleanups.push(() => server.close());
    expect(Number(new URL(server.url).port)).toBe(port);
  });

  it("names the port and what to do when another server holds it", async () => {
    const first = await appFolder();
    const server = await start(first.appDir, { pages: first.pages });
    const port = Number(new URL(server.url).port);
    const second = await appFolder();
    await expect(startServer(second.appDir, { port, pages: second.pages })).rejects.toThrow(new RegExp(`Port ${port} is in use.*--port ${port + 1}`));
  });
});

/** `teammates start` on `appDir`, and its output so far. */
function startCommand(appDir: string): { child: ChildProcess; output: () => string; until: (pattern: RegExp, count?: number) => Promise<RegExpMatchArray> } {
  let log = "";
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: "1" };
  const child = spawn(process.execPath, ["--import", "tsx", BIN, "start", appDir, "--port", "0", "--no-open"], { env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.on("data", (chunk: Buffer) => (log += chunk.toString()));
  child.stderr!.on("data", (chunk: Buffer) => (log += chunk.toString()));
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
      }),
  );
  const until = async (pattern: RegExp, count = 1) => {
    const deadline = Date.now() + 90_000;
    for (;;) {
      const all = [...log.matchAll(new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`))];
      if (all.length >= count) return all[count - 1]!;
      if (child.exitCode !== null) throw new Error(`teammates start exited ${child.exitCode} before ${pattern}:\n${log}`);
      if (Date.now() > deadline) throw new Error(`no ${pattern} in:\n${log}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  return { child, output: () => log, until };
}

describe("teammates start", () => {
  it("takes keys from .env.local as the file's, and undoes a restart that fails after a change", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-start-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const appDir = join(root, "app");
    await initAppFolder(appDir);
    writeFileSync(join(appDir, ".env.local"), "OPENAI_API_KEY=sk-from-file\n");
    const run = startCommand(appDir);
    const url = (await run.until(/running at (http:\S+)/))[1]!;

    const client = createClient({ userId: readSettings(appDir).user ?? "you", baseUrl: url.replace(/\/$/, "") });
    const settings = (await client.view(adminSettingsView)).value!;
    expect(settings.keys.find((k) => k.name === "OPENAI_API_KEY")?.from).toBe("file");
    expect(settings.canRestart).toBe(true);

    // A kit whose code throws, then Restart, as the Settings screen asks for it.
    await createKit(appDir, "broken");
    writeFileSync(join(appDir, "kits", "broken", "kit.ts"), 'throw new Error("broken on purpose");\n');
    const flow = client.flow(ADMIN_FLOW);
    const { id: sessionId } = await flow.createSession();
    await (await flow.send("restart" as never, {} as never, { sessionId })).result();

    await run.until(/The change stopped Teammates from starting/);
    const again = (await run.until(/Restarted at (http:\S+)/))[1]!;
    expect(run.output()).toContain("broken on purpose");
    expect(readSettings(appDir).disabledKits).toEqual(["broken"]);

    const back = createClient({ userId: readSettings(appDir).user ?? "you", baseUrl: again.replace(/\/$/, "") });
    const after = (await back.view(adminSettingsView)).value!;
    expect(after.lastFailure).toMatchObject({ disabledKits: ["broken"], message: expect.stringContaining("broken on purpose") });
  }, 180_000);

  it("tells an app that started it over IPC when the page is up, and stops when that app goes away", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-start-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const appDir = join(root, "app");
    await initAppFolder(appDir);
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: "1" };
    const child = spawn(process.execPath, ["--import", "tsx", BIN, "start", appDir, "--port", "0", "--no-open"], { env, stdio: ["ignore", "ignore", "ignore", "ipc"] });
    cleanups.push(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
    });
    const ready = await new Promise<StartMessage>((resolve, reject) => {
      child.on("message", (message: StartMessage) => message.type === "ready" && resolve(message));
      child.once("exit", (code) => reject(new Error(`teammates start exited ${code} before it was ready`)));
    });
    expect(ready).toMatchObject({ type: "ready", restart: false, url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/$/) });
    expect((await fetch(ready.type === "ready" ? ready.url : "")).status).toBe(200);

    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    child.disconnect();
    expect(await exited).toBe(0);
    await expect(fetch(ready.type === "ready" ? ready.url : "")).rejects.toThrow();
  }, 120_000);

  it("exits on SIGTERM with its app's IPC channel still open, as when the Mac app quits", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-start-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const appDir = join(root, "app");
    await initAppFolder(appDir);
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: "1" };
    const child = spawn(process.execPath, ["--import", "tsx", BIN, "start", appDir, "--port", "0", "--no-open"], { env, stdio: ["ignore", "ignore", "ignore", "ipc"] });
    cleanups.push(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
    });
    await new Promise<void>((resolve, reject) => {
      child.on("message", (message: StartMessage) => message.type === "ready" && resolve());
      child.once("exit", (code) => reject(new Error(`teammates start exited ${code} before it was ready`)));
    });
    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    const code = await Promise.race([exited, new Promise<string>((resolve) => setTimeout(() => resolve("still running 20s after SIGTERM"), 20_000))]);
    expect(code).toBe(0);
  }, 120_000);
});
