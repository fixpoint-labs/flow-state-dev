/**
 * The `devtool` setting: the DevTool's tab, and the engine's debug reads behind it. The reads show a
 * caller everything the server holds, so they open only when the user turned the DevTool on and
 * nobody but this machine reaches the server.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openAppFolder } from "@flow-state-dev/app/host";
import { createClient, viewRef } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { workstation } from "../../kit.mts";
import { workstationApp } from "../../server/app.ts";
import { resolveSettings } from "../../server/kit.ts";

const cleanups: (() => Promise<void> | void)[] = [];

beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV_|WORKSTATION_)|_API_KEY$/.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  // GitHub is asked about the machine's token at start.
  vi.stubGlobal("fetch", async () => Response.json({}, { status: 401 }));
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Workstation on a new folder: its pages beside *Work*, which is always there, and what a debug read answers a page's own GET, which carries no Origin. */
async function started(settings: Record<string, unknown>, local: boolean) {
  const root = mkdtempSync(join(tmpdir(), "workstation-devtool-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".flow-state"));
  writeFileSync(join(root, ".flow-state", "settings.json"), JSON.stringify({ workstation: { coding: false, ...settings } }));
  const state = await workstationApp(await openAppFolder({ app: "workstation", kit: workstation, workingRoot: root, principals: "single", write: () => {}, local }));
  cleanups.push(() => state.dispose().catch(() => {}));
  const fetcher = createInProcessFetch(state as never) as unknown as typeof fetch;
  const listed = (await createClient({ userId: "you", baseUrl: "", fetcher }).view(viewRef("app-ui", "fills"), { slot: "workstation.pages" } as never)).value as { key: string; url?: string }[];
  const pages = listed.filter(({ key }) => key !== "work");
  const read = (headers?: Record<string, string>) => fetcher("http://localhost/api/flows/debug/storage", { headers }).then((answer) => answer.status);
  return { pages, read };
}

describe("the devtool setting", () => {
  it("is off by default, and WORKSTATION_DEVTOOL pins it", () => {
    expect(resolveSettings({}, {}).devtool).toBe(false);
    expect(resolveSettings({ devtool: true }, {}).devtool).toBe(true);
    expect(resolveSettings({ devtool: true }, { WORKSTATION_DEVTOOL: "false" }).devtool).toBe(false);
  });

  it("off, adds no tab and leaves the debug reads closed", async () => {
    const { pages, read } = await started({}, true);
    expect(pages).toEqual([]);
    expect(await read()).toBe(403);
  }, 60_000);

  it("on, adds the tab and opens the debug reads to this machine's pages, never another site's", async () => {
    const { pages, read } = await started({ devtool: true }, true);
    expect(pages).toMatchObject([{ key: "devtool", title: "DevTool", url: expect.any(String) }]);
    expect(await read()).toBe(200);
    expect(await read({ origin: "https://elsewhere.example" })).toBe(403);
  }, 60_000);

  it("on a server others may reach, adds the tab and keeps the debug reads closed", async () => {
    const { pages, read } = await started({ devtool: true }, false);
    expect(pages.map((page) => page.key)).toEqual(["devtool"]);
    expect(await read()).toBe(403);
  }, 60_000);
});
