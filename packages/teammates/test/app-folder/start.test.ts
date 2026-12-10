/**
 * An app folder, started: what `teammates start` runs in its server process. A folder made by
 * `init`, with no working folder set, opens on its own workspace and answers its page and its API on
 * one port, as the folder's user, with no DevTool beside it.
 *
 * `teammates start`, as a person runs it: the command supervises the server, which reads
 * `.env.local` itself, so a key from the file is the file's (the Settings screen can change it) and
 * not one the environment set. A settings change through the admin flow, then Restart, ends the
 * server with the restart code and the supervisor starts it again on the new settings; a restart
 * that fails after a change is undone once, and the server comes back with the failure kept for the
 * Settings screen.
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
import { OWN_WORKSPACE } from "../../server/open.ts";
import { DATA_DIR } from "../../server/settings.ts";
import { readStoredSettings } from "../../server/settings-store.ts";
import { startServer } from "../../server/start.ts";

const BIN = fileURLToPath(new URL("../../cli/bin.ts", import.meta.url));
const FAIL_RECORD = fileURLToPath(new URL("./fail-record.mjs", import.meta.url));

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
function startCommand(appDir: string, more: NodeJS.ProcessEnv = {}): { child: ChildProcess; output: () => string; until: (pattern: RegExp, count?: number) => Promise<RegExpMatchArray> } {
  let log = "";
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: "1", ...more };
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

/** The admin flow at `url`, as the Settings screen calls it. */
async function adminAt(url: string, user: string) {
  const client = createClient({ userId: user, baseUrl: url.replace(/\/$/, "") });
  const flow = client.flow(ADMIN_FLOW);
  const { id: sessionId } = await flow.createSession();
  const send = async (action: string, input: unknown) => (await (await flow.send(action as never, input as never, { sessionId })).result()) as { status: string; error?: { message: string } };
  return { client, send };
}

describe("teammates start", () => {
  it("applies a settings change on Restart: the server exits with the restart code and comes back on the new settings", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-start-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const appDir = join(root, "app");
    await initAppFolder(appDir);
    writeFileSync(join(appDir, ".env.local"), "OPENAI_API_KEY=sk-from-file\n");
    const run = startCommand(appDir);
    const url = (await run.until(/running at (http:\S+)/))[1]!;
    const user = (await readStoredSettings(appDir)).user ?? "you";

    const first = await adminAt(url, user);
    const settings = (await first.client.view(adminSettingsView)).value!;
    expect(settings.keys.find((k) => k.name === "OPENAI_API_KEY")?.from).toBe("file");
    expect(settings.canRestart).toBe(true);

    expect((await first.send("saveSettings", { set: { name: "Acme" } })).status).toBe("completed");
    expect((await readStoredSettings(appDir)).name).toBe("Acme");
    expect((await first.send("restart", {})).status).toBe("completed");

    // Only exit code 75 makes the supervisor start the server again; any other ends the command.
    await run.until(/Restarting to apply your change/);
    const again = (await run.until(/Restarted at (http:\S+)/))[1]!;
    const after = (await (await adminAt(again, user)).client.view(adminSettingsView)).value!;
    expect(after.resolved?.name).toBe("Acme");
    expect(after.changed).toBe(false);
    expect(after.lastFailure).toBeNull();
  }, 180_000);

  // A start that listened is a good start, whether or not it could record itself as one: the change stays.
  it("keeps a change whose restart listened but couldn't record the start as good, and says so", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-start-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const appDir = join(root, "app");
    await initAppFolder(appDir);
    const marker = join(root, "fail-record");
    const run = startCommand(appDir, { NODE_OPTIONS: `--import ${FAIL_RECORD}`, TEAMMATES_TEST_FAIL_RECORD: marker });
    const url = (await run.until(/running at (http:\S+)/))[1]!;
    const user = (await readStoredSettings(appDir)).user ?? "you";

    const admin = await adminAt(url, user);
    expect((await admin.send("saveSettings", { set: { name: "Acme" } })).status).toBe("completed");
    writeFileSync(marker, "");
    await admin.send("restart", {});

    const again = (await run.until(/Restarted at (http:\S+)/))[1]!;
    expect(run.output()).toMatch(/couldn't record this start as the last good one: ENOSPC/);
    expect(run.output()).not.toMatch(/The change stopped Teammates from starting/);
    expect((await readStoredSettings(appDir)).name).toBe("Acme");
    const after = (await (await adminAt(again, user)).client.view(adminSettingsView)).value!;
    expect(after.resolved?.name).toBe("Acme");
    expect(after.lastFailure).toBeNull();
  }, 180_000);

  it("undoes a restart that fails after a change, and comes back with the failure kept", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-start-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const appDir = join(root, "app");
    await initAppFolder(appDir);
    const run = startCommand(appDir);
    const url = (await run.until(/running at (http:\S+)/))[1]!;
    const user = (await readStoredSettings(appDir)).user ?? "you";

    // A working folder that is a checkout when saved, and gone by the time the server starts again.
    const checkout = join(root, "code");
    execFileSync("git", ["init", "-q", checkout]);
    const admin = await adminAt(url, user);
    expect((await admin.send("saveSettings", { set: { workdir: checkout } })).status).toBe("completed");
    rmSync(checkout, { recursive: true, force: true });
    await admin.send("restart", {});

    await run.until(/The change stopped Teammates from starting/);
    const again = (await run.until(/Restarted at (http:\S+)/))[1]!;
    expect((await readStoredSettings(appDir)).workdir).toBeUndefined();

    const after = (await (await adminAt(again, user)).client.view(adminSettingsView)).value!;
    expect(after.lastFailure?.message).toContain(checkout);
  }, 180_000);
});
