/**
 * A start from a checkout takes the plugins of that checkout, never of the folder it is opened on,
 * and puts in the new versions of the installed copies before it loads any. Which versions go in
 * is `packages/app`'s `offered-plugins` tests'.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addPlugin, createAppCli, openAppFolder } from "@flow-state-dev/app/host";
import { useAppSettings } from "@flow-state-dev/app/react";
import { createClient, viewRef } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { treeHash } from "@flow-state-dev/engine/folder";
import { workstation } from "../../kit.mts";
import { checkoutPlugins, workstationApp } from "../../server/app.ts";

let root: string;
beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV_|WORKSTATION_)|_API_KEY$/.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  vi.stubGlobal("fetch", async () => Response.json({}, { status: 401 }));
  root = realpathSync(mkdtempSync(join(tmpdir(), "workstation-checkout-plugins-")));
  vi.stubEnv("HOME", join(root, "home"));
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const plant = (dir: string, files: Record<string, string>) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
};

it("finds the plugins folder of the checkout this package is in, and none for an installed package", async () => {
  expect(await checkoutPlugins()).toBe(realpathSync(resolve(import.meta.dirname, "../../../../plugins")));
  // A project that installed Workstation, with a plugins folder of its own.
  const installed = join(root, "project/node_modules/@flow-state-dev/workstation");
  plant(installed, { "package.json": JSON.stringify({ name: "@flow-state-dev/workstation" }), "dist/app.js": "" });
  plant(join(root, "project"), { "plugins/x/package.json": "{}", "node_modules/plugins/x/package.json": "{}", "node_modules/@flow-state-dev/plugins/x/package.json": "{}" });
  expect(await checkoutPlugins(pathToFileURL(join(installed, "dist/app.js")).href)).toBeUndefined();
});

it("puts a pulled version in before it loads plugins, and the page's list says so", async () => {
  const folder = join(root, "work");
  const plugins = join(root, "checkout/plugins");
  plant(folder, { ".flow-state/settings.json": JSON.stringify({ workstation: { coding: false } }) });
  const cli = createAppCli({ app: "workstation", kit: workstation, defaultFolder: folder, start: () => { throw new Error("not started here"); } });
  expect(await cli.run(["init", folder, "--trust"], { cwd: folder, write: () => {} })).toBe(0);
  const release = (version: string) => plant(join(plugins, "notes"), { "package.json": JSON.stringify({ name: "notes", version, peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }), "note.txt": version });
  release("1.0.0");
  const hash = await treeHash(join(plugins, "notes"));
  await addPlugin({ folder: join(plugins, "notes"), hash, source: "plugins/notes", checkout: plugins }, { workingRoot: folder, scope: "folder", principals: "single", allow: () => true });
  release("1.1.0");
  const state = await workstationApp(await openAppFolder({ app: "workstation", kit: workstation, workingRoot: folder, principals: "single", write: () => {} }), { plugins });
  try {
    const client = createClient({ userId: "you", baseUrl: "", fetcher: createInProcessFetch(state as never) as unknown as typeof fetch });
    const { value } = (await client.view(viewRef("app-admin", "settings"), {})) as { value: Pick<ReturnType<typeof useAppSettings>, "canDiscover" | "plugins"> };
    expect(value.canDiscover).toBe(true);
    expect(value.plugins).toMatchObject([{ name: "notes", state: "ready", version: "1.1.0", standing: { updatedFrom: "1.0.0" } }]);
    expect(readFileSync(join(folder, ".flow-state/plugins/notes/note.txt"), "utf8")).toBe("1.1.0");
  } finally {
    await state.dispose().catch(() => {});
  }
}, 90_000);
