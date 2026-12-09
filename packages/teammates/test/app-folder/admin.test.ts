/**
 * The `teammates-admin` flow, over HTTP as the Settings and Kits screens call it: it changes the app
 * folder's files and nothing else, refuses a setting a variable pins, and says a change waits for a
 * restart. Keys go through a route of their own, which never sends a value back and keeps none in
 * the store. A kit moves through it as it does through `kit add`: read
 * first, installed on confirm. Beside it, the server hands out each kit packed to download, and its
 * built screens.
 */
import { createClient, type Client } from "@flow-state-dev/client";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PrincipalResolutionError } from "@flow-state-dev/engine";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { adminKeysAdapter } from "../../server/admin.ts";
import { adminKitsView, adminSettingsView, ADMIN_FLOW, ADMIN_KEYS_PATH, KIT_DOWNLOADS_PATH } from "../../server/admin-ref.ts";
import { initAppFolder } from "../../server/init.ts";
import { createKit, packKit } from "../../server/kits/share.ts";
import { readSettings } from "../../server/settings.ts";
import { startServer, type StartedServer } from "../../server/start.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface Opened {
  readonly served: StartedServer;
  readonly appDir: string;
  readonly root: string;
  readonly client: Client;
  readonly send: (action: string, input: unknown) => Promise<{ status: string; output?: unknown; error?: { message: string } }>;
  /** Set keys as the Settings screen does, through the keys route. */
  readonly setKeys: (keys: Record<string, string | null>, init?: RequestInit) => Promise<Response>;
}

async function open({ env = {}, restart, before }: { env?: Record<string, string>; restart?: () => void; before?: (appDir: string) => Promise<unknown> | void } = {}): Promise<Opened> {
  const root = mkdtempSync(join(tmpdir(), "teammates-admin-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const appDir = join(root, "app");
  await initAppFolder(appDir);
  await before?.(appDir);
  const pages = join(root, "pages");
  mkdirSync(pages);
  writeFileSync(join(pages, "index.html"), "<!doctype html><html><head></head><body></body></html>");
  const served = await startServer(appDir, { port: 0, pages, env: { PATH: process.env.PATH, ...env }, modelResolver: scriptedModels({}) as never, ...(restart === undefined ? {} : { restart }) });
  cleanups.push(() => served.close());
  const client = createClient({ userId: served.app.settings.user, baseUrl: served.url.replace(/\/$/, "") });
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

  it("refuses a setting a variable pins, and a working folder that isn't a git checkout, writing nothing", async () => {
    const { client, send, appDir, root } = await open({ env: { TEAMMATES_MODEL: "openai/gpt-6-luna" } });
    expect((await client.view(adminSettingsView)).value!.pinned).toEqual([{ setting: "model", variable: "TEAMMATES_MODEL" }]);
    const pinned = await send("saveSettings", { set: { model: "anthropic/claude-sonnet-5-5" } });
    const model = readSettings(appDir).model;
    expect(pinned.status).toBe("failed");
    expect(pinned.error?.message).toContain('"model" is set by TEAMMATES_MODEL');
    mkdirSync(join(root, "plain"));
    const plain = await send("saveSettings", { set: { workdir: join(root, "plain") } });
    expect(plain.error?.message).toContain("is not a git checkout");
    expect(readSettings(appDir).model).toBe(model);
    expect(readSettings(appDir).workdir).toBeUndefined();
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
    const [route] = adminKeysAdapter(appDir).createBindings(host as never).routes!;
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

  // Loading a kit from kits/ into the flow takes seconds cold, close to the 5s default.
  it("lists the kits, turns one off, and makes and removes one", async () => {
    const { client, send, appDir } = await open({ before: (dir) => createKit(dir, "standup") });
    const kits = (await client.view(adminKitsView)).value!;
    expect(kits.map((k) => [k.name, k.builtIn, k.enabled])).toEqual([
      ["starter", true, true],
      ["standup", false, true],
    ]);
    await send("setKitEnabled", { name: "standup", enabled: false });
    await send("setKitEnabled", { name: "starter", enabled: false });
    expect(readSettings(appDir).disabledKits).toEqual(["standup", "starter"]);
    await send("createKit", { name: "release-notes", description: "Writes release notes." });
    expect((await client.view(adminKitsView)).value!.map((k) => [k.name, k.enabled])).toEqual([
      ["starter", false],
      ["release-notes", true],
      ["standup", false],
    ]);
    await send("removeKit", { name: "standup" });
    expect((await client.view(adminKitsView)).value!.map((k) => k.name)).toEqual(["starter", "release-notes"]);
  }, 30_000);

  it("refuses a kit name that would reach outside kits/, before any path is built from it", async () => {
    const { send, appDir, root } = await open();
    // A folder beside the app that looks like a kit: what `../` from kits/ would reach and delete.
    mkdirSync(join(root, "kits", "victim"), { recursive: true });
    writeFileSync(join(root, "kits", "victim", "kit.json"), "{}");
    for (const name of ["../../kits/victim", "..", "a/b", "a\\b", join(root, "kits", "victim")]) {
      expect((await send("removeKit", { name })).status, name).toBe("failed");
      expect((await send("setKitEnabled", { name, enabled: false })).status, name).toBe("failed");
    }
    expect(readFileSync(join(root, "kits", "victim", "kit.json"), "utf8")).toBe("{}");
    expect(readSettings(appDir).disabledKits).toBeUndefined();
  });

  it("reads a kit file the page sends before installing it, and installs it only when asked", async () => {
    const { client, send, appDir, root } = await open();
    const friend = join(root, "friend");
    await initAppFolder(friend);
    await createKit(friend, "standup", { description: "Runs the daily standup." });
    const packed = await packKit(friend, "standup", join(root, "packed"));
    const base64 = readFileSync(packed.file).toString("base64");

    const inspected = await send("inspectKit", { base64 });
    expect(inspected.status).toBe("completed");
    expect(inspected.output).toMatchObject({ manifest: { name: "standup", description: "Runs the daily standup." }, sha256: packed.sha256, replaces: null });
    expect((await client.view(adminKitsView)).value!.map((k) => k.name)).toEqual(["starter"]);

    expect((await send("installKit", { sha256: packed.sha256 })).status).toBe("completed");
    expect((await client.view(adminKitsView)).value!.find((k) => k.name === "standup")?.installed?.sha256).toBe(packed.sha256);
    // Installed once: the kept file is gone.
    expect((await send("installKit", { sha256: packed.sha256 })).error?.message).toContain("no longer waiting");
    expect((await send("inspectKit", { base64: Buffer.from("not a kit").toString("base64") })).status).toBe("failed");
    expect(readSettings(appDir).disabledKits).toBeUndefined();
  });

  // The person approved the kit by the sha256 the page showed: a kept file that changed since is not that kit.
  it("refuses to install a kept kit file that changed after the page showed it", async () => {
    const { send, appDir, root } = await open();
    const friend = join(root, "friend");
    await initAppFolder(friend);
    await createKit(friend, "standup");
    await createKit(friend, "other");
    const shown = await packKit(friend, "standup", join(root, "packed"));
    const swapped = await packKit(friend, "other", join(root, "packed"));
    expect((await send("inspectKit", { base64: readFileSync(shown.file).toString("base64") })).status).toBe("completed");
    copyFileSync(swapped.file, join(appDir, ".teammates", "incoming", `${shown.sha256}.teammates-kit`));
    expect((await send("installKit", { sha256: shown.sha256 })).error?.message).toContain("changed after it was shown");
    expect(existsSync(join(appDir, "kits", "other"))).toBe(false);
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

describe("the kit files the server hands out", () => {
  it("packs a kit to download, and refuses one that isn't there", async () => {
    const { served } = await open({ before: (dir) => createKit(dir, "standup") });
    const download = await fetch(new URL(`${KIT_DOWNLOADS_PATH.slice(1)}standup.teammates-kit`, served.url));
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toBe('attachment; filename="standup-0.1.0.teammates-kit"');
    const bytes = new Uint8Array(await download.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
    expect((await fetch(new URL(`${KIT_DOWNLOADS_PATH.slice(1)}nope.teammates-kit`, served.url))).status).toBe(422);
    expect((await fetch(new URL(`${KIT_DOWNLOADS_PATH.slice(1)}..%2Fsecrets.teammates-kit`, served.url))).status).toBe(404);
  });

  it("serves a kit's built screens at the address the kits view names", async () => {
    const { served, client } = await open({
      before: async (dir) => {
        await createKit(dir, "counter");
        writeFileSync(join(dir, "kits", "counter", "components.tsx"), `import { defineScreens } from "@flow-state-dev/teammates/ui";\nexport default defineScreens({ pages: [{ id: "count", label: "Count", component: () => <p className="p-4">1</p> }] });\n`);
      },
    });
    const screens = (await client.view(adminKitsView)).value!.find((k) => k.name === "counter")?.screens;
    if (screens === null || screens === undefined || !("url" in screens)) throw new Error(`no screens: ${JSON.stringify(screens)}`);
    const js = await fetch(new URL(screens.url.slice(1), served.url));
    expect(js.headers.get("content-type")).toMatch(/javascript/);
    expect(await js.text()).toContain("__TEAMMATES_KIT_RUNTIME__");
    expect((await fetch(new URL(screens.css!.slice(1), served.url))).headers.get("content-type")).toMatch(/css/);
    expect((await fetch(new URL("api/flows/teammates-kit-screens/other.js", served.url))).status).toBe(404);
  });
});
