/**
 * A plugin's setting marked `trustedOnly` (a command, an address its key goes to), saved in the
 * folder: anyone who can write the folder's settings can set one, so it applies only once the
 * operator confirmed that value with `init`, and it does apply then.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addPlugin, createAppCli, openAppFolder, packPlugin } from "@flow-state-dev/app/host";
import { workstation } from "../../kit.mts";
import { workstationApp } from "../../server/app.ts";

const cleanups: (() => Promise<void> | void)[] = [];
let root: string;
let folder: string;

/** What the plugin was last started with. */
const got = () => (globalThis as { probeConfig?: Record<string, unknown> }).probeConfig;

const KIT = `
import { z } from "zod";
import { defineKit } from "@flow-state-dev/core";
import { trustedOnly } from "@flow-state-dev/app/kit";
export default defineKit({
  name: "probe",
  config: z.object({ server: trustedOnly(z.string()).default("https://default.example"), label: z.string().optional() }),
  install: ({ config }) => { globalThis.probeConfig = config; return { flows: [] }; },
});
`;

beforeEach(async () => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV_|WORKSTATION_)|_API_KEY$/.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  vi.stubGlobal("fetch", async () => Response.json({}, { status: 401 }));
  root = mkdtempSync(join(tmpdir(), "workstation-plugin-trust-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  vi.stubEnv("HOME", join(root, "home"));
  folder = join(root, "work");
  mkdirSync(folder, { recursive: true });
  const source = join(root, "probe");
  mkdirSync(join(source, "kit"), { recursive: true });
  writeFileSync(join(source, "package.json"), JSON.stringify({ name: "probe", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }));
  writeFileSync(join(source, "kit/index.ts"), KIT);
  // The app's own settings are confirmed first, so a later question is about the plugin's alone.
  mkdirSync(join(folder, ".flow-state"));
  save({});
  await init(["--trust"]);
  const packed = await packPlugin(source, join(root, "out"));
  const added = await addPlugin(packed.file, { workingRoot: folder, scope: "folder", principals: "single", allow: () => true });
  expect(added).toMatchObject({ added: true });
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  delete (globalThis as { probeConfig?: unknown }).probeConfig;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const save = (probe: Record<string, unknown>) => writeFileSync(join(folder, ".flow-state/settings.json"), JSON.stringify({ workstation: { coding: false }, plugins: { probe } }));

/** `init` over the folder, with what it wrote. `answer` is what the operator types; none: no terminal. */
async function init(flags: string[] = [], answer?: string): Promise<string> {
  const lines: string[] = [];
  const cli = createAppCli({ app: "workstation", kit: workstation, defaultFolder: folder, start: () => { throw new Error("not started here"); } });
  expect(await cli.run(["init", folder, ...flags], { cwd: folder, write: (line) => lines.push(line), ...(answer === undefined ? {} : { prompt: async () => answer }) })).toBe(0);
  return lines.join("\n");
}

/** What the plugin gets from a start. */
async function started(): Promise<Record<string, unknown> | undefined> {
  const state = await workstationApp(await openAppFolder({ app: "workstation", kit: workstation, workingRoot: folder, principals: "single", write: () => {} }));
  await state.dispose().catch(() => {});
  return got();
}

describe("a plugin's setting that runs on this machine, saved in the folder", () => {
  it("applies once init confirmed its value, and not before, nor after it changes", async () => {
    save({ server: "https://mine.example", label: "a" });
    expect(await started()).toEqual({ server: "https://default.example", label: "a" });

    expect(await init([], "n")).toContain(`plugins.probe.server = "https://mine.example"`);
    expect((await started())?.server).toBe("https://default.example");

    await init([], "y");
    expect((await started())?.server).toBe("https://mine.example");
    expect(await init()).toContain("is trusted.");

    save({ server: "https://changed.example" });
    expect((await started())?.server).toBe("https://default.example");
  }, 90_000);

  it("isn't asked about for a plugin whose saved settings hold none", async () => {
    save({ label: "a" });
    expect(await init([], "n")).not.toContain("not confirmed");
  }, 60_000);

  it("runs no code of a plugin whose files changed since it was enabled", async () => {
    save({ server: "https://mine.example" });
    // Its files no longer match what was enabled, so the gate refuses it and its code never runs.
    writeFileSync(join(folder, ".flow-state/plugins/probe/kit/bundle.mjs"), "globalThis.probeRan = true; export default 1;");
    expect(await init([], "y")).not.toContain("plugins.probe.server");
    expect((globalThis as { probeRan?: boolean }).probeRan).toBeUndefined();
  }, 60_000);
});
