/**
 * The `teammates-admin` flow, over HTTP as the Settings screen calls it: it changes the app folder's
 * settings and keys and nothing else, refuses a setting a variable pins, and says a change waits for
 * a restart. Keys go through a route of their own, which never sends a value back and keeps none in
 * the store. Only the app's operator reaches either.
 */
import { createClient, type Client } from "@flow-state-dev/client";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createInProcessFetch, PrincipalResolutionError } from "@flow-state-dev/engine";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { adminKeysAdapter } from "../../server/admin.ts";
import { saveSettings, setKeys } from "../../server/admin-ops.ts";
import { adminSettingsView, ADMIN_FLOW, ADMIN_KEYS_PATH } from "../../server/admin-ref.ts";
import { initAppFolder } from "../../server/init.ts";
import { openTeammatesApp } from "../../server/open.ts";
import { readSettings } from "../../server/settings.ts";
import type { DevServer } from "@flow-state-dev/fsdev";
import { startServer } from "../../server/start.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface Opened {
  readonly served: DevServer;
  readonly appDir: string;
  readonly root: string;
  readonly client: Client;
  readonly send: (action: string, input: unknown) => Promise<{ status: string; output?: unknown; error?: { message: string } }>;
  /** Set keys as the Settings screen does, through the keys route. */
  readonly setKeys: (keys: Record<string, string | null>, init?: RequestInit) => Promise<Response>;
}

async function open({ env = {}, restart }: { env?: Record<string, string>; restart?: () => void } = {}): Promise<Opened> {
  const root = mkdtempSync(join(tmpdir(), "teammates-admin-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const appDir = join(root, "app");
  await initAppFolder(appDir);
  const pages = join(root, "pages");
  mkdirSync(pages);
  writeFileSync(join(pages, "index.html"), "<!doctype html><html><head></head><body></body></html>");
  const served = await startServer(appDir, { port: 0, pages, env: { PATH: process.env.PATH, ...env }, modelResolver: scriptedModels({}) as never, ...(restart === undefined ? {} : { restart }) });
  cleanups.push(() => served.close());
  const client = createClient({ userId: readSettings(appDir).user ?? "you", baseUrl: served.url.replace(/\/$/, "") });
  const flow = client.flow(ADMIN_FLOW);
  const { id: sessionId } = await flow.createSession();
  const send = async (action: string, input: unknown) => (await (await flow.send(action as never, input as never, { sessionId })).result()) as never;
  const setKeys = (keys: Record<string, string | null>, init: RequestInit = {}) =>
    fetch(new URL(ADMIN_KEYS_PATH.slice(1), served.url), { method: "POST", body: JSON.stringify({ keys }), ...init, headers: { "content-type": "application/json", ...init.headers } });
  return { served, appDir, root, client, send, setKeys };
}

describe("the teammates-admin flow", () => {
  it("reads the folder's settings and changes teammates.json, which then waits for a restart", async () => {
    const { client, send, appDir } = await open();
    const before = (await client.view(adminSettingsView)).value!;
    expect(before.resolved?.name).toBe("App");
    expect(before.changed).toBe(false);
    expect(before.canRestart).toBe(false);

    expect((await send("saveSettings", { set: { name: "Acme", checks: ["pnpm test"] } })).status).toBe("completed");
    expect(readSettings(appDir)).toMatchObject({ name: "Acme", checks: ["pnpm test"] });
    expect((await send("saveSettings", { unset: ["checks"] })).status).toBe("completed");
    expect(readSettings(appDir).checks).toBeUndefined();

    const after = (await client.view(adminSettingsView)).value!;
    expect(after.file.name).toBe("Acme");
    expect(after.changed).toBe(true);
  });

  it("refuses a setting a variable pins, a value the schema refuses, and a working folder that isn't a git checkout, writing nothing", async () => {
    const { client, send, appDir, root } = await open({ env: { TEAMMATES_MODEL: "openai/gpt-6-luna" } });
    expect((await client.view(adminSettingsView)).value!.pinned).toEqual([{ setting: "model", variable: "TEAMMATES_MODEL" }]);
    const before = readFileSync(join(appDir, "teammates.json"), "utf8");
    const pinned = await send("saveSettings", { set: { model: "anthropic/claude-sonnet-5-5" } });
    expect(pinned.status).toBe("failed");
    expect(pinned.error?.message).toContain('"model" is set by TEAMMATES_MODEL');
    const badPort = await send("saveSettings", { set: { port: 99999 } });
    expect(badPort.status).toBe("failed");
    expect(badPort.error?.message).toContain('"port"');
    mkdirSync(join(root, "plain"));
    const plain = await send("saveSettings", { set: { workdir: join(root, "plain") } });
    expect(plain.error?.message).toContain("is not a git checkout");
    expect(readFileSync(join(appDir, "teammates.json"), "utf8")).toBe(before);
  });

  it("sets and removes keys in .env.local, never sending a value back, and names a key the environment holds", async () => {
    const { client, setKeys, appDir } = await open({ env: { ANTHROPIC_API_KEY: "from-shell" } });
    expect((await setKeys({ OPENAI_API_KEY: "sk-secret 'quoted'" })).status).toBe(200);
    expect(readFileSync(join(appDir, ".env.local"), "utf8")).toContain("OPENAI_API_KEY=sk-secret 'quoted'\n");
    const view = (await client.view(adminSettingsView)).value!;
    expect(view.keys.find((k) => k.name === "OPENAI_API_KEY")?.from).toBe("file");
    expect(view.keys.find((k) => k.name === "ANTHROPIC_API_KEY")?.from).toBe("environment");
    expect(JSON.stringify(view)).not.toContain("sk-secret");
    expect(JSON.stringify(view)).not.toContain("from-shell");

    expect((await setKeys({ OPENAI_API_KEY: null })).status).toBe(200);
    expect(readFileSync(join(appDir, ".env.local"), "utf8")).not.toMatch(/^OPENAI_API_KEY=/m);
    const refused = await setKeys({ HOME: "/" });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { message: string }).message).toContain("HOME");
    expect((await setKeys({ OPENAI_API_KEY: "sk-from-elsewhere" }, { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await setKeys({ OPENAI_API_KEY: "sk-as-text" }, { headers: { "content-type": "text/plain" } })).status).toBe(415);
    expect(readFileSync(join(appDir, ".env.local"), "utf8")).not.toMatch(/^OPENAI_API_KEY=/m);
  });

  // On a network bind a signed-out caller is refused as the router refuses one: with the resolver's status.
  it("refuses a signed-out caller of the keys route with the sign-in's status, writing nothing", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-admin-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const appDir = join(root, "app");
    await initAppFolder(appDir);
    const host = { resolvePrincipal: () => Promise.reject(new PrincipalResolutionError("Sign in to set keys.", { status: 401 })) };
    const [route] = adminKeysAdapter(appDir, "you").createBindings(host as never).routes!;
    const answer = await route!.handler(new Request(`http://localhost${ADMIN_KEYS_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keys: { OPENAI_API_KEY: "sk-signed-out" } }) }), { params: {} });
    expect(answer.status).toBe(401);
    expect(readFileSync(join(appDir, ".env.local"), "utf8")).not.toContain("sk-signed-out");
  });

  it("keeps a saved key's value out of the store, where request history would hand it back", async () => {
    const { setKeys, appDir } = await open();
    expect((await setKeys({ OPENAI_API_KEY: "sk-kept-out-of-history" })).status).toBe(200);
    expect(readFileSync(join(appDir, ".env.local"), "utf8")).toContain("sk-kept-out-of-history");
    const data = join(appDir, ".teammates");
    const stored = readdirSync(data).filter((name) => name.startsWith("teammates.sqlite"));
    expect(stored).toContain("teammates.sqlite");
    for (const name of stored) expect(readFileSync(join(data, name)).includes("sk-kept-out-of-history"), name).toBe(false);
  });

  it("restarts through the supervisor's hook, and refuses when nothing would start it again", async () => {
    const refused = await open();
    expect((await refused.send("restart", {})).error?.message).toContain("wasn't started with `teammates start`");
    let restarted = 0;
    const { send } = await open({ restart: () => (restarted += 1) });
    expect((await send("restart", {})).status).toBe("completed");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(restarted).toBe(1);
  });
});

// Two groups of the Settings screen saved at once each read the file, merge and write it: neither may
// write over the other's change. The same holds for two keys set at once.
describe("changes made at the same time", () => {
  it("keeps both of two settings saves and both of two key writes", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-admin-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const appDir = join(root, "app");
    await initAppFolder(appDir);
    await Promise.all([saveSettings(appDir, { set: { name: "Acme" } }, {}), saveSettings(appDir, { set: { checks: ["pnpm test"] } }, {})]);
    expect(readSettings(appDir)).toMatchObject({ name: "Acme", checks: ["pnpm test"] });
    await Promise.all([setKeys(appDir, { OPENAI_API_KEY: "sk-one" }), setKeys(appDir, { CURSOR_API_KEY: "sk-two" })]);
    const keys = readFileSync(join(appDir, ".env.local"), "utf8");
    expect(keys).toMatch(/^OPENAI_API_KEY=sk-one$/m);
    expect(keys).toMatch(/^CURSOR_API_KEY=sk-two$/m);
  });
});

// The server signs each request in as the user its host names. Anyone but the app's operator (its
// `user` setting) reads no settings and changes nothing: not the settings, not a key, not a restart.
describe("a caller who isn't the app's operator", () => {
  it("is refused the settings, every change and the keys route, and nothing is written", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-admin-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const appDir = join(root, "app");
    await initAppFolder(appDir);
    let restarted = 0;
    const app = await openTeammatesApp(appDir, {
      env: { PATH: process.env.PATH },
      modelResolver: scriptedModels({}) as never,
      restart: () => (restarted += 1),
      user: (context) => context.request?.headers.get("x-user") ?? undefined,
    });
    cleanups.push(() => app.state.dispose().catch(() => {}));
    const inProcess = createInProcessFetch(app.state as never) as unknown as typeof fetch;
    const as = (userId: string) => {
      const fetcher = ((input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-user", userId);
        return inProcess(input, { ...init, headers });
      }) as typeof fetch;
      return { client: createClient({ userId, baseUrl: "", fetcher }), fetcher };
    };
    const settingsBefore = readFileSync(join(appDir, "teammates.json"), "utf8");
    const keysBefore = readFileSync(join(appDir, ".env.local"), "utf8");

    // The operator reads the settings, so the flow is there and answering.
    expect((await as(app.settings.user).client.view(adminSettingsView)).value?.resolved?.name).toBe("App");

    const bob = as("bob");
    await expect(bob.client.view(adminSettingsView)).rejects.toThrow();
    const flow = bob.client.flow(ADMIN_FLOW);
    const { id: sessionId } = await flow.createSession();
    for (const [action, input] of [["saveSettings", { set: { name: "Bob's" } }], ["clearFailure", {}], ["restart", {}]] as const) {
      const result = (await (await flow.send(action as never, input as never, { sessionId })).result()) as { status: string; error?: { message: string } };
      expect(result.status, action).toBe("failed");
      expect(result.error?.message, action).toContain("Only the app's operator");
    }
    const keys = await bob.fetcher(ADMIN_KEYS_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keys: { OPENAI_API_KEY: "sk-bob" } }) });
    expect(keys.status).toBe(403);

    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(restarted).toBe(0);
    expect(readFileSync(join(appDir, "teammates.json"), "utf8")).toBe(settingsBefore);
    expect(readFileSync(join(appDir, ".env.local"), "utf8")).toBe(keysBefore);
  });
});
