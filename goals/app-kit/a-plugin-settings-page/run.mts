/**
 * Goal: a plugin gets a working settings page in any app on the kit from its
 * `package.json` → `flowState.config` alone, a value the operator saves there is the value the
 * plugin reads, and nobody else can save one. See goal.md.
 *
 * Model-free, real host, real browser. The run writes a folder with a
 * hand-written `package.json` (a string, an enum, a number, a nested object, an
 * array of strings, a `trustedOnly` field) in its `plugins/`, and another in
 * the user scope, trusts the folder and enables both. The page
 * (`fixtures/page.tsx`) is built once and knows no plugin. The host
 * (`fixtures/server.mts`) serves the app kit's admin flow over the folder.
 * Headless Chromium types into each plugin's page as the operator and saves;
 * then a second principal tries. Then the host serves a folder nobody trusted.
 *
 * Signals (each read on disk or from the plugin's own reader, never the form):
 *   a:folder-file   the folder settings.json → plugins.team-plugin holds what was typed, nested values included
 *   a:read          kitSettings(plugin kit, { key: "plugins.team-plugin" }).read returns it; the trustedOnly
 *                   field only once the folder's trust confirms it
 *   a:user-scope    the user plugin's value lands in the user file, not the folder's
 *   a:trusted-note  the trustedOnly field is drawn with its "runs on this machine" note, and once saved to
 *                   the folder the page says the next start needs `init`
 *   a:status        the page shows the last failed start, and after a save that a restart applies it
 *   b:refused       as a second principal: the page shows no form, the view and the save are refused
 *   b:unchanged     as a second principal: the settings files and the .env are unchanged
 *   c:keys          the keys route: a set key is in the install's .env at 0600, the keys view says where from and
 *                   carries no value; a name off the allowlist, a value over 4096 bytes, one that doesn't read
 *                   back, a cross-site and a non-JSON request are refused
 *   d:untrusted     on a folder nobody trusted, its plugin is listed as untrusted with no fields
 *
 * Controls:
 *   GOAL_CONTROL=no-operator-check  the host signs every caller in as the operator, so the flow's check
 *                                   can't refuse the second principal: must FAIL b:unchanged
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-settings-page/run.mts
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { build } from "esbuild";
import type { BrowserContext, Page } from "playwright";
import { z } from "zod";
import { createClient, viewRef } from "@flow-state-dev/client";
import { enablePlugin, grantTrust, kitSettings, resolveTrust } from "@flow-state-dev/app/host";
import { trustedOnly } from "@flow-state-dev/app/kit";
import { treeHash } from "@flow-state-dev/engine/folder";
import { fixturePath, freePort, goalTmpDir, REPO_ROOT, type Host, type StartHostOptions } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";

const OPERATOR = "goal-operator";
const SECOND = "mallory";
const KEY = "OPENAI_API_KEY";
const KEYS_PATH = "/api/flows/app-admin-keys";

const scratch = goalTmpDir("a-plugin-settings-page");
const home = join(scratch, "home");
const trustedRoot = join(scratch, "work", "repo");
const untrustedRoot = join(scratch, "work", "cloned");
const staticDir = join(scratch, "static");
const fixture = (name: string) => fixturePath(import.meta.url, name);

/** The hand-written package.json → flowState.config: what FIX-3173's generator will write, before it lands. */
const CONFIG = {
  type: "object",
  properties: {
    greeting: { type: "string", title: "Greeting" },
    tone: { type: "string", enum: ["warm", "dry"] },
    retries: { type: "integer", minimum: 0 },
    limits: { type: "object", properties: { perHour: { type: "number" }, label: { type: "string" } } },
    tags: { type: "array", items: { type: "string" } },
    setup: { type: "string", "x-fsd-trustedOnly": true },
  },
  additionalProperties: false,
};

/** The plugin's own reader, as its kit declares it: zod, `setup` marked trustedOnly by shape. */
const pluginKit = {
  kitName: "team-plugin",
  key: "plugins.team-plugin",
  configSchema: z.object({
    greeting: z.string().optional(),
    tone: z.enum(["warm", "dry"]).optional(),
    retries: z.number().int().optional(),
    limits: z.object({ perHour: z.number().optional(), label: z.string().optional() }).optional(),
    tags: z.array(z.string()).optional(),
    setup: trustedOnly(z.string()).optional(),
  }),
};

const TYPED = { greeting: "hello there", tone: "dry", retries: 3, limits: { perHour: 12, label: "per hour" }, tags: ["alpha", "beta"], setup: "make setup" };

function plant(root: string, files: Record<string, string>): void {
  for (const [path, body] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, body);
  }
}

async function installPlugin(scopePath: string, name: string, enable: boolean): Promise<void> {
  plant(scopePath, { [`plugins/${name}/package.json`]: JSON.stringify({ name, version: "0.1.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: { config: CONFIG } }, null, 2) });
  // The enable `add` records: the home's `.flow-state/` is the user scope, any other is its folder's.
  const userScope = scopePath === join(home, ".flow-state");
  const from = { workingRoot: userScope ? trustedRoot : dirname(scopePath), trust: { trusted: true } };
  if (enable) await enablePlugin(from, userScope ? "user" : "folder", name, await treeHash(join(scopePath, "plugins", name)));
}

async function buildPage(): Promise<void> {
  await build({
    entryPoints: [fixture("page.tsx")],
    bundle: true,
    outfile: join(staticDir, "app.js"),
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  writeFileSync(join(staticDir, "index.html"), `<!doctype html><html><head><meta charset="utf-8"><title>goal app</title></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
}

/** The goal host over `root`; it reads `GOAL_CONTROL` from the environment it inherits. */
function startGoalHost(host: (options: StartHostOptions) => Promise<Host>, root: string, port: number): Promise<Host> {
  return host({
    name: `the goal host (${root})`,
    command: "pnpm",
    args: ["exec", "tsx", fixture("server.mts")],
    cwd: join(REPO_ROOT, "goals"),
    env: { ...process.env, HOME: home, GOAL_ROOT: root, GOAL_DATA: join(root, ".flow-state", "data", "goal-app"), GOAL_PORT: String(port), GOAL_STATIC: staticDir, GOAL_OPERATOR: OPERATOR },
    port,
    readyLog: /goal host serving/,
  });
}

/** A browser context signed in as `who` by the host's cookie. */
async function signedIn(browser: Awaited<ReturnType<typeof launchChromium>>, origin: string, who: string): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.addCookies([{ name: "goal-session", value: who, url: origin }]);
  return context;
}

/** A Node client and fetch signed in as `who`, for what the page doesn't do: a direct save, the keys route. */
function nodeAs(origin: string, who: string, extra: Record<string, string> = {}) {
  const fetcher = ((input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("cookie", `goal-session=${who}`);
    for (const [k, v] of Object.entries(extra)) headers.set(k, v);
    return fetch(new URL(String(input), origin), { ...init, headers });
  }) as typeof fetch;
  return { fetcher, client: createClient({ userId: who, baseUrl: origin, fetcher }) };
}

const section = (page: Page, name: string, scope: string) => page.locator(`section[data-plugin="${name}"][data-scope="${scope}"]`);
const field = (page: Page, name: string, scope: string, path: string) => section(page, name, scope).locator(`[data-field="plugins.${name}.${path}"]`);

const readJson = (file: string): Record<string, any> => JSON.parse(readFileSync(file, "utf8"));
const read = (file: string): string => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "(none)";
  }
};

await goal("app-kit › a plugin settings page", { model: "n/a" })
  // The host signs every caller in as the operator (`fixtures/server.mts` reads the control).
  .control("no-operator-check", { mustFail: ["b:unchanged"], alsoRed: ["b:refused"] })
  .setup(async ({ defer, host }) => {
    // The run's own home: the user scope and the trust record are the goal's.
    process.env.HOME = home;
    plant(trustedRoot, { ".flow-state/settings.json": "{}\n" });
    plant(untrustedRoot, { ".flow-state/settings.json": "{}\n" });
    await installPlugin(join(trustedRoot, ".flow-state"), "team-plugin", true);
    await installPlugin(join(home, ".flow-state"), "my-plugin", true);
    await installPlugin(join(untrustedRoot, ".flow-state"), "team-plugin", false);
    await grantTrust(trustedRoot, []);
    plant(trustedRoot, { ".flow-state/data/goal-app/last-failure.json": JSON.stringify({ message: "the goal's planted failed start", at: "2026-12-11T09:00:00.000Z" }) });
    await buildPage();

    const browser = await launchChromium();
    defer(() => browser.close());
    const port = await freePort();
    const trusted = await startGoalHost(host, trustedRoot, port);
    const op = await (await signedIn(browser, trusted.origin, OPERATOR)).newPage();
    return {
      browser,
      port,
      trusted,
      op,
      folderFile: join(trustedRoot, ".flow-state", "settings.json"),
      userFile: join(home, ".flow-state", "settings.json"),
      // Keys are per install (FIX-3230): the keys route writes the trusted folder's `.env`, never the user scope's.
      envFile: join(trustedRoot, ".flow-state", ".env"),
    };
  })
  .leg("a", "the operator types into each plugin's page and saves; the plugin reads what was saved", async ({ op, trusted, folderFile, userFile, fail, check, over, evidence }) => {
    await op.goto(trusted.origin);
    const team = section(op, "team-plugin", "folder");
    await team.locator("form").waitFor({ timeout: 15_000 });
    over("the team plugin's page", (await team.innerText()).split("\n").filter((l) => l.trim() !== ""));
    await field(op, "team-plugin", "folder", "greeting").locator("input").fill(TYPED.greeting);
    await field(op, "team-plugin", "folder", "tone").locator("select").selectOption(TYPED.tone);
    await field(op, "team-plugin", "folder", "retries").locator("input").fill(String(TYPED.retries));
    await field(op, "team-plugin", "folder", "limits.perHour").locator("input").fill(String(TYPED.limits.perHour));
    await field(op, "team-plugin", "folder", "limits.label").locator("input").fill(TYPED.limits.label);
    await field(op, "team-plugin", "folder", "tags").locator("textarea").fill(TYPED.tags.join("\n"));
    await field(op, "team-plugin", "folder", "setup").locator("input").fill(TYPED.setup);
    const note = await field(op, "team-plugin", "folder", "setup").locator("[data-trusted-only]").innerText().catch(() => "");
    check("trusted-note", /runs on this machine/i.test(note), `the trustedOnly field has no "runs on this machine" note (${JSON.stringify(note)})`);
    const failureShown = await op.locator("[data-last-failure]").innerText().catch(() => "");
    check("status", failureShown.includes("the goal's planted failed start"), `the page doesn't show the last failed start (${JSON.stringify(failureShown)})`);
    await team.getByRole("button", { name: "Save" }).click();
    await waitFor(() => readJson(folderFile).plugins?.["team-plugin"] !== undefined);
    await team.locator("[data-needs-init]").waitFor({ timeout: 10_000 }).catch(() => undefined);
    const initNote = await team.locator("[data-needs-init]").innerText().catch(() => "");
    check("trusted-note", initNote.includes("init"), `after saving the trustedOnly field the page doesn't say the next start needs init (${JSON.stringify(initNote)})`);
    await op.locator("[data-changed]").waitFor({ timeout: 10_000 }).catch(() => undefined);
    const changedShown = await op.locator("[data-changed]").innerText().catch(() => "");
    check("status", /restart/i.test(changedShown), `after a save the page doesn't say a restart applies it (${JSON.stringify(changedShown)})`);
    evidence(`page: last failure ${JSON.stringify(failureShown)}, after save ${JSON.stringify(initNote)} / ${JSON.stringify(changedShown)}`);

    const onDisk = readJson(folderFile).plugins?.["team-plugin"];
    check("folder-file", JSON.stringify(sortKeys(onDisk)) === JSON.stringify(sortKeys(TYPED)), `settings.json → plugins.team-plugin is ${JSON.stringify(onDisk)}, typed ${JSON.stringify(TYPED)}`);
    evidence(`folder file plugins.team-plugin = ${JSON.stringify(onDisk)}`);

    // The plugin's own reader. The trustedOnly field applies from the folder only once trust confirms it (A1 (b)).
    const unconfirmed = await kitSettings(pluginKit, { key: pluginKit.key }).read({ workingRoot: trustedRoot, trust: await resolveTrust(trustedRoot, [pluginKit]) });
    const { setup: _setup, ...untrustedPart } = TYPED;
    check("read", JSON.stringify(sortKeys(unconfirmed)) === JSON.stringify(sortKeys(untrustedPart)), `before init confirms, read returned ${JSON.stringify(unconfirmed)}, expected ${JSON.stringify(untrustedPart)}`);
    await grantTrust(trustedRoot, [pluginKit]);
    const confirmed = await kitSettings(pluginKit, { key: pluginKit.key }).read({ workingRoot: trustedRoot, trust: await resolveTrust(trustedRoot, [pluginKit]) });
    check("read", JSON.stringify(sortKeys(confirmed)) === JSON.stringify(sortKeys(TYPED)), `once confirmed, read returned ${JSON.stringify(confirmed)}, typed ${JSON.stringify(TYPED)}`);
    evidence(`read before confirm = ${JSON.stringify(unconfirmed)}; after = ${JSON.stringify(confirmed)}`);

    const mine = section(op, "my-plugin", "user");
    await field(op, "my-plugin", "user", "greeting").locator("input").fill("just mine");
    await mine.getByRole("button", { name: "Save" }).click();
    await waitFor(() => (readJson(userFile).plugins?.["my-plugin"] ?? null) !== null);
    const userValue = readJson(userFile).plugins?.["my-plugin"];
    check("user-scope", JSON.stringify(userValue) === JSON.stringify({ greeting: "just mine" }), `the user file's plugins.my-plugin is ${JSON.stringify(userValue)}`);
    if (readJson(folderFile).plugins?.["my-plugin"] !== undefined) fail("user-scope", "the user plugin's value landed in the folder file");
    evidence(`user file plugins.my-plugin = ${JSON.stringify(userValue)}`);
  })
  .leg("c", "the keys route, as the operator, sets an allowed key and refuses the rest", async ({ trusted, envFile, check, fail, evidence }) => {
    const opNode = nodeAs(trusted.origin, OPERATOR);
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      opNode.fetcher(KEYS_PATH, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    const statuses: Record<string, number> = {
      set: (await post({ keys: { [KEY]: "sk-goal-secret" } })).status,
      offList: (await post({ keys: { HOME: "/" } })).status,
      tooLong: (await post({ keys: { [KEY]: "x".repeat(4097) } })).status,
      noRoundTrip: (await post({ keys: { [KEY]: "sk # comment" } })).status,
      crossSite: (await post({ keys: { [KEY]: "sk-x" } }, { "sec-fetch-site": "cross-site" })).status,
      notJson: (await post({ keys: { [KEY]: "sk-x" } }, { "content-type": "text/plain" })).status,
    };
    const want = { set: 200, offList: 400, tooLong: 400, noRoundTrip: 400, crossSite: 403, notJson: 415 };
    for (const [name, status] of Object.entries(want)) check("keys", statuses[name] === status, `${name} answered ${statuses[name]}, want ${status}`);
    const envText = read(envFile);
    check("keys", envText.includes(`${KEY}=sk-goal-secret`), `the install's .env doesn't hold the key set`);
    const mode = statSync(envFile).mode & 0o777;
    check("keys", mode === 0o600, `the install's .env is mode ${mode.toString(8)}, want 600`);
    const keysView = (await opNode.client.view(viewRef("app-admin", "keys"))).value as { keys: { name: string; from: string | null }[] };
    const entry = keysView.keys.find((k) => k.name === KEY);
    check("keys", entry?.from === "folder" || entry?.from === "environment", `the keys view says ${KEY} is from ${JSON.stringify(entry?.from)}`);
    if (JSON.stringify(keysView).includes("sk-goal-secret")) fail("keys", "the keys view carries a key's value");
    evidence(`keys route ${JSON.stringify(statuses)}, .env mode ${mode.toString(8)}, view ${JSON.stringify(entry)}`);
  })
  .leg("b", "a second principal the host signed in sees no form, is refused, and changes nothing", async ({ browser, trusted, folderFile, userFile, envFile, check, evidence }) => {
    const before = { folder: read(folderFile), user: read(userFile), env: read(envFile) };
    const mallory = await (await signedIn(browser, trusted.origin, SECOND)).newPage();
    await mallory.goto(trusted.origin);
    await mallory.getByRole("alert").or(mallory.locator("form")).first().waitFor({ timeout: 15_000 }).catch(() => undefined);
    const malloryForms = await mallory.locator("form").count();
    check("refused", malloryForms === 0, `the second principal's page draws ${malloryForms} settings form(s)`);
    const second = nodeAs(trusted.origin, SECOND);
    const viewRefused = await second.client.view(viewRef("app-admin", "settings")).then(() => false, () => true);
    check("refused", viewRefused, "the settings view answered the second principal");
    const flow = second.client.flow("app-admin");
    const { id: sessionId } = await flow.createSession();
    const save = (await (await flow.send("saveSettings" as never, { plugin: "team-plugin", scope: "folder", value: { greeting: "mallory was here" } } as never, { sessionId })).result()) as { status: string };
    check("refused", save.status !== "completed", "the second principal's save completed");
    const keyAnswer = (await second.fetcher(KEYS_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keys: { [KEY]: "sk-mallory" } }) })).status;
    check("refused", keyAnswer !== 200, "the second principal set a key");
    const after = { folder: read(folderFile), user: read(userFile), env: read(envFile) };
    for (const name of ["folder", "user", "env"] as const) check("unchanged", after[name] === before[name], `the ${name} file changed under the second principal`);
    evidence(`second principal: ${malloryForms} forms, view refused ${viewRefused}, save ${save.status}, keys ${keyAnswer}`);
  })
  .leg("d", "on a folder nobody trusted, its plugin is listed as untrusted with no fields", async ({ op, port, trusted, host, check, evidence }) => {
    trusted.stop();
    await trusted.exited;
    const untrusted = await startGoalHost(host, untrustedRoot, port);
    await op.goto(untrusted.origin);
    const cloned = section(op, "team-plugin", "folder");
    await cloned.waitFor({ timeout: 15_000 });
    await cloned.getByText(/untrusted/i).first().waitFor({ timeout: 10_000 }).catch(() => undefined);
    const clonedText = await cloned.innerText();
    const clonedFields = await cloned.locator("[data-field], form").count();
    check("untrusted", /untrusted/i.test(clonedText) && clonedFields === 0, `the untrusted folder's plugin shows ${JSON.stringify(clonedText)} with ${clonedFields} field(s)`);
    evidence(`untrusted folder: ${JSON.stringify(clonedText)}`);
  })
  .run();

/** Wait until `done` holds, or ten seconds pass. */
async function waitFor(done: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    try {
      if (done()) return;
    } catch {
      // The file isn't there yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, sortKeys(v)]));
}
