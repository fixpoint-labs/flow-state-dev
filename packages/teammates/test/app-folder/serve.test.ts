/**
 * An app folder, served: what `teammates start` runs. A folder made by `init`, with no working
 * folder set, opens on its own workspace and answers its page and its API on one port, as the
 * folder's user.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { initAppFolder } from "../../server/init.ts";
import { OWN_WORKSPACE } from "../../server/open.ts";
import { serveApp, type ServedApp } from "../../server/serve.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function serveFolder(settings: Record<string, unknown> = {}): Promise<ServedApp> {
  const root = mkdtempSync(join(tmpdir(), "teammates-serve-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const appDir = join(root, "acme-team");
  initAppFolder(appDir);
  if (Object.keys(settings).length > 0) writeFileSync(join(appDir, "teammates.json"), JSON.stringify({ name: "Acme", ...settings }));
  const pages = join(root, "pages");
  mkdirSync(pages);
  writeFileSync(join(pages, "index.html"), "<!doctype html><html><head></head><body>teammates</body></html>");
  const served = await serveApp(appDir, {
    port: 0,
    pages,
    handleSignals: false,
    env: { PATH: process.env.PATH },
    modelResolver: scriptedModels({}) as never,
    scriptedHarnessStepMs: 50,
  });
  cleanups.push(async () => {
    await served.close();
    await served.app.state.dispose().catch(() => {});
  });
  return served;
}

describe("an app folder, served", () => {
  it("works in its own workspace when no working folder is set: a git checkout with a first commit", async () => {
    const served = await serveFolder();
    expect(served.app.workdir).toBe(join(served.app.settings.dataDir, OWN_WORKSPACE));
    const log = execFileSync("git", ["-C", served.app.workdir, "log", "--format=%s"], { encoding: "utf8" });
    expect(log.trim().split("\n")).toHaveLength(1);
  });

  it("serves the page with the team's name and the folder's user, and the API on the same port", async () => {
    const served = await serveFolder({ user: "sam" });
    const page = await (await fetch(served.url)).text();
    expect(page).toContain('name="teammates-name" content="Acme"');
    expect(page).toContain("sam");
    const flows = await fetch(new URL("api/flows", served.url), { headers: { accept: "application/json" } });
    expect(flows.status).toBeLessThan(500);
  });

  it("names the port and what to do when another server holds it", async () => {
    const first = await serveFolder();
    const root = mkdtempSync(join(tmpdir(), "teammates-serve-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const second = join(root, "other");
    initAppFolder(second);
    await expect(
      serveApp(second, { port: first.port, handleSignals: false, env: { PATH: process.env.PATH }, modelResolver: scriptedModels({}) as never }),
    ).rejects.toThrow(new RegExp(`Port ${first.port} is in use.*--port ${first.port + 1}`));
  });
});
