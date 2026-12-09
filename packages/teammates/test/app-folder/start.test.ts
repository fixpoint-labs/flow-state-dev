/**
 * An app folder, started: what `teammates start` runs in its server process. A folder made by
 * `init`, with no working folder set, opens on its own workspace and answers its page and its API on
 * one port, as the folder's user, with no DevTool beside it.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DevServer } from "@flow-state-dev/fsdev";
import { initAppFolder } from "../../server/init.ts";
import { OWN_WORKSPACE } from "../../server/open.ts";
import { DATA_DIR } from "../../server/settings.ts";
import { startServer } from "../../server/start.ts";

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
