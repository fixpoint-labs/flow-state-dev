/**
 * The server the app runs is the checkout's real `teammates start`, as the app runs it: it reports
 * the page's address over IPC, writes its output to the log, keeps its port across a restart from
 * the menu, stops when asked, and a failure, a Node that won't run included, says why.
 */
import { createServer } from "node:net";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { initAppFolder } from "../../../packages/teammates/server/init.ts";
import { freePort, TeammatesServer, type ServerState } from "../src/server-process.ts";

const TEAMMATES = fileURLToPath(new URL("../../../packages/teammates/bin/teammates.mjs", import.meta.url));
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function server(appDir: string, logFile: string, states: ServerState[] = []) {
  const s = new TeammatesServer({ node: process.execPath, teammates: TEAMMATES, appDir, logFile, env: { PATH: process.env.PATH, HOME: process.env.HOME }, onChange: (state) => states.push(state), stopGraceMs: 60_000 });
  cleanups.push(() => s.stop());
  return s;
}

function root() {
  const dir = mkdtempSync(join(tmpdir(), "teammates-mac-server-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe("the app's Teammates server", () => {
  it("starts, answers on its address, restarts on the same port and stops", async () => {
    const dir = root();
    const appDir = join(dir, "app");
    initAppFolder(appDir);
    const states: ServerState[] = [];
    const s = server(appDir, join(dir, "logs", "teammates.log"), states);
    const url = await s.start();
    expect(url).toBe(`http://127.0.0.1:${s.port}/`);
    expect((await fetch(url)).status).toBe(200);
    expect(states.map((state) => state.status)).toEqual(["starting", "ready"]);

    expect(await s.restart()).toBe(url);
    expect((await fetch(url)).status).toBe(200);

    await s.stop();
    expect(s.state.status).toBe("stopped");
    await expect(fetch(url)).rejects.toThrow();
    expect(readFileSync(join(dir, "logs", "teammates.log"), "utf8")).toMatch(/teammates start [\s\S]*Teammates is running at/);
  });

  it("says why it stopped, with the server's last lines, when it can't start", async () => {
    const dir = root();
    const appDir = join(dir, "app");
    initAppFolder(appDir);
    writeFileSync(join(appDir, "teammates.json"), '{ "model": 42 }\n');
    const s = server(appDir, join(dir, "teammates.log"));
    await expect(s.start()).rejects.toThrow(/exit code/);
    const state = s.state;
    expect(state.status).toBe("failed");
    expect(state.status === "failed" ? state.log : "").toMatch(/teammates\.json/);
  });

  it("fails, and still stops, when the Node it was given can't run", async () => {
    const dir = root();
    const appDir = join(dir, "app");
    initAppFolder(appDir);
    const s = new TeammatesServer({ node: join(dir, "no-such-node"), teammates: TEAMMATES, appDir, logFile: join(dir, "teammates.log"), env: {} });
    const started = s.start();
    const stopped = s.stop();
    await expect(started).rejects.toThrow(/ENOENT/);
    await stopped;
    expect(s.state.status).toBe("failed");
    await expect(s.stop()).resolves.toBeUndefined();
  }, 5_000);

  it("takes the port it used last when it is free, and another when it isn't", async () => {
    const taken = createServer();
    await new Promise<void>((resolve) => taken.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise((resolve) => taken.close(resolve)));
    const port = (taken.address() as { port: number }).port;
    const other = await freePort(port);
    expect(other).not.toBe(port);
    expect(await freePort(other)).toBe(other);
  });
});
