/**
 * A plugin Workstation can't start with is turned off, with the reason kept, and everything else
 * starts: one bad plugin must never lock a person out of the app, nor cost them the others. A
 * failure that is no plugin's still stops the start, and turns nothing off.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addPlugin, createAppCli, enablePlugin, openAppFolder, packPlugin, readEnables } from "@flow-state-dev/app/host";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { treeHash } from "@flow-state-dev/engine/folder";
import { appContextView } from "../../flows/lab-context-ref.mts";
import { workstation } from "../../kit.mts";
import { mentionsView } from "../../server/mentions-ref.ts";
import { workstationApp } from "../../server/app.ts";

let root: string;
let folder: string;
const scope = () => join(folder, ".flow-state");

const kit = (name: string, body: string, head = "") =>
  `import { defineFlow, defineKit } from "@flow-state-dev/core";\nimport { workstation } from "@flow-state-dev/workstation/kit";\n${head}\nexport default defineKit({ name: "${name}", requires: [workstation], ${body} });\n`;
const NO_FLOWS = "install: () => ({ flows: [] })";

beforeEach(async () => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV_|WORKSTATION_)|_API_KEY$/.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  vi.stubGlobal("fetch", async () => Response.json({}, { status: 401 }));
  root = mkdtempSync(join(tmpdir(), "workstation-broken-plugin-"));
  vi.stubEnv("HOME", join(root, "home"));
  folder = join(root, "work");
  mkdirSync(scope(), { recursive: true });
  save({});
  const cli = createAppCli({ app: "workstation", kit: workstation, defaultFolder: folder, start: () => { throw new Error("not started here"); } });
  expect(await cli.run(["init", folder, "--trust"], { cwd: folder, write: () => {} })).toBe(0);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const save = (plugins: Record<string, unknown>, own: Record<string, unknown> = { coding: false }) => writeFileSync(join(scope(), "settings.json"), JSON.stringify({ workstation: own, plugins }));

/** Install plugin `name`. `bundle` replaces its built kit, as one built against an older FSD would be: `pack` refuses to ship one that doesn't load. */
async function install(name: string, o: { kit?: string; files?: Record<string, string>; bundle?: string; needs?: string[] } = {}) {
  const source = join(root, "sources", name);
  const files = {
    "package.json": JSON.stringify({ name, version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0", ...Object.fromEntries((o.needs ?? []).map((need) => [need, ">=0.0.0"])) }, flowState: {} }),
    "kit/index.ts": o.kit ?? kit(name, NO_FLOWS),
    ...o.files,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(source, file, ".."), { recursive: true });
    writeFileSync(join(source, file), text);
  }
  const packed = await packPlugin(source, join(root, "out"));
  expect(await addPlugin(packed.file, { workingRoot: folder, scope: "folder", principals: "single", allow: () => true })).toMatchObject({ added: true });
  if (o.bundle === undefined) return;
  const installed = join(scope(), "plugins", name);
  writeFileSync(join(installed, "kit/bundle.mjs"), o.bundle);
  await enablePlugin({ workingRoot: folder, trust: { trusted: true } }, "folder", name, await treeHash(installed));
}

const open = () => openAppFolder({ app: "workstation", kit: workstation, workingRoot: folder, principals: "single", write: () => {} });
const on = async () => Object.keys(await readEnables(scope())).sort();

/** What the start wrote to the terminal. */
let said: string;
beforeEach(() => {
  said = "";
  vi.spyOn(process.stderr, "write").mockImplementation((text) => ((said += String(text)), true));
});
afterEach(() => vi.restoreAllMocks());

/** Start, and answer what `read` reads as the page does. */
async function started<T>(read: (client: ReturnType<typeof createClient>) => Promise<T>): Promise<T> {
  const state = await workstationApp(await open());
  try {
    return await read(createClient({ userId: "you", baseUrl: "", fetcher: createInProcessFetch(state as never) as unknown as typeof fetch }));
  } finally {
    await state.dispose().catch(() => {});
  }
}
/** Start, and answer the plugins the page is told were turned off. */
const turnedOffByStart = () => started(async (client) => (await client.view(appContextView, {})).value.pluginsTurnedOff);

describe("a start with a plugin it can't start with", () => {
  it("turns off one whose kit no longer loads, keeps the others, and comes up as usual the next time", async () => {
    await install("good");
    await install("stale", { bundle: `throw new Error("no export named moved");` });
    save({ stale: { kept: true } });
    expect(await turnedOffByStart()).toEqual(["stale"]);
    expect(await on()).toEqual(["good"]);
    expect(said).toContain(`Turned off plugin "stale" (folder)`);
    expect(said).toContain("no export named moved");
    // Its files and saved settings stay for when it is turned on again.
    expect(JSON.parse(readFileSync(join(scope(), "settings.json"), "utf8")).plugins).toEqual({ stale: { kept: true } });
    expect(existsSync(join(scope(), "plugins/stale/kit/bundle.mjs"))).toBe(true);
    expect(await turnedOffByStart()).toEqual([]);
  }, 90_000);

  it("turns off every one that fails, wherever its code fails: as it installs, as it fills a slot, on its settings", async () => {
    await install("good");
    await install("installs", { kit: kit("installs", `install: () => { throw new Error("no install"); }`) });
    await install("fills", { kit: kit("fills", `contributes: () => { throw new Error("no fill"); }, ${NO_FLOWS}`) });
    await install("configured", { kit: kit("configured", `config: z.object({ size: z.number().optional() }), ${NO_FLOWS}`, `import { z } from "zod";`) });
    save({ configured: { size: "large" } });
    expect((await turnedOffByStart())?.sort()).toEqual(["configured", "fills", "installs"]);
    expect(await on()).toEqual(["good"]);
  }, 90_000);

  it("turns off one whose slot, file or flow the start refuses, and leaves the app's own", async () => {
    await install("good");
    await install("slot", { kit: kit("slot", `contributes: () => ({ "workstation.nowhere": {} }), ${NO_FLOWS}`) });
    await install("file", { files: { "workforce/teams/file/workers/lead/WORKER.md": "---\nnot-a-key: 1\n---\nHello.\n" } });
    await install("flow", { kit: kit("flow", `install: () => ({ flows: [defineFlow({ kind: "lab-context", actions: {} })()] })`) });
    expect((await turnedOffByStart())?.sort()).toEqual(["file", "flow", "slot"]);
    expect(await on()).toEqual(["good"]);
  }, 90_000);

  it("blames the plugin that broke, not one that needs it: that one stays on and waits", async () => {
    await install("base");
    await install("above", { needs: ["base"], bundle: `import base from "base";\nexport default base;\n` });
    writeFileSync(join(scope(), "plugins/base/kit/bundle.mjs"), `throw new Error("broke");`);
    await enablePlugin({ workingRoot: folder, trust: { trusted: true } }, "folder", "base", await treeHash(join(scope(), "plugins/base")));
    expect(await turnedOffByStart()).toEqual(["base"]);
    expect(await on()).toEqual(["above"]);
  }, 90_000);

  it("of two that can't run together, turns off the one added last", async () => {
    const page = (name: string) => kit(name, `contributes: () => ({ "workstation.pages": { shared: { entry: "/none.tsx", title: "Shared" } } }), ${NO_FLOWS}`);
    await install("second", { kit: page("second") });
    await install("first", { kit: page("first") });
    expect(await turnedOffByStart()).toEqual(["first"]);
    expect(await on()).toEqual(["second"]);
  }, 90_000);

  it("of two with the same flow, turns off the one added last, whichever installs last", async () => {
    const flow = (name: string) => kit(name, `install: () => ({ flows: [defineFlow({ kind: "shared", actions: {} })()] })`);
    await install("second", { kit: flow("second") });
    await install("first", { kit: flow("first") });
    expect(await turnedOffByStart()).toEqual(["first"]);
    expect(await on()).toEqual(["second"]);
  }, 90_000);
});

describe("a start with a plugin that offers its items to mention", () => {
  const head = (marked: string) => `import { defineResourceCollection, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
const shelf = defineResourceCollection({ scope: "user", pattern: "shelf/things/*", stateSchema: z.object({ title: z.string() })${marked} });
const found = defineView({ scope: "user", block: handler({ name: "find", inputSchema: z.object({ words: z.string() }), outputSchema: z.array(z.object({ id: z.string(), title: z.string() })), execute: () => [] }) });
const whole = defineView({ scope: "user", block: handler({ name: "read", inputSchema: z.object({ id: z.string() }), outputSchema: z.object({ title: z.string(), text: z.string() }), execute: () => ({ title: "", text: "" }) }) });
`;
  const MENTIONS = { title: "Things", page: "shelf", find: "shelf-mentions/find", read: "shelf-mentions/read" };
  const shelf = (marked: string) => kit("shelf", `contributes: () => ({ "workstation.mentions": { things: ${JSON.stringify(MENTIONS)} } }),
  install: () => ({ flows: [defineFlow({ kind: "shelf-mentions", actions: {}, resources: { shelf }, views: { find: found, read: whole } })()] })`, head(marked));

  it("turns it off when its flow holds a resource that isn't for users, though no view declares it, and says which", async () => {
    await install("good");
    await install("shelf", { kit: shelf("") });
    expect(await turnedOffByStart()).toEqual(["shelf"]);
    expect(await on()).toEqual(["good"]);
    expect(said).toMatch(/flow "shelf-mentions"[^\n]*"shelf"[^\n]*userVisible/);
  }, 90_000);

  it("keeps it on once the resource is marked, and tells the page how to find and read its items", async () => {
    await install("shelf", { kit: shelf(", userVisible: true") });
    const offered = await started(async (client) => (await client.view(mentionsView, {})).value);
    expect(await on()).toEqual(["shelf"]);
    expect(offered).toEqual({ things: MENTIONS });
  }, 90_000);

  it("blames the plugin that offers them, not the one whose flow it names", async () => {
    await install("other", { kit: kit("other", `contributes: () => ({ "workstation.mentions": { things: ${JSON.stringify(MENTIONS)} } }), ${NO_FLOWS}`) });
    await install("shelf", { kit: shelf("").replace(/"workstation\.mentions": \{.*\} \}\)/, "})") });
    expect(await turnedOffByStart(), said).toEqual(["other"]);
    expect(await on()).toEqual(["shelf"]);
  }, 90_000);
});

describe("a start that fails on something else", () => {
  it("still fails with its own reason, and turns no plugin off", async () => {
    await install("good");
    const worker = join(scope(), "workforce/teams/mine/workers/lead");
    mkdirSync(worker, { recursive: true });
    writeFileSync(join(worker, "WORKER.md"), "---\nnot-a-key: 1\n---\nHello.\n");
    await expect(turnedOffByStart()).rejects.toThrow(/workforce\/teams\/mine\/workers\/lead\/WORKER\.md/);
    expect(await on()).toEqual(["good"]);
  }, 60_000);
});
